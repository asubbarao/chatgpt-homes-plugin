-- Step 5 of the static layer: every place people ask to be near, in one table. Needs no network.
-- db/static/data/points/state=XX/ has one row per place, and for parks more: a home next to a big park is near it
-- however far its middle is, so rows with outline = true repeat the park about every 300 metres of its edge (a nature reserve every 800). The
-- nearest row of a kind is then the nearest place; to count places, count the rows with outline = false.
.read db/static/0_setup.sql
CREATE OR REPLACE TEMP MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;  -- the map tiles of db/4_map.sql
CREATE OR REPLACE TEMP MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE TEMP MACRO tidy(name) AS nullif(trim(regexp_replace(name, '\s+', ' ', 'g')), '');
-- 'FOOD LION 100' is 'Food Lion': some lists shout, and number the branches of a chain
CREATE OR REPLACE TEMP MACRO calm(name) AS CASE WHEN name = upper(name) THEN array_to_string(list_transform(string_split(lower(name), ' '), lambda w: CASE WHEN w IN ('cvs', 'ihop', 'ymca', 'ywca', 'ii', 'iii', 'iga', 'heb') THEN upper(w) ELSE upper(w[1]) || w[2:] END), ' ') ELSE name END;
CREATE OR REPLACE TEMP MACRO branch(name) AS coalesce(tidy(regexp_replace(name, '(\s+(#|no\.?|store|t-)?\s*[a-z]{0,2}-?\d+)+$', '', 'i')), tidy(name));
CREATE OR REPLACE TEMP TABLE found (kind VARCHAR, name VARCHAR, detail VARCHAR, latitude DOUBLE, longitude DOUBLE, outline BOOLEAN, source VARCHAR);

-- Schools (National Center for Education Statistics). detail: who runs it, and for public schools the level and grades.
INSERT INTO found
SELECT 'school', calm(tidy(NAME)), concat_ws(', ', CASE WHEN CHARTER_TEXT = 'Yes' THEN 'public charter' ELSE 'public' END, CASE WHEN LEVEL IN ('Prekindergarten', 'Elementary', 'Middle', 'High', 'Secondary') THEN lower(LEVEL) END,
         CASE WHEN regexp_matches(GSLO || GSHI, '^(PK|KG|\d\d){2}$') THEN 'grades ' || ltrim(GSLO, '0') || '-' || ltrim(GSHI, '0') END), LAT, LON, false, 'nces'
FROM 'data/static/landed/public_schools.parquet' JOIN 'data/static/landed/school_grades.parquet' USING (NCESSCH)
WHERE SY_STATUS_TEXT NOT IN ('Closed', 'Inactive', 'Future') AND LEVEL NOT IN ('Adult Education', 'Not applicable');
INSERT INTO found SELECT 'school', calm(tidy(NAME)), 'private', LAT, LON, false, 'nces' FROM 'data/static/landed/private_schools.parquet';
INSERT INTO found SELECT 'college', calm(tidy(NAME)), NULL, LAT, LON, false, 'nces' FROM 'data/static/landed/colleges.parquet';

-- Food stores (USDA, the stores that take SNAP, which nearly every supermarket does). Corner shops are their own kind.
INSERT INTO found
SELECT CASE WHEN Store_Type = 'Grocery Store' THEN 'small_grocery' ELSE 'grocery' END, calm(branch(Store_Name)), CASE Store_Type WHEN 'Supermarket' THEN 'supermarket' WHEN 'Super Store' THEN 'superstore' END, Latitude, Longitude, false, 'usda'
FROM 'data/static/landed/food_stores.parquet' WHERE Store_Type IN ('Supermarket', 'Super Store', 'Grocery Store');

