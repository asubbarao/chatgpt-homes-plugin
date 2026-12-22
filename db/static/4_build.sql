-- Step 4 of the static layer: every landed source becomes one dataset, db/static/data/us. Needs no network.
--
-- Each source is first put into the same few columns (parts 1 to 4). The last statement is the transformation itself: it
-- unions them all, finds the state and ZIP code each thing is in, and writes one table. `kind` says what a row is:
--   something to be near   school, college, grocery, small_grocery, pharmacy, hospital, library, park, nature_reserve,
--                          playground, dog_park, train_station, bus_stop, ferry_terminal, airport
--   an area                country, state, city, town (a township or borough), zip: with how many homes it has (homes), and for a ZIP code what is in it (zip_facts)
--   a name people use      city_name: which ZIP codes 'st louis' means (zip_codes, in the order worth reading them)
--   a line on the map      transit_line
.read db/static/0_setup.sql
.read db/addresses.sql
CREATE OR REPLACE TEMP MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;  -- the map tiles of db/4_map.sql
CREATE OR REPLACE TEMP MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE TEMP MACRO tidy(name) AS nullif(trim(regexp_replace(name, '\s+', ' ', 'g')), '');
-- 'FOOD LION 100' is 'Food Lion': some lists shout, and number the branches of a chain
CREATE OR REPLACE TEMP MACRO calm(name) AS CASE WHEN name = upper(name) THEN array_to_string(list_transform(string_split(lower(name), ' '), lambda w: CASE WHEN w IN ('cvs', 'ihop', 'ymca', 'ywca', 'ii', 'iii', 'iga', 'heb') THEN upper(w) ELSE upper(w[1]) || w[2:] END), ' ') ELSE name END;
CREATE OR REPLACE TEMP MACRO branch(name) AS coalesce(tidy(regexp_replace(name, '(\s+(#|no\.?|store|t-)?\s*[a-z]{0,2}-?\d+)+$', '', 'i')), tidy(name));
CREATE OR REPLACE TEMP TABLE states AS SELECT DISTINCT STATEFP AS fips, STUSPS AS state, STATE_NAME AS state_name FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';  -- 50 states and DC
CREATE OR REPLACE TEMP TABLE found (kind VARCHAR, name VARCHAR, detail VARCHAR, latitude DOUBLE, longitude DOUBLE, outline BOOLEAN, source VARCHAR);

-- 1. PLACES TO BE NEAR. For parks there is more than one row each: a home next to a big park is near it however far its
-- middle is, so rows with outline = true repeat the park about every 300 metres of its edge (a nature reserve every 800).
-- The nearest row of a kind is then the nearest place; to count places, count the rows with outline = false.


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

-- Amtrak runs no feed that the National Transit Map holds; its stations come from US DOT directly. Not its bus stops.
INSERT INTO found
SELECT 'train_station', regexp_replace(tidy(StationName), ', [A-Z]{2}$', ''), 'rail, Amtrak', lat, lon, false, 'amtrak' FROM 'data/static/landed/amtrak_stations.parquet' a
WHERE StnType = 'TRAIN' AND StaType NOT LIKE 'Curbside Bus%'
  AND NOT EXISTS (FROM found f WHERE f.kind = 'train_station' AND f.latitude BETWEEN a.lat - 0.003 AND a.lat + 0.003 AND f.longitude BETWEEN a.lon - 0.004 AND a.lon + 0.004);

