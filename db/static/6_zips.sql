-- Step 6 of the static layer: what each ZIP code has, counted once so that nobody has to count it during a search, and
-- the lines trains and ferries run on. Needs no network.
.read db/static/0_setup.sql
CREATE OR REPLACE TEMP VIEW static_points AS FROM read_parquet('db/static/data/points/*/*.parquet', hive_partitioning = true);
CREATE OR REPLACE TEMP MACRO static_miles(lat1, lon1, lat2, lon2) AS  -- as in read.sql, which cannot be read before its files exist
  7917.5 * asin(sqrt(sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2));

CREATE OR REPLACE TEMP TABLE zips AS FROM 'data/static/landed/zip_middles.parquet';
CREATE OR REPLACE TEMP TABLE far_nearest AS  -- things worth a drive: the nearest however far
SELECT zip_code, kind, round(min(d), 1) AS miles, arg_min(name, d) AS name
FROM (SELECT z.zip_code, p.kind, p.name, static_miles(z.latitude, z.longitude, p.latitude, p.longitude) AS d
      FROM zips z JOIN static_points p ON p.kind IN ('train_station', 'hospital', 'airport') AND NOT p.outline AND abs(p.latitude - z.latitude) < 1.5 AND abs(p.longitude - z.longitude) < 2.5)
GROUP BY ALL;
-- A ZIP code made since 2020 has no outline, so what is in it is unknown (NULL), not none.
CREATE OR REPLACE TEMP MACRO counted(n, known) AS CASE WHEN known THEN coalesce(n, 0)::INTEGER END;
COPY (
  WITH inside AS (PIVOT (SELECT zip_code, kind FROM static_points WHERE NOT outline AND zip_code IS NOT NULL)
                  ON kind IN ('school', 'college', 'park', 'playground', 'dog_park', 'library', 'grocery', 'small_grocery', 'pharmacy', 'hospital', 'train_station', 'bus_stop') USING count(*) GROUP BY zip_code)
  SELECT z.*, counted(school, has_shape) AS schools, counted(college, has_shape) AS colleges, counted(park, has_shape) AS parks, counted(playground, has_shape) AS playgrounds, counted(dog_park, has_shape) AS dog_parks, counted("library", has_shape) AS libraries,
         counted(grocery, has_shape) AS groceries, counted(small_grocery, has_shape) AS small_groceries, counted(pharmacy, has_shape) AS pharmacies, counted(hospital, has_shape) AS hospitals, counted(train_station, has_shape) AS train_stations, counted(bus_stop, has_shape) AS bus_stops,
         t.name AS nearest_train_station, t.miles AS train_station_miles, h.name AS nearest_hospital, h.miles AS hospital_miles, a.name AS nearest_airport, a.miles AS airport_miles
  FROM zips z LEFT JOIN inside USING (zip_code)
  LEFT JOIN far_nearest t ON t.zip_code = z.zip_code AND t.kind = 'train_station'
  LEFT JOIN far_nearest h ON h.zip_code = z.zip_code AND h.kind = 'hospital'
  LEFT JOIN far_nearest a ON a.zip_code = z.zip_code AND a.kind = 'airport'
  WHERE z.state IN (SELECT STUSPS FROM 'data/static/landed/county_shapes.parquet' WHERE STATEFP <= '56')
  ORDER BY z.zip_code
) TO 'db/static/data/zips.parquet' (FORMAT parquet, COMPRESSION zstd);

-- One row per train or ferry route. The feeds draw a route once per variant and direction; here they are one drawing.
COPY (
  WITH named AS (SELECT NTAD_NTD_ID AS ntd_id, any_value(coalesce(nullif(Common_Name, ''), Agency_Name)) AS agency, any_value(State) AS state FROM 'data/static/landed/transit_agencies.parquet' GROUP BY ALL),
  drawn AS (
    SELECT agency, coalesce(nullif(route_long_name, ''), nullif(route_short_name, ''), route_id) AS name, nullif(route_short_name, '') AS short_name,
           CASE WHEN route_type_text LIKE '%Subway%' THEN 'subway' WHEN route_type_text LIKE '%Tram,%' THEN 'light rail' WHEN route_type_text = 'Rail' THEN 'rail' WHEN route_type_text = 'Ferry' THEN 'ferry' ELSE 'cable car or monorail' END AS mode,
           nullif(lower(route_color), '') AS color, ST_ReducePrecision(ST_SimplifyPreserveTopology(ST_Force2D(SHAPE), 0.0003), 0.0001) AS shape
    FROM 'data/static/landed/transit_routes.parquet' LEFT JOIN named USING (ntd_id)
    WHERE regexp_matches(route_type_text, 'Subway|Tram,|^Rail$|Ferry|Cable tram|Monorail|Funicular') AND state IS DISTINCT FROM 'PR'
  )
  SELECT agency, name, short_name, mode, any_value(color) AS color, ST_Union_Agg(shape) AS shape FROM drawn GROUP BY ALL ORDER BY agency, mode, name
) TO 'db/static/data/transit_lines.parquet' (FORMAT parquet, COMPRESSION zstd);