-- Transit stops (US DOT National Transit Map: the agencies' own feeds). A station is one row, not one per platform or door.
CREATE OR REPLACE TEMP TABLE stops AS
SELECT feed_id, stop_id, stop_name, stop_lat, stop_lon, ntd_id, stop_type_text AS mode, coalesce(nullif(location_type, 'Null'), '') AS place, nullif(nullif(parent_station, ''), 'Null') AS parent
FROM 'data/static/landed/transit_stops.parquet' WHERE stop_lat BETWEEN 18 AND 72;
CREATE OR REPLACE TEMP TABLE boarding AS
SELECT s.* REPLACE (concat_ws(';', nullif(s.mode, ''), p.modes) AS mode) FROM stops s
LEFT JOIN (SELECT feed_id, parent AS stop_id, string_agg(DISTINCT mode, ';') AS modes FROM stops WHERE parent IS NOT NULL GROUP BY ALL) p USING (feed_id, stop_id)
WHERE place IN ('', '0', '1')
  AND NOT EXISTS (FROM stops up WHERE up.feed_id = s.feed_id AND up.stop_id = s.parent AND up.place = '1');  -- the platform of a station that has a row itself
CREATE OR REPLACE TEMP TABLE agencies AS SELECT NTAD_NTD_ID AS ntd_id, any_value(coalesce(nullif(Common_Name, ''), Agency_Name)) AS agency FROM 'data/static/landed/transit_agencies.parquet' GROUP BY ALL;
INSERT INTO found
SELECT 'train_station', any_value(calm(tidy(stop_name))),
       concat_ws(', ', CASE WHEN bool_or(mode LIKE '%Subway%') THEN 'subway' END, CASE WHEN bool_or(mode LIKE '%Tram,%') THEN 'light rail' END, CASE WHEN bool_or(mode LIKE '%"Rail"%') THEN 'rail' END, CASE WHEN bool_or(regexp_matches(mode, 'Cable tram|Monorail|Funicular')) THEN 'cable car or monorail' END),
       avg(stop_lat), avg(stop_lon), false, 'ntm'
FROM boarding WHERE regexp_matches(mode, 'Subway|Tram,|"Rail"|Cable tram|Monorail|Funicular')
GROUP BY lower(regexp_replace(stop_name, '(?i)\W+(north|south|east|west|in|out)bound.*$|\s+station$', '')), round(stop_lat, 2), round(stop_lon, 2);
INSERT INTO found
SELECT 'ferry_terminal', any_value(calm(tidy(stop_name))), NULL, avg(stop_lat), avg(stop_lon), false, 'ntm' FROM boarding WHERE mode LIKE '%Ferry%' GROUP BY round(stop_lat, 3), round(stop_lon, 3);
INSERT INTO found
SELECT 'bus_stop', calm(tidy(stop_name)), any_value(agency), any_value(stop_lat), any_value(stop_lon), false, 'ntm' FROM boarding LEFT JOIN agencies USING (ntd_id) WHERE regexp_matches(mode, 'Bus"|Trolleybus')
GROUP BY calm(tidy(stop_name)), round(stop_lat, 4), round(stop_lon, 4);

-- What the feeds miss, from OpenStreetMap by way of Overture Maps: only where the feeds have nothing of the kind within
-- about 300 metres for stops and 600 for stations. Stations only of the
-- railways that carry passengers from place to place but are not in the feeds (Amtrak above all): most others are museum railways.
CREATE OR REPLACE TEMP TABLE mapped AS
SELECT CASE WHEN class = 'bus_stop' THEN 'bus_stop' WHEN class = 'ferry_terminal' THEN 'ferry_terminal' ELSE 'train_station' END AS kind, tidy(name) AS name,
       CASE WHEN class = 'subway_station' THEN 'subway' WHEN tags['station'] = 'light_rail' THEN 'light rail' WHEN class IN ('railway_station', 'railway_halt') THEN 'rail' ELSE coalesce(tags['operator'], tags['network']) END AS detail,
       latitude, longitude, CASE WHEN class IN ('bus_stop', 'ferry_terminal') THEN 0.003 ELSE 0.006 END AS cell
FROM 'data/static/landed/overture_transit.parquet'
WHERE class IN ('bus_stop', 'ferry_terminal') OR (class IN ('railway_station', 'railway_halt', 'subway_station') AND name IS NOT NULL
  AND regexp_matches(concat_ws(';', tags['network'], tags['operator']), '\b(Amtrak|ARR|Alaska Railroad|Brightline|CTrail|Shore Line East|Tri-Rail|Metrolink|SMART|VRE|LIRR|MBTA|BART|NJ Transit|SacRT|RTD|Metro Transit|AirTrain|Las Vegas Monorail)\b')
  AND coalesce(tags['usage'], '') <> 'tourism' AND coalesce(tags['tourism'], '') = '' AND coalesce(tags['historic'], '') = '' AND coalesce(tags['station'], '') NOT IN ('miniature', 'funicular'));
CREATE OR REPLACE TEMP TABLE covered AS
SELECT DISTINCT kind, floor(latitude / cell)::INTEGER + dy AS y, floor(longitude / cell)::INTEGER + dx AS x
FROM (SELECT *, CASE WHEN kind = 'train_station' THEN 0.006 ELSE 0.003 END AS cell FROM found WHERE source = 'ntm'), (VALUES (-1), (0), (1)) a(dx), (VALUES (-1), (0), (1)) b(dy);
INSERT INTO found
SELECT DISTINCT ON (kind, name, round(latitude, 2), round(longitude, 2)) kind, name, detail, latitude, longitude, false, 'overture' FROM mapped m
WHERE NOT EXISTS (FROM covered c WHERE c.kind = m.kind AND c.y = floor(m.latitude / m.cell)::INTEGER AND c.x = floor(m.longitude / m.cell)::INTEGER);
-- Airports people fly from.
INSERT INTO found SELECT 'airport', tidy(name), tags['iata'], latitude, longitude, false, 'overture' FROM 'data/static/landed/overture_transit.parquet'
WHERE class IN ('international_airport', 'regional_airport') AND tags['iata'] IS NOT NULL;

-- Pharmacies and libraries.
INSERT INTO found
SELECT category, any_value(calm(branch(name))), NULL, any_value(latitude), any_value(longitude), false, 'overture' FROM 'data/static/landed/overture_places.parquet'
WHERE category = 'pharmacy' OR (category = 'library' AND regexp_matches(name, 'librar|biblio|athen', 'i') AND NOT regexp_matches(name, 'little free|friends of|law library', 'i'))
GROUP BY category, lower(split_part(name, ' ', 1)), round(latitude, 3), round(longitude, 3);

-- Parks, dog parks, playgrounds and hospitals, by their grounds. Not what is private.
CREATE OR REPLACE TEMP TABLE grounds AS
SELECT id, CASE WHEN class IN ('state_park', 'national_park') THEN 'park' ELSE class END AS kind, class, tidy(name) AS name, geometry AS shape
FROM 'data/static/landed/overture_land.parquet'
WHERE coalesce(tags['access'], '') NOT IN ('private', 'no', 'customers', 'restricted') AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON', 'POINT')
  AND (class <> 'hospital' OR (name IS NOT NULL AND NOT regexp_matches(name, 'animal|veterinar|\bpets?\b', 'i')))
  AND (class <> 'nature_reserve' OR name IS NOT NULL);
INSERT INTO found
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(middle), ST_X(middle), false, 'overture'
FROM (SELECT *, ST_PointOnSurface(shape) AS middle FROM grounds);
INSERT INTO found
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(spot), ST_X(spot), true, 'overture'
FROM (SELECT kind, class, name, unnest(ST_Dump(ST_LineInterpolatePoints(edge, least(1, greatest(CASE kind WHEN 'park' THEN 0.003 ELSE 0.008 END, around / 1500) / around), true))).geom AS spot
      FROM (SELECT *, ST_Length(edge) AS around FROM (SELECT kind, class, name, ST_ExteriorRing(unnest(ST_Dump(shape)).geom) AS edge FROM grounds WHERE kind IN ('park', 'nature_reserve') AND ST_GeometryType(shape) <> 'POINT'))
      WHERE around > CASE kind WHEN 'park' THEN 0.006 ELSE 0.016 END);

-- Which state and ZIP code each is in. A pier or an islet can lie just off the outlines, so the state may be a neighbour's
-- within about three miles; what is still without one is not in the 50 states or DC.
CREATE OR REPLACE TEMP TABLE placed AS
SELECT row_number() OVER () AS n, * REPLACE (round(latitude, 5) AS latitude, round(longitude, 5) AS longitude), ST_Point(longitude, latitude) AS spot FROM found WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
CREATE OR REPLACE TEMP TABLE counties AS SELECT STUSPS AS state, geom::GEOMETRY AS shape FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';
CREATE OR REPLACE TEMP TABLE in_state AS SELECT n, any_value(state) AS state FROM placed JOIN counties ON ST_Intersects(shape, spot) GROUP BY n;
INSERT INTO in_state SELECT n, arg_min(state, ST_Distance(shape, spot)) FROM (FROM placed ANTI JOIN in_state USING (n)) JOIN counties ON ST_DWithin(shape, spot, 0.05) GROUP BY n;
CREATE OR REPLACE TEMP TABLE in_zip AS SELECT n, any_value(ZCTA5CE20) AS zip_code FROM (FROM placed WHERE NOT outline) JOIN (SELECT ZCTA5CE20, geom::GEOMETRY AS shape FROM 'data/static/landed/zcta_shapes.parquet') ON ST_Intersects(shape, spot) GROUP BY n;
COPY (
  SELECT DISTINCT ON (state, kind, name, latitude, longitude, outline) state, tile_x(longitude) AS x, tile_y(latitude) AS y, kind, name, nullif(detail, '') AS detail, latitude, longitude, outline, zip_code, source
  FROM placed JOIN in_state USING (n) LEFT JOIN in_zip USING (n) ORDER BY state, x, y, kind, latitude, longitude, name
) TO 'db/static/data/points' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (state), OVERWRITE_OR_IGNORE, FILENAME_PATTERN 'points', ROW_GROUP_SIZE 20480);