-- What the feeds miss, from OpenStreetMap by way of Overture Maps: only where the feeds have nothing of the kind within
-- about 300 metres for stops and 600 for stations. Stations only of the
-- railways that carry passengers from place to place: most of the others are museum railways.
CREATE OR REPLACE TEMP TABLE mapped AS
SELECT CASE WHEN class = 'bus_stop' THEN 'bus_stop' WHEN class = 'ferry_terminal' THEN 'ferry_terminal' ELSE 'train_station' END AS kind, tidy(name) AS name,
       CASE WHEN class = 'subway_station' THEN 'subway' WHEN tags['station'] = 'light_rail' THEN 'light rail' WHEN class IN ('railway_station', 'railway_halt') THEN 'rail' ELSE coalesce(tags['operator'], tags['network']) END AS detail,
       latitude, longitude, CASE WHEN class IN ('bus_stop', 'ferry_terminal') THEN 0.003 ELSE 0.006 END AS cell
FROM 'data/static/landed/overture_transit.parquet'
WHERE class IN ('bus_stop', 'ferry_terminal') OR (class IN ('railway_station', 'railway_halt', 'subway_station') AND name IS NOT NULL
  AND regexp_matches(concat_ws(';', tags['network'], tags['operator']), '\b(ARR|Alaska Railroad|Brightline|CTrail|Shore Line East|Tri-Rail|Metrolink|SMART|VRE|LIRR|MBTA|BART|NJ Transit|SacRT|RTD|Metro Transit|AirTrain|Las Vegas Monorail)\b')
  AND coalesce(tags['usage'], '') <> 'tourism' AND coalesce(tags['tourism'], '') = '' AND coalesce(tags['historic'], '') = '' AND coalesce(tags['station'], '') NOT IN ('miniature', 'funicular'));
CREATE OR REPLACE TEMP TABLE covered AS
SELECT DISTINCT kind, floor(latitude / cell)::INTEGER + dy AS y, floor(longitude / cell)::INTEGER + dx AS x
FROM (SELECT *, CASE WHEN kind = 'train_station' THEN 0.006 ELSE 0.003 END AS cell FROM found WHERE source IN ('ntm', 'amtrak')), (VALUES (-1), (0), (1)) a(dx), (VALUES (-1), (0), (1)) b(dy);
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

-- Hospitals (HIFLD, US Department of Homeland Security): where one goes when ill or hurt, so not psychiatric, rehabilitation
-- or long-term care. The Department of Veterans Affairs' are filed as military.
INSERT INTO found
SELECT 'hospital', calm(tidy(NAME)), CASE TYPE WHEN 'GENERAL ACUTE CARE' THEN 'general' WHEN 'MILITARY' THEN 'military or veterans' ELSE lower(TYPE) END, LATITUDE, LONGITUDE, false, 'hifld'
FROM 'data/static/landed/hospitals.parquet' WHERE STATUS = 'OPEN' AND TYPE IN ('GENERAL ACUTE CARE', 'CRITICAL ACCESS', 'CHILDREN', 'WOMEN', 'MILITARY');

-- Parks, dog parks and playgrounds, by their grounds. Not what is private.
CREATE OR REPLACE TEMP TABLE grounds AS
SELECT id, CASE WHEN class IN ('state_park', 'national_park') THEN 'park' ELSE class END AS kind, class, tidy(name) AS name, geometry AS shape
FROM 'data/static/landed/overture_land.parquet'
WHERE coalesce(tags['access'], '') NOT IN ('private', 'no', 'customers', 'restricted') AND ST_GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON', 'POINT')
  AND (class <> 'nature_reserve' OR name IS NOT NULL);
INSERT INTO found
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(middle), ST_X(middle), false, 'overture'
FROM (SELECT *, ST_PointOnSurface(shape) AS middle FROM grounds);
INSERT INTO found
SELECT kind, name, CASE class WHEN 'state_park' THEN 'state park' WHEN 'national_park' THEN 'national park or forest' END, ST_Y(spot), ST_X(spot), true, 'overture'
FROM (SELECT kind, class, name, unnest(ST_Dump(ST_LineInterpolatePoints(edge, least(1, greatest(CASE kind WHEN 'park' THEN 0.003 ELSE 0.008 END, around / 1500) / around), true))).geom AS spot
      FROM (SELECT *, ST_Length(edge) AS around FROM (SELECT kind, class, name, ST_ExteriorRing(unnest(ST_Dump(shape)).geom) AS edge FROM grounds WHERE kind IN ('park', 'nature_reserve') AND ST_GeometryType(shape) <> 'POINT'))
      WHERE around > CASE kind WHEN 'park' THEN 0.006 ELSE 0.016 END);

