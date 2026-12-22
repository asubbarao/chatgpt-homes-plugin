-- The static layer as the plugin reads it. Everything is one dataset, static_us, made by db/static/4_build.sql; the other
-- views are the parts of it that a question asks for. Run from the repo folder,
-- after db/addresses.sql. Needs no extension and no network.
CREATE OR REPLACE VIEW static_us AS FROM read_parquet('db/static/data/us/*/*.parquet', hive_partitioning = true, hive_types = {'state': 'VARCHAR'});

CREATE OR REPLACE VIEW static_points AS SELECT state, x, y, kind, name, detail, latitude, longitude, outline, zip_code, source FROM static_us WHERE x IS NOT NULL;
CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, state, latitude, longitude, zip_facts.*, homes FROM static_us WHERE kind = 'zip';
CREATE OR REPLACE VIEW static_city_zips AS SELECT state, city_key AS city, rank, unnest(zip_codes) AS zip_code, generate_subscripts(zip_codes, 1) AS turn FROM static_us WHERE kind = 'city_name';
-- These have a shape column (GEOMETRY). Turning it into a map needs the spatial extension: ST_AsGeoJSON(shape).
CREATE OR REPLACE VIEW static_zip_shapes AS SELECT zip_code, state, shape FROM static_us WHERE kind = 'zip' AND shape IS NOT NULL;
CREATE OR REPLACE VIEW static_places AS SELECT geo_id[10:] AS place_id, name AS city, city_key, state, latitude, longitude, homes, shape FROM static_us WHERE kind = 'city';
CREATE OR REPLACE VIEW static_transit_lines AS SELECT agency, name, short_name, detail AS mode, color, state, shape FROM static_us WHERE kind = 'transit_line';

-- How many homes an area has: expected_homes('Austin', 'TX', NULL), (NULL, 'TX', '78704'), (NULL, 'TX', NULL) or, for the
-- country, (NULL, NULL, NULL). total is every home; for_rent and for_sale are the empty ones that were on offer when the
-- Census Bureau asked (2020 to 2024, estimates), so they tell the size of a market and not today's exact count.
-- No row: an area the Census Bureau does not know by that name.
CREATE OR REPLACE MACRO expected_homes(p_city, p_state, p_zip) AS TABLE
SELECT unnest(homes) FROM static_us
WHERE homes IS NOT NULL AND CASE
    WHEN p_zip IS NOT NULL THEN kind = 'zip' AND zip_code = p_zip
    WHEN p_city IS NOT NULL THEN kind IN ('city', 'town') AND state = upper(p_state) AND list_contains(also_called, city_key(p_city))
    WHEN p_state IS NOT NULL THEN kind = 'state' AND state = upper(p_state)
    ELSE kind = 'country' END
ORDER BY kind, homes.total DESC LIMIT 1;

CREATE OR REPLACE MACRO static_miles(lat1, lon1, lat2, lon2) AS
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));

-- The nearest place of each kind around one spot: FROM nearest_places(30.2672, -97.7431, ['park', 'school'], 2).
-- For many homes at once, join static_points by tile (x, y) as db/3_homes.sql does.
CREATE OR REPLACE MACRO nearest_places(p_lat, p_lon, p_kinds, p_miles) AS TABLE
SELECT kind, arg_min(name, miles) AS name, arg_min(detail, miles) AS detail, round(min(miles), 2) AS miles
FROM (SELECT kind, name, detail, static_miles(p_lat, p_lon, latitude, longitude) AS miles FROM static_points
      WHERE list_contains(p_kinds, kind) AND latitude BETWEEN p_lat - p_miles / 68.7 AND p_lat + p_miles / 68.7 AND longitude BETWEEN p_lon - p_miles / (68.7 * cos(radians(p_lat))) AND p_lon + p_miles / (68.7 * cos(radians(p_lat))))
WHERE miles <= p_miles GROUP BY kind ORDER BY miles;
