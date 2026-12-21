-- Layer 4, map: schools, stations, parks and groceries, whichever site lists the home. Set up once;
-- needs db/setup.sql, db/web.sql and db/3_places.sql.
INSTALL spatial; LOAD spatial;
SET s3_region = 'us-west-2';

CREATE TABLE IF NOT EXISTS points (point_id VARCHAR PRIMARY KEY, kind VARCHAR, name VARCHAR, latitude DOUBLE, longitude DOUBLE, source VARCHAR);
-- The rectangles we have points for. Outside them, "near a school" is not known; inside them, no school means no.
CREATE TABLE IF NOT EXISTS point_areas (city VARCHAR, state VARCHAR, west DOUBLE, south DOUBLE, east DOUBLE, north DOUBLE, loaded_at TIMESTAMPTZ);

-- A rectangle around each city's homes, leaving out the odd one placed far away, plus about five miles.
CREATE OR REPLACE VIEW point_areas_due AS
SELECT city, state, quantile_cont(longitude, 0.02) - 0.09 AS west, quantile_cont(latitude, 0.02) - 0.075 AS south,
       quantile_cont(longitude, 0.98) + 0.09 AS east, quantile_cont(latitude, 0.98) + 0.075 AS north
FROM places p WHERE latitude IS NOT NULL
  AND NOT EXISTS (FROM point_areas a WHERE a.city = p.city AND a.state = p.state)
GROUP BY city, state HAVING count(*) >= 5;

-- Which Overture file covers which box, so that a search opens one file and not all sixteen. Made from the
-- files' own footers for the release named in it; a new release needs a new index.
CREATE OR REPLACE VIEW overture_index AS FROM 'db/overture_index.parquet';

-- Overture Maps places (open data; attribution: Overture Maps Foundation, overturemaps.org).
CREATE OR REPLACE MACRO load_points(west, south, east, north) AS dispatch(concat(
  'INSERT OR IGNORE INTO points SELECT id, kind, names."primary", (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2, ''Overture Maps'' FROM (',
  'SELECT *, CASE ',
  'WHEN regexp_matches(taxonomy."primary", ''^(elementary|middle|high|public|private|charter)_school$'') THEN ''school'' ',
  'WHEN regexp_matches(taxonomy."primary", ''^(train|metro|subway|light_rail)(_.*)?_stations?$'') THEN ''train_station'' ',
  'WHEN regexp_matches(taxonomy."primary", ''^(park|dog_park|state_park|national_park)$'') THEN ''park'' ',
  'WHEN regexp_matches(taxonomy."primary", ''^(grocery_store|supermarket|organic_grocery_store)$'') THEN ''grocery'' ',
  'WHEN taxonomy."primary" = ''hospital'' THEN ''hospital'' END AS kind ',
  'FROM read_parquet([', (SELECT string_agg(DISTINCT sql_text(i.file_name), ', ') FROM overture_index i
     WHERE i.kind = 'places' AND i.w <= east AND i.e >= west AND i.s <= north AND i.n >= south), ']) ',
  'WHERE bbox.xmin BETWEEN ', west, ' AND ', east, ' AND bbox.ymin BETWEEN ', south, ' AND ', north, ' AND confidence >= 0.7) WHERE kind IS NOT NULL ',
  -- rail yards, junctions and the like are filed as train stations, but nobody can board there
  'AND NOT (kind = ''train_station'' AND regexp_matches(coalesce(names."primary", ''''), ''\b(yard|junction|freight|intermodal terminal|maintenance|museum|closed|former|abandoned|parking)\b'', ''i''))'));

-- Addresses whose sites give no location, looked up in one batch with the US Census geocoder (free, no key).
CREATE OR REPLACE VIEW addresses_due AS
SELECT DISTINCT ON (address_key) address_key, regexp_replace(address, ',.*', '') AS street, city, state, zip_code
FROM listings JOIN listing_places USING (home_id) JOIN places p USING (place_id)
WHERE p.latitude IS NULL AND address IS NOT NULL AND zip_code IS NOT NULL
  AND NOT EXISTS (FROM geocodes g WHERE g.address_key = listing_places.address_key)
LIMIT 5000;

CREATE OR REPLACE MACRO geocode_addresses() AS dispatch(
  'INSERT OR REPLACE INTO geocodes SELECT address_key, TRY_CAST(split_part(lon_lat, '','', 2) AS DOUBLE), TRY_CAST(split_part(lon_lat, '','', 1) AS DOUBLE), now()
   FROM read_csv(''curl -sS --fail --max-time 60 -F addressFile=@data/addresses.csv -F benchmark=Public_AR_Current https://geocoding.geo.census.gov/geocoder/locations/addressbatch |'',
     header = false, null_padding = true, all_varchar = true, names = [''address_key'', ''asked'', ''found'', ''how'', ''matched'', ''lon_lat'', ''tiger_id'', ''side''])');