-- One place on two lists, or on one list under two names ('Boston Public Library - Chinatown Branch' and 'Chinatown Branch
-- of the Boston Public Library'), within about 200 metres: keep the first. same_name is fuzzy matching, in 0_setup.sql.
CREATE OR REPLACE TEMP TABLE places AS
SELECT row_number() OVER (ORDER BY kind, outline, length(name) DESC, latitude, longitude) AS n, * REPLACE (round(latitude, 5) AS latitude, round(longitude, 5) AS longitude)
FROM (SELECT DISTINCT kind, name, nullif(detail, '') AS detail, latitude, longitude, outline, source FROM found WHERE latitude IS NOT NULL AND longitude IS NOT NULL);
CREATE OR REPLACE TEMP TABLE twins AS
WITH named AS (SELECT n, kind, name, latitude, longitude, floor(latitude / 0.002)::INTEGER AS cy, floor(longitude / 0.002)::INTEGER AS cx FROM places WHERE kind IN ('library', 'pharmacy') AND name IS NOT NULL)
SELECT DISTINCT b.n FROM (SELECT * REPLACE (cy + dy AS cy, cx + dx AS cx) FROM named, (VALUES (-1), (0), (1)) i(dx), (VALUES (-1), (0), (1)) j(dy)) a
JOIN named b USING (kind, cy, cx) WHERE a.n < b.n AND same_name(a.name, b.name);

-- 2. AREAS: ZIP codes, cities, states and the country, with their outlines, true to about 100 metres.
CREATE OR REPLACE TEMP TABLE zip_county AS  -- the county, and so the state, that holds most of a ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAMELSAD_COUNTY_20 AS county, state, state_name
FROM 'data/static/landed/zcta_county.parquet' JOIN states ON fips = left(GEOID_COUNTY_20, 2) WHERE GEOID_ZCTA5_20 IS NOT NULL
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC, AREAWATER_PART DESC) = 1;
CREATE OR REPLACE TEMP MACRO map_shape(shape) AS ST_ReducePrecision(ST_SimplifyPreserveTopology(shape::GEOMETRY, 0.001), 0.0001);
-- The middle is where the addresses are, not the middle of the land, so that distances are those of a typical home.
-- ZIP codes made since the 2020 census have no outline but do have addresses.
CREATE OR REPLACE TEMP TABLE address_zips AS
SELECT zip_code, arg_max(state, addresses) AS state, sum(addresses)::INTEGER AS addresses, sum(latitude * addresses) / sum(addresses) AS latitude, sum(longitude * addresses) / sum(addresses) AS longitude
FROM (  -- a ZIP code mistyped in a far away county must not move the middle: keep what is within about 30 miles of the median
  SELECT *, median(latitude) OVER z AS mid_lat, median(longitude) OVER z AS mid_lon FROM 'data/static/landed/overture_addresses.parquet' WINDOW z AS (PARTITION BY zip_code)
) WHERE abs(latitude - mid_lat) < 0.45 AND abs(longitude - mid_lon) < 0.6 GROUP BY zip_code;
CREATE OR REPLACE TEMP TABLE post_cities AS  -- what the addresses call the city; NULL city: they don't say
SELECT zip_code, city FROM (SELECT zip_code, city, sum(addresses) AS n FROM 'data/static/landed/overture_addresses.parquet' WHERE length(city) > 1 GROUP BY ALL)
QUALIFY row_number() OVER (PARTITION BY zip_code ORDER BY n DESC, city) = 1;
CREATE OR REPLACE TEMP TABLE place_cities AS  -- the Census place that holds most of the ZIP code area
SELECT GEOID_ZCTA5_20 AS zip_code, NAME AS city FROM 'data/static/landed/zcta_place.parquet' JOIN (SELECT GEOID, NAME FROM 'data/static/landed/place_shapes.parquet') ON GEOID = GEOID_PLACE_20
QUALIFY row_number() OVER (PARTITION BY GEOID_ZCTA5_20 ORDER BY AREALAND_PART DESC) = 1;
-- How many homes there should be: the American Community Survey's count of housing units, and how many of them were empty
-- and waiting for a tenant or a buyer. A search that finds 37 homes in a city of 480,000 has missed nearly everything.
CREATE OR REPLACE TEMP TABLE housing AS
SELECT GEO_ID AS geo_id, B25001_E001 AS homes, B25003_E002 AS owned, B25003_E003 AS rented, B25004_E002 AS for_rent, B25004_E004 AS for_sale
FROM 'data/static/landed/acs_b25001.parquet' JOIN 'data/static/landed/acs_b25003.parquet' USING (GEO_ID) JOIN 'data/static/landed/acs_b25004.parquet' USING (GEO_ID)
WHERE regexp_matches(GEO_ID, '^(0100000US|0400000US\d\d|1600000US\d{7}|0600000US\d{10}|860Z200US\d{5}|8600000US\d{5})$');
CREATE OR REPLACE TEMP TABLE zips AS
SELECT zip_code, coalesce(c.state, a.state) AS state,
       -- 'Bozeman' on an envelope, 'Four Corners' on the map: people use both
       array_to_string(list_transform(string_split(lower(o.city), ' '), lambda w: upper(w[1]) || w[2:]), ' ') AS post_city, regexp_replace(p.city, '^Urban ', '') AS place, c.county,
       round(coalesce(a.latitude, z.INTPTLAT), 5) AS latitude, round(coalesce(a.longitude, z.INTPTLONG), 5) AS longitude,
       round(z.ALAND_SQMI, 2) AS land_sq_miles, coalesce(a.addresses, 0) AS addresses, z.INTPTLAT IS NOT NULL AS has_shape
