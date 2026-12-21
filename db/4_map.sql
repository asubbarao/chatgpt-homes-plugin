-- Where homes are and what is around them. The macros go online when called; needs db/web.sql.

-- The map comes in tiles of 0.15 by 0.075 degrees, at least five miles each way below 60 degrees north. A home's
-- surroundings are known once its tile and the eight around it are here; then no school means no.
CREATE OR REPLACE MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;
CREATE OR REPLACE MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE MACRO map_square(lat, lon) AS (round(lat * 1000)::BIGINT * 1000000 + round(lon * 1000)::BIGINT);
CREATE OR REPLACE VIEW around AS SELECT dx, dy FROM (VALUES (-1), (0), (1)) a(dx), (VALUES (-1), (0), (1)) b(dy);
CREATE OR REPLACE VIEW mapped_tiles AS
SELECT x + dx AS x, y + dy AS y FROM (SELECT DISTINCT x, y FROM map_tiles), around GROUP BY ALL HAVING count(*) = 9;

-- Which Overture file covers which box, so that a tile opens one file and not all sixteen (made by db/build_indexes.sql).
CREATE OR REPLACE VIEW overture_index AS FROM 'db/overture_index.parquet';
CREATE OR REPLACE MACRO tile_files(p_x, p_y) AS TABLE
SELECT DISTINCT file_name FROM overture_index
WHERE w <= (p_x + 1) * 0.15 AND e >= p_x * 0.15 AND s <= (p_y + 1) * 0.075 AND n >= p_y * 0.075;

-- One tile of Overture Maps places (open data; attribution: Overture Maps Foundation, overturemaps.org).
CREATE OR REPLACE MACRO tile_points(p_files, p_x, p_y) AS TABLE
SELECT p_x AS x, p_y AS y, kind, names."primary" AS name, (bbox.ymin + bbox.ymax) / 2 AS latitude, (bbox.xmin + bbox.xmax) / 2 AS longitude
FROM (SELECT *, CASE
        WHEN regexp_matches(taxonomy."primary", '^(elementary|middle|high|public|private|charter)_school$') THEN 'school'
        WHEN regexp_matches(taxonomy."primary", '^(train|metro|subway|light_rail)(_.*)?_stations?$') THEN 'train_station'
        WHEN regexp_matches(taxonomy."primary", '^(park|dog_park|state_park|national_park)$') THEN 'park'
        WHEN regexp_matches(taxonomy."primary", '^(grocery_store|supermarket|organic_grocery_store)$') THEN 'grocery'
        WHEN taxonomy."primary" = 'hospital' THEN 'hospital' END AS kind
      FROM read_parquet(p_files)
      WHERE bbox.xmin >= p_x * 0.15 AND bbox.xmin < (p_x + 1) * 0.15 AND bbox.ymin >= p_y * 0.075 AND bbox.ymin < (p_y + 1) * 0.075 AND confidence >= 0.7)
WHERE kind IS NOT NULL
  -- rail yards, junctions and the like are filed as train stations, but nobody can board there
  AND NOT (kind = 'train_station' AND regexp_matches(coalesce(names."primary", ''), '\b(yard|junction|freight|intermodal terminal|maintenance|museum|closed|former|abandoned|parking)\b', 'i'));

-- Addresses from a file, placed by the US Census geocoder (free, no key) in one request. It also gives their ZIP codes.
CREATE OR REPLACE MACRO placed_addresses(p_file) AS TABLE
SELECT asked, TRY_CAST(split_part(lon_lat, ',', 2) AS DOUBLE) AS latitude, TRY_CAST(split_part(lon_lat, ',', 1) AS DOUBLE) AS longitude,
       nullif(regexp_extract(matched, '(\d{5})$', 1), '') AS zip_code, now() AS looked_up_at
FROM read_csv(concat('curl -sS --fail --max-time 60 -F addressFile=@', p_file, ' -F benchmark=Public_AR_Current https://geocoding.geo.census.gov/geocoder/locations/addressbatch |'),
  -- the columns are spelled out because an answer in which nothing matched has only the first three
  auto_detect = false, header = false, delim = ',', quote = '"', escape = '"', null_padding = true,
  columns = {asked: 'VARCHAR', address: 'VARCHAR', found: 'VARCHAR', how: 'VARCHAR', matched: 'VARCHAR', lon_lat: 'VARCHAR', tiger_id: 'VARCHAR', side: 'VARCHAR'});
