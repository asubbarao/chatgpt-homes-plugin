-- The static layer as the plugin reads it: views on the Parquet files in db/static/data. Run from the repo folder. Needs
-- no extension and no network, and reading only what a question needs, it is as quick as a table.
CREATE OR REPLACE VIEW static_points AS FROM read_parquet('db/static/data/points/*/*.parquet', hive_partitioning = true, hive_types = {'state': VARCHAR});
CREATE OR REPLACE VIEW static_zips AS FROM 'db/static/data/zips.parquet';
CREATE OR REPLACE VIEW static_city_zips AS FROM 'db/static/data/city_zips.parquet';
-- These three have a shape column (GEOMETRY). Reading it as a map needs the spatial extension: ST_AsGeoJSON(shape).
CREATE OR REPLACE VIEW static_zip_shapes AS FROM 'db/static/data/zip_shapes.parquet';
CREATE OR REPLACE VIEW static_places AS FROM 'db/static/data/places.parquet';
CREATE OR REPLACE VIEW static_transit_lines AS FROM 'db/static/data/transit_lines.parquet';

CREATE OR REPLACE MACRO static_miles(lat1, lon1, lat2, lon2) AS
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));

-- The nearest place of each kind around one spot: FROM nearest_places(30.2672, -97.7431, ['park', 'school'], 2).
-- For many homes at once, join static_points by tile (x, y) as db/3_homes.sql does.
CREATE OR REPLACE MACRO nearest_places(p_lat, p_lon, p_kinds, p_miles) AS TABLE
SELECT kind, arg_min(name, miles) AS name, arg_min(detail, miles) AS detail, round(min(miles), 2) AS miles
FROM (SELECT kind, name, detail, static_miles(p_lat, p_lon, latitude, longitude) AS miles FROM static_points
      WHERE list_contains(p_kinds, kind) AND latitude BETWEEN p_lat - p_miles / 68.7 AND p_lat + p_miles / 68.7 AND longitude BETWEEN p_lon - p_miles / (68.7 * cos(radians(p_lat))) AND p_lon + p_miles / (68.7 * cos(radians(p_lat))))
WHERE miles <= p_miles GROUP BY kind ORDER BY miles;