FROM (SELECT GEOID AS zip_code, INTPTLAT, INTPTLONG, ALAND_SQMI FROM 'data/static/landed/zcta_points.parquet' SEMI JOIN zip_county ON zip_code = GEOID) z
FULL JOIN address_zips a USING (zip_code) LEFT JOIN zip_county c USING (zip_code) LEFT JOIN place_cities p USING (zip_code) LEFT JOIN post_cities o USING (zip_code)
WHERE coalesce(c.state, a.state) IN (SELECT state FROM states) AND (z.INTPTLAT IS NOT NULL OR a.addresses >= 50);  -- fewer, without an outline: typing mistakes

-- 3. NAMES: which ZIP codes a city has, from the Census Bureau's lists of how ZIP code areas and places overlap.
-- rank 1: cities and other places; rank 2: towns, townships and New York's boroughs, asked only when no place has the name.
-- The everyday names of a Census place: 'Boise City city' is 'boise city' and 'boise', 'Nashville-Davidson
-- metropolitan government (balance)' is 'nashville-davidson' and 'nashville'.
CREATE OR REPLACE TEMP MACRO census_names(name) AS list_distinct(list_transform([
    regexp_replace(regexp_replace(name, ' \(balance\)$', ''), ' (city and borough|(metropolitan|metro|consolidated|unified) government|urban county|[a-z]+|CDP|County)$', ''),
    regexp_replace(name, ' City city$', ''),
    CASE WHEN regexp_matches(name, ' government| urban county') THEN regexp_extract(name, '^[^-/]+') ELSE name END,
    regexp_replace(name, '^Urban (.*) CDP$', '\1'),
    regexp_replace(name, '^.*\((.*)\) city$', '\1')], lambda n: city_key(n)));
