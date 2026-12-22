-- The static layer as the plugin reads it. Everything is one dataset, static_us, made by db/static/4_build.sql; the other
-- views are the parts of it that a question asks for. Run from the repo folder,
-- after db/addresses.sql. Needs no extension and no network.
CREATE OR REPLACE VIEW static_us AS SELECT * REPLACE (latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude) FROM read_parquet('db/static/data/us/*/*.parquet', hive_partitioning = true, hive_types = {'state': 'VARCHAR'});

-- Things to be near. Schools also have level, low_grade, high_grade, students, students_per_teacher and run_by (the district
-- or charter that runs it).
CREATE OR REPLACE VIEW static_points AS SELECT state, x, y, kind, name, detail, latitude, longitude, outline, zip_code, source, level, low_grade, high_grade, students, students_per_teacher, run_by FROM static_us WHERE x IS NOT NULL;
CREATE OR REPLACE VIEW static_schools AS SELECT name, detail, level, low_grade, high_grade, students, students_per_teacher, run_by, detail NOT LIKE 'private%' AS public, detail LIKE '%charter%' AS charter, state, zip_code, latitude, longitude, x, y FROM static_us WHERE kind = 'school';
CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, state, latitude, longitude, zip_facts.*, homes, people, living, crime, risk, climate, getting_around, school_district, miles_to, within_mile FROM static_us WHERE kind = 'zip';
-- What an area is like, every fact in a column of its own: neighborhood, zip, city, town, county, school_district, state, country.
-- miles_to and within_mile are for neighborhoods and ZIP codes, from where their people live; the risks are percentiles of all
-- neighborhoods (90: a home there loses more to it in a typical year than in 90 of 100); in_flood_zone and the shares go from 0 to 1.
CREATE OR REPLACE VIEW static_areas AS
SELECT kind, name, CASE WHEN kind = 'zip' THEN coalesce(zip_facts.post_city, zip_facts.place) WHEN kind IN ('city', 'town') THEN name ELSE in_city END AS city, zip_code, zip_facts.county AS county, state, geo_id, latitude, longitude, school_district, people,
       homes.total AS homes, homes.owned::DOUBLE / nullif(homes.owned + homes.rented, 0) AS owned_share, homes.for_rent AS homes_for_rent, homes.for_sale AS homes_for_sale,
       living.*, living.property_tax / nullif(living.home_value, 0) AS tax_rate, 12.0 * living.rent / nullif(living.home_value, 0) AS rent_to_price,
       crime.violent AS violent_crime, crime.property AS property_crime, crime.reported_by AS crime_reported_by, getting_around.*,
       risk.in_flood_zone AS in_flood_zone, risk.flood AS flood_risk, risk.coastal_flood AS coastal_flood_risk, risk.wildfire AS wildfire_risk, risk.hurricane AS hurricane_risk, risk.tornado AS tornado_risk, risk.earthquake AS earthquake_risk, risk.heat AS heat_risk, risk.winter_storm AS winter_storm_risk, risk.hail AS hail_risk,
       climate.*, students, students_per_teacher, miles_to, within_mile  -- miles_to.park, within_mile.restaurant
FROM static_us WHERE geo_id IS NOT NULL;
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

-- How many places of a kind lie around one spot: FROM places_within(40.7808, -73.9730, 'restaurant', 0.5).
CREATE OR REPLACE MACRO places_within(p_lat, p_lon, p_kind, p_miles) AS TABLE
SELECT name, detail, round(static_miles(p_lat, p_lon, latitude, longitude), 2) AS miles, latitude, longitude FROM static_points
WHERE kind = p_kind AND NOT outline AND latitude BETWEEN p_lat - p_miles / 68.7 AND p_lat + p_miles / 68.7 AND longitude BETWEEN p_lon - p_miles / (68.7 * cos(radians(p_lat))) AND p_lon + p_miles / (68.7 * cos(radians(p_lat)))
  AND static_miles(p_lat, p_lon, latitude, longitude) <= p_miles ORDER BY miles;

-- Is a spot in a flood zone? The zone's letters (A and AE: a chance of one in a hundred a year; V and VE: with waves), or no
-- row. True to about 100 metres and only where there are buildings; FEMA's own map decides for a home near the line.
CREATE OR REPLACE MACRO flood_zone_at(p_lat, p_lon) AS TABLE
SELECT detail AS zone FROM static_points WHERE kind = 'flood_zone' AND latitude BETWEEN p_lat - 0.00051 AND p_lat + 0.00051 AND longitude BETWEEN p_lon - 0.00051 AND p_lon + 0.00051 LIMIT 1;