CREATE OR REPLACE TEMP TABLE city_names AS
WITH shared AS (
  SELECT 1 AS rank, GEOID_ZCTA5_20 AS zip_code, GEOID_PLACE_20 AS place, NAMELSAD_PLACE_20 AS name, AREALAND_PART::DOUBLE AS part, AREALAND_ZCTA5_20::DOUBLE AS land, AREALAND_PLACE_20::DOUBLE AS city_land
  FROM 'data/static/landed/zcta_place.parquet'
  UNION ALL
  SELECT 2, GEOID_ZCTA5_20, GEOID_COUSUB_20, NAMELSAD_COUSUB_20, AREALAND_PART::DOUBLE, AREALAND_ZCTA5_20::DOUBLE, AREALAND_COUSUB_20::DOUBLE
  FROM 'data/static/landed/zcta_cousub.parquet' WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')
), named AS (
  SELECT state, unnest(census_names(name)) AS city, zip_code, rank, part / nullif(land, 0) AS share, land
  FROM shared JOIN states ON fips = left(place, 2)
  WHERE zip_code IS NOT NULL AND (part > 0.01 * land OR part > 0.01 * city_land)  -- not a ZIP code that only touches the city's edge
)
-- in the order worth reading them: mostly inside the city first, then built-up (small) before rural
SELECT state, city, rank, list(zip_code ORDER BY share >= 0.5 DESC, land >= 2600000 DESC, land, zip_code) AS zip_codes
FROM (SELECT state, city, rank, zip_code, max(share) AS share, max(land) AS land FROM named GROUP BY ALL) GROUP BY ALL;

-- 4. LINES: one row per train or ferry route. The feeds draw a route once per variant and direction; here they are one drawing.
CREATE OR REPLACE TEMP TABLE transit_lines AS
WITH named AS (SELECT NTAD_NTD_ID AS ntd_id, any_value(coalesce(nullif(Common_Name, ''), Agency_Name)) AS agency, any_value(State) AS state FROM 'data/static/landed/transit_agencies.parquet' GROUP BY ALL),
drawn AS (
    SELECT state, agency, coalesce(nullif(route_long_name, ''), nullif(route_short_name, ''), route_id) AS name, nullif(route_short_name, '') AS short_name,
           CASE WHEN route_type_text LIKE '%Subway%' THEN 'subway' WHEN route_type_text LIKE '%Tram,%' THEN 'light rail' WHEN route_type_text = 'Rail' THEN 'rail' WHEN route_type_text = 'Ferry' THEN 'ferry' ELSE 'cable car or monorail' END AS mode,
           nullif(lower(route_color), '') AS color, ST_ReducePrecision(ST_SimplifyPreserveTopology(ST_Force2D(SHAPE), 0.0003), 0.0001) AS shape
    FROM 'data/static/landed/transit_routes.parquet' LEFT JOIN named USING (ntd_id)
    WHERE regexp_matches(route_type_text, 'Subway|Tram,|^Rail$|Ferry|Cable tram|Monorail|Funicular')
  )
SELECT state, agency, name, short_name, mode, any_value(color) AS color, ST_Union_Agg(shape) AS shape FROM drawn SEMI JOIN states USING (state) GROUP BY ALL;

-- 5. THE TRANSFORMATION: all of it in one table.
CREATE OR REPLACE TEMP MACRO counted(n, known) AS CASE WHEN known THEN coalesce(n, 0)::INTEGER END;
CREATE OR REPLACE TEMP MACRO static_miles(lat1, lon1, lat2, lon2) AS  -- as in read.sql
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));
CREATE OR REPLACE TEMP TABLE counties AS SELECT STUSPS AS state, geom::GEOMETRY AS shape FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56';
CREATE OR REPLACE TEMP TABLE zip_shapes AS SELECT ZCTA5CE20 AS zip_code, geom::GEOMETRY AS shape FROM 'data/static/landed/zcta_shapes.parquet';
CREATE OR REPLACE TEMP TABLE us AS
WITH spots AS MATERIALIZED (SELECT *, ST_Point(longitude, latitude) AS spot FROM places ANTI JOIN twins USING (n)),
-- a pier or an islet can lie just off the outlines, so the state may be a neighbour's within about three miles; what is
-- still without one is not in the 50 states or DC
in_state AS MATERIALIZED (SELECT n, any_value(c.state) AS state FROM spots JOIN counties c ON ST_Intersects(c.shape, spot) GROUP BY n),
off_shore AS (SELECT n, arg_min(c.state, ST_Distance(c.shape, spot)) AS state FROM (FROM spots ANTI JOIN in_state USING (n)) JOIN counties c ON ST_DWithin(c.shape, spot, 0.05) GROUP BY n),
in_zip AS (SELECT n, any_value(z.zip_code) AS zip_code FROM (FROM spots WHERE NOT outline) JOIN zip_shapes z ON ST_Intersects(z.shape, spot) GROUP BY n),
located AS MATERIALIZED (
  SELECT spots.* EXCLUDE (n, spot), s.state, zip_code FROM spots JOIN (FROM in_state UNION ALL FROM off_shore) s USING (n) LEFT JOIN in_zip USING (n)
),
inside AS (PIVOT (SELECT zip_code, kind FROM located WHERE NOT outline AND zip_code IS NOT NULL)
           ON kind IN ('school', 'college', 'park', 'playground', 'dog_park', 'library', 'grocery', 'small_grocery', 'pharmacy', 'hospital', 'train_station', 'bus_stop') USING count(*) GROUP BY zip_code),
far AS (  -- things worth a drive: the nearest within about 100 miles
  SELECT zip_code, kind, {'name': arg_min(name, miles), 'miles': round(min(miles), 1)} AS nearest
  FROM (SELECT z.zip_code, l.kind, l.name, static_miles(z.latitude, z.longitude, l.latitude, l.longitude) AS miles
        FROM zips z JOIN located l ON l.kind IN ('train_station', 'hospital', 'airport') AND abs(l.latitude - z.latitude) < 1.5 AND abs(l.longitude - z.longitude) < 2.5) GROUP BY ALL
),
zip_rows AS (
  SELECT 'zip' AS kind, z.zip_code AS name, z.state, z.latitude, z.longitude, z.zip_code, 'census' AS source, map_shape(zs.shape) AS shape,
    -- a ZIP code made since 2020 has no outline, so what is in it is unknown (NULL), not none
    {'post_city': post_city, 'place': place, 'county': county, 'land_sq_miles': land_sq_miles, 'addresses': addresses, 'has_shape': has_shape,
     'schools': counted(i.school, has_shape), 'colleges': counted(i.college, has_shape), 'parks': counted(i.park, has_shape), 'playgrounds': counted(i.playground, has_shape), 'dog_parks': counted(i.dog_park, has_shape), 'libraries': counted(i."library", has_shape),
     'groceries': counted(i.grocery, has_shape), 'small_groceries': counted(i.small_grocery, has_shape), 'pharmacies': counted(i.pharmacy, has_shape), 'hospitals': counted(i.hospital, has_shape), 'train_stations': counted(i.train_station, has_shape), 'bus_stops': counted(i.bus_stop, has_shape),
     'nearest_train_station': t.nearest.name, 'train_station_miles': t.nearest.miles, 'nearest_hospital': h.nearest.name, 'hospital_miles': h.nearest.miles, 'nearest_airport': a.nearest.name, 'airport_miles': a.nearest.miles} AS zip_facts,
    '860Z200US' || z.zip_code AS geo_id
  FROM zips z LEFT JOIN zip_shapes zs USING (zip_code) LEFT JOIN inside i USING (zip_code) LEFT JOIN far t ON t.zip_code = z.zip_code AND t.kind = 'train_station'
  LEFT JOIN far h ON h.zip_code = z.zip_code AND h.kind = 'hospital' LEFT JOIN far a ON a.zip_code = z.zip_code AND a.kind = 'airport'
),
city_rows AS (
  SELECT 'city' AS kind, NAME AS name, city_key(NAME) AS city_key, census_names(NAMELSAD) AS also_called, STUSPS AS state, INTPTLAT AS latitude, INTPTLONG::DOUBLE AS longitude, 'census' AS source, map_shape(geom) AS shape, '1600000US' || GEOID AS geo_id
  FROM 'data/static/landed/place_shapes.parquet' SEMI JOIN states ON fips = STATEFP LEFT JOIN (SELECT GEOID, INTPTLAT, INTPTLONG FROM 'data/static/landed/place_points.parquet') USING (GEOID)
),
town_rows AS (  -- townships and New York's boroughs: Connecticut's have new county numbers in the survey, so they meet on state and town
  SELECT 'town' AS kind, any_value(name) AS name, any_value(city_key(name)) AS city_key, any_value(also_called) AS also_called, state, 'census' AS source, geo_id
  FROM (SELECT DISTINCT state, GEOID_COUSUB_20[6:] AS town, GEOID_COUSUB_20 AS geoid, regexp_replace(NAMELSAD_COUSUB_20, ' [a-z]+$', '') AS name, census_names(NAMELSAD_COUSUB_20) AS also_called
        FROM 'data/static/landed/zcta_cousub.parquet' JOIN states ON fips = left(GEOID_COUSUB_20, 2) WHERE regexp_matches(NAMELSAD_COUSUB_20, ' (town|township|borough|village|city)$')) t
  JOIN (SELECT geo_id, geo_id[10:11] AS fips, geo_id[15:] AS town FROM housing WHERE geo_id LIKE '0600000US%') h
    ON h.town = t.town AND h.fips = left(t.geoid, 2) AND (h.fips = '09' OR geo_id[10:] = geoid)
  GROUP BY state, geo_id
),
state_rows AS (SELECT 'state' AS kind, state_name AS name, state, 'census' AS source, '0400000US' || fips AS geo_id FROM states),
everything AS (
  SELECT kind, name, detail, state, tile_x(longitude) AS x, tile_y(latitude) AS y, latitude, longitude, outline, zip_code, source FROM located
  UNION ALL BY NAME FROM zip_rows
  UNION ALL BY NAME FROM city_rows
  UNION ALL BY NAME FROM town_rows
  UNION ALL BY NAME FROM state_rows
  UNION ALL BY NAME SELECT 'country' AS kind, 'United States' AS name, 'US' AS state, 'census' AS source, '0100000US' AS geo_id
  UNION ALL BY NAME SELECT 'city_name' AS kind, city AS name, city AS city_key, state, rank::UTINYINT AS rank, zip_codes, 'census' AS source FROM city_names
  UNION ALL BY NAME SELECT 'transit_line' AS kind, name, mode AS detail, state, agency, short_name, color, 'ntm' AS source, shape FROM transit_lines
)
SELECT kind, name, detail, state, zip_code, latitude, longitude, x, y, outline, source, geo_id,
       CASE WHEN geo_id IS NOT NULL AND homes IS NOT NULL THEN {'total': homes, 'owned': owned, 'rented': rented, 'for_rent': for_rent, 'for_sale': for_sale} END AS homes,
       zip_facts, city_key, also_called, rank, zip_codes, agency, short_name, color, shape
FROM everything LEFT JOIN housing USING (geo_id);

COPY (FROM us ORDER BY state, x IS NULL, x, y, kind, name, latitude, longitude)
TO 'db/static/data/us' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (state), OVERWRITE_OR_IGNORE, FILENAME_PATTERN 'us', ROW_GROUP_SIZE 20480);
