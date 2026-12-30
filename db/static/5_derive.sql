-- The tables a question is asked of. 4_build.sql makes the one dataset; this turns it into a few flat tables with the work
-- already done: distances measured, places counted, areas ranked, labelled and matched with those like them. ChatGPT writes
-- SQL against these (see ask.sql). Run from the repo folder, after 4_build.sql. Needs the spatial extension, no network.
.read db/addresses.sql
.read db/static/read.sql
SET GLOBAL parquet_metadata_cache = true;  -- the whole country is read many times here
LOAD spatial;
SET preserve_insertion_order = false;
SET geometry_always_xy = true;

-- 1. AREAS: one flat row for each. What sort of people live there (income, schooling) is left out: homes are not to be chosen by that.
CREATE OR REPLACE TEMP TABLE flat AS
WITH far AS (SELECT "_id" AS geo_id, COLUMNS('^([a-z].*)$') AS 'miles_to_\1'
  FROM (SELECT geo_id AS "_id", miles_to.* FROM static_areas WHERE miles_to IS NOT NULL)),
near AS (SELECT "_id" AS geo_id, COLUMNS('^([a-z].*)$') AS '\1s_within_mile'
  FROM (SELECT geo_id AS "_id", within_mile.* RENAME (grocery AS grocerie, small_grocery AS small_grocerie, pharmacy AS pharmacie, library AS librarie,
  fatal_crash AS fatal_crashe) FROM static_areas WHERE within_mile IS NOT NULL)),
land AS (  -- a ZIP code's land is on record; any other area's is measured from its outline
  SELECT geo_id, CASE WHEN kind = 'zip' THEN zip_facts.land_sq_miles END AS on_record, CASE WHEN on_record IS NULL THEN ST_Area_Spheroid(shape) / 2589988
    END AS measured
  FROM static_us WHERE geo_id IS NOT NULL AND kind NOT IN ('state', 'country')
)
SELECT a.geo_id AS id, kind, name, city, zip_code, county, metro, state, round(latitude, 5) AS latitude, round(longitude, 5) AS longitude, school_district,
       a.* EXCLUDE (kind, name, city, zip_code, county, metro, state, geo_id, latitude, longitude, school_district, household_income, college_share, miles_to,
       within_mile, students, students_per_teacher,
                    miles_to_highway, miles_to_main_road, miles_to_railway, miles_to_airport, miles_to_train_station, miles_to_hospital,
                    miles_to_superfund_site, miles_to_ocean, miles_to_beach, miles_to_lake, miles_to_ski_resort, restaurants_within_mile,
                    coffee_shops_within_mile, bars_within_mile, parks_within_mile, groceries_within_mile, ev_chargers_within_mile, historic_places_within_mile,
                    fatal_crashes_within_mile),
       round(people / nullif(coalesce(on_record, measured), 0))::INTEGER AS people_per_sq_mile,
       a.students AS district_students, a.students_per_teacher AS district_students_per_teacher,
       far.* EXCLUDE (geo_id), near.* EXCLUDE (geo_id)
FROM static_areas a LEFT JOIN far USING (geo_id) LEFT JOIN near USING (geo_id) LEFT JOIN land USING (geo_id);

-- Neighborhoods by name (Capitol Hill): what their tracts are like, each counted by how many of its people live in the
-- neighborhood. People and homes are added up, everything else is averaged.
CREATE OR REPLACE TEMP TABLE pieces AS SELECT id AS hood_id, outline, unnest(tracts, recursive := true) FROM static_named_neighborhoods;
-- Doubles are added in the order of their tracts, and two districts of one weight are told apart by name: the same numbers in every build.
CREATE OR REPLACE TEMP TABLE hood_facts AS
SELECT hood_id AS id, round(sum(p.people * part))::INTEGER AS people, round(sum(p.homes * part))::INTEGER AS homes,
  round(sum(p.homes_for_rent * part))::INTEGER AS homes_for_rent, round(sum(p.homes_for_sale * part))::INTEGER AS homes_for_sale,
  arg_max(p.school_district, (w, p.school_district)) AS school_district, arg_max(p.crime_reported_by, (w, p.crime_reported_by)) AS crime_reported_by,
       sum(COLUMNS(* EXCLUDE (hood_id, w, part, id, kind, name, city, zip_code, county, metro, state, latitude, longitude, school_district, crime_reported_by,
       people, homes, homes_for_rent, homes_for_sale, district_students,
       district_students_per_teacher)) * w ORDER BY p.id) / sum(CASE WHEN COLUMNS(*
       EXCLUDE (hood_id, w, part, id, kind, name, city, zip_code, county, metro, state, latitude, longitude, school_district, crime_reported_by, people, homes,
       homes_for_rent, homes_for_sale, district_students, district_students_per_teacher)) IS NOT NULL THEN w END ORDER BY p.id)
FROM (SELECT hood_id, part, (part * people)::DOUBLE AS w, flat.* FROM pieces JOIN flat ON flat.id = '1400000US' || tract WHERE people > 0) p GROUP BY hood_id;
INSERT INTO flat BY NAME SELECT f.*, 'named_neighborhood' AS kind, name, city, zip_code, county, metro, state, round(latitude, 5) AS latitude,
  round(longitude, 5) AS longitude FROM hood_facts f JOIN static_named_neighborhoods USING (id);
-- And the names of a tract or ZIP code: the neighborhoods that hold a third of its buildings or more (six in ten where only a middle is known), the closest fit
-- first.
CREATE OR REPLACE TEMP TABLE names AS
SELECT '1400000US' || tract AS id, list(name ORDER BY part DESC, name) AS known_as FROM pieces JOIN static_named_neighborhoods ON id = hood_id
  WHERE part >= CASE WHEN pieces.outline THEN 0.33 ELSE 0.6 END GROUP BY tract
UNION ALL SELECT '860Z200US' || zip, list(DISTINCT name ORDER BY name) FROM (SELECT name, unnest(zip_codes) AS zip FROM static_named_neighborhoods)
  GROUP BY zip;

-- 2. RANGES: how low and high each number goes among areas of a kind, in the country and in each state. Added up column by
-- column, because one row for each area and number would be 27 million of them.
CREATE OR REPLACE TEMP VIEW numbers AS SELECT id, kind, state,
  (COLUMNS(* EXCLUDE (id, kind, name, city, zip_code, county, metro, state, latitude, longitude, school_district, crime_reported_by)))::DOUBLE
FROM flat WHERE kind IN ('neighborhood', 'named_neighborhood', 'zip', 'city', 'county', 'metro', 'school_district') AND people >= 100;
CREATE OR REPLACE TEMP TABLE ranges AS
WITH spread AS (
  SELECT kind, coalesce(state, 'US') AS state,
    {'areas': count(COLUMNS(* EXCLUDE (id, kind, state)))::INTEGER, 'lowest': min(COLUMNS(* EXCLUDE (id, kind, state))),
    'highest': max(COLUMNS(* EXCLUDE (id, kind, state))),
         'parts': quantile_cont(COLUMNS(* EXCLUDE (id, kind, state)), [0.1, 0.25, 0.5, 0.75, 0.9])}
  FROM (SELECT id, kind, state, round(COLUMNS(* EXCLUDE (id, kind, state)), 4) FROM numbers) GROUP BY GROUPING SETS ((kind), (kind, state))
)
SELECT kind, state, fact, r.areas, r.lowest, round(r.parts[1], 4)::DOUBLE AS p10, round(r.parts[2], 4)::DOUBLE AS p25, round(r.parts[3], 4)::DOUBLE AS middle,
  round(r.parts[4], 4)::DOUBLE AS p75, round(r.parts[5], 4)::DOUBLE AS p90, r.highest
FROM (UNPIVOT spread ON COLUMNS(* EXCLUDE (kind, state)) INTO NAME fact VALUE r) WHERE r.areas > 0;

-- 3. TAGS: a word for what an area is like. The rule stands beside the word, and only here.
CREATE OR REPLACE TEMP TABLE tags (tag VARCHAR, meaning VARCHAR, rule VARCHAR);
INSERT INTO tags SELECT unnest([
  ('very_walkable', 'Most errands can be done on foot', 'walkability >= 15.25'),
  ('walkable', 'Many errands can be done on foot', 'walkability >= 10.5'),
  ('needs_a_car', 'Little is within a walk', 'walkability < 5.75'),
  ('by_the_train', 'A train, subway or tram station within half a mile', 'miles_to_train_station <= 0.5'),
  ('good_transit', '100,000 jobs or more within 45 minutes by public transport', 'jobs_by_transit >= 100000'),
  ('short_commute', 'People get to work in under 20 minutes on average', 'commute_minutes < 20'),
  ('long_commute', 'People need over 35 minutes to work on average', 'commute_minutes > 35'),
  ('many_work_from_home', 'A quarter or more of workers work from home', 'home_office_share >= 0.25'),
  ('low_price_for_state', 'The middle home is worth less than in three of four such areas of the state', 'home_value_percent_in_state <= 25'),
  ('high_price_for_state', 'The middle home is worth more than in three of four such areas of the state', 'home_value_percent_in_state >= 75'),
  ('low_rent_for_state', 'The middle rent is lower than in three of four such areas of the state', 'rent_percent_in_state <= 25'),
  ('high_rent_for_state', 'The middle rent is higher than in three of four such areas of the state', 'rent_percent_in_state >= 75'),
  ('low_property_tax', 'Property tax under 0.6 percent of the home''s worth a year', 'tax_rate < 0.006'),
  ('high_property_tax', 'Property tax over 1.8 percent of the home''s worth a year', 'tax_rate > 0.018'),
  ('good_schools', 'The public schools around did better in the state tests of 2018-19 than two of three in the state', 'school_rank >= 67'),
  ('top_schools', 'The public schools around did better in the state tests of 2018-19 than 85 of 100 in the state', 'school_rank >= 85'),
  ('no_state_income_tax', 'The state takes no income tax on wages (Washington taxes only large capital gains)', 'income_tax_per_person < 150'),
  ('no_state_sales_tax', 'The state has no sales tax of its own; cities may', 'sales_tax_per_person = 0'),
  ('low_home_insurance', 'The middle owner pays under 1,000 dollars a year for home insurance', 'home_insurance < 1000'),
  ('high_home_insurance', 'The middle owner pays 3,000 dollars a year or more for home insurance', 'home_insurance >= 3000'),
  ('insurers_leaving', 'Insurers did not renew two in a hundred home policies or more a year', 'insurance_not_renewed >= 0.02'),
  ('rural_loans', 'Nine in ten people or more live where the Department of Agriculture lends for a home without a down payment; income limits apply',
  'rural_loan_share >= 0.9'),
  ('cheap_power', 'Electricity under 12 cents a kilowatt hour', 'power_price < 12'),
  ('prices_rising_fast', 'Home prices rose by 6 percent or more in the last year', 'price_change_1_year >= 0.06'),
  ('prices_falling', 'Home prices fell by 2 percent or more in the last year', 'price_change_1_year <= -0.02'),
  ('much_building', 'The county allowed 20 new homes or more in 2025 for each 1,000 it has', 'new_homes_per_1000 >= 20'),
  ('clean_air', 'Under 6 micrograms of fine particles', 'fine_particles < 6'),
  ('sunny', 'A clear or nearly clear sky in 56 of 100 hours by day or more, as in a quarter of the country', 'clear_sky_percent >= 56'),
  ('muggy_summers', 'The summer air is sticky: a dew point of 68 F or more', 'summer_dew_point >= 68'),
  ('dry_summers', 'The summer air is dry: a dew point under 52 F', 'summer_dew_point < 52'),
  ('historic', '25 places or more on the National Register of Historic Places within a mile', 'historic_places_within_mile >= 25'),
  ('ev_ready', '10 public charging spots or more within a mile', 'ev_chargers_within_mile >= 10'),
  ('new_homes', 'The middle home was built in 2005 or later', 'year_built >= 2005'),
  ('prewar_homes', 'The middle home was built before 1945', 'year_built < 1945'),
  ('mostly_houses', 'Four of five homes or more stand alone', 'detached_share >= 0.8'),
  ('townhouses', 'A quarter of the homes or more are townhouses', 'townhouse_share >= 0.25'),
  ('mostly_apartments', 'Half of the homes or more are in buildings of five or more', 'apartment_share >= 0.5'),
  ('mostly_owners', 'Four of five homes or more are lived in by their owner', 'owned_share >= 0.8'),
  ('mostly_renters', 'Three of five homes or more are rented', 'owned_share <= 0.4'),
  ('low_crime_town', 'The local police report under 1 violent crime and under 10 thefts and burglaries a year per 1,000 people. True of the whole town, not of '
  'its parts', 'violent_crime < 1 AND property_crime < 10'),
  ('high_crime_town', 'The local police report over 8 violent crimes a year per 1,000 people. True of the whole town, not of its parts', 'violent_crime > 8'),
  ('no_flood_zone', 'Under 1 in 100 buildings stand in a flood zone', 'in_flood_zone < 0.01'),
  ('flood_prone', 'One in five buildings or more stands in a flood zone', 'in_flood_zone >= 0.2'),
  ('wildfire_prone', 'Worse expected loss from wildfire than in 90 of 100 neighborhoods', 'wildfire_risk >= 90'),
  ('hurricane_prone', 'Worse expected loss from hurricanes than in 90 of 100 neighborhoods', 'hurricane_risk >= 90'),
  ('tornado_prone', 'Worse expected loss from tornadoes than in 90 of 100 neighborhoods', 'tornado_risk >= 90'),
  ('earthquake_prone', 'Worse expected loss from earthquakes than in 90 of 100 neighborhoods', 'earthquake_risk >= 90'),
  ('low_disaster_risk', 'None of flood, wildfire, hurricane, tornado and earthquake is worse than in half of the country',
  'greatest(coalesce(flood_risk, 0), coalesce(coastal_flood_risk, 0), coalesce(wildfire_risk, 0), coalesce(hurricane_risk, 0), coalesce(tornado_risk, 0), '
  'coalesce(earthquake_risk, 0)) <= 50 AND flood_risk IS NOT NULL'),
  ('mild_winters', 'Winter nights usually stay above 40 F', 'winter_low >= 40'),
  ('cold_winters', 'Winter nights usually fall below 15 F', 'winter_low < 15'),
  ('hot_summers', 'Summer afternoons usually pass 92 F', 'summer_high >= 92'),
  ('cool_summers', 'Summer afternoons usually stay below 80 F', 'summer_high < 80'),
  ('snowy', '50 inches of snow or more a year', 'snow_inches >= 50'),
  ('hardly_any_snow', 'Under 2 inches of snow a year', 'snow_inches < 2'),
  ('dry', 'Under 16 inches of rain a year', 'rain_inches < 16'),
  ('rainy', '50 inches of rain or more a year', 'rain_inches >= 50'),
  ('near_beach', 'An ocean beach within 3 miles', 'miles_to_beach <= 3 AND miles_to_ocean <= 3'),
  ('near_ocean', 'The sea within 3 miles', 'miles_to_ocean <= 3'),
  ('near_lake', 'A lake within a mile', 'miles_to_lake <= 1'),
  ('near_skiing', 'A ski resort within 15 miles', 'miles_to_ski_resort <= 15'),
  ('by_a_park', 'A park within a quarter mile', 'miles_to_park <= 0.25'),
  ('near_college', 'A college or university within a mile', 'miles_to_college <= 1'),
  ('restaurants_around', '50 restaurants or more within a mile', 'restaurants_within_mile >= 50'),
  ('nightlife', '15 bars or more within a mile', 'bars_within_mile >= 15'),
  ('grocery_on_foot', 'A supermarket within half a mile', 'miles_to_grocery <= 0.5'),
  ('far_from_hospital', 'No hospital within 20 miles', 'coalesce(miles_to_hospital, 99) > 20 AND miles_to_highway IS NOT NULL'),
  ('near_airport', 'An airport with airline flights within 15 miles', 'miles_to_airport <= 15'),
  ('away_from_traffic', 'No highway or railway within a mile and no airport within 5',
  'miles_to_highway > 1 AND coalesce(miles_to_railway, 99) > 1 AND coalesce(miles_to_airport, 99) > 5'),
  ('by_a_highway', 'A highway within a quarter mile', 'miles_to_highway <= 0.25'),
  ('rural', 'Under 100 people a square mile', 'people_per_sq_mile < 100'),
  ('dense', '10,000 people a square mile or more', 'people_per_sq_mile >= 10000')], max_depth := 2);
-- With the place of its home value and rent among areas of its kind in the state: 0 the lowest, 100 the highest.
CREATE OR REPLACE TEMP TABLE placed AS
SELECT flat.* EXCLUDE (ranked), CASE WHEN ranked AND home_value IS NOT NULL
  THEN round(100 * percent_rank() OVER (PARTITION BY kind, state, ranked AND home_value IS NOT NULL ORDER BY home_value))::UTINYINT
  END AS home_value_percent_in_state,
       CASE WHEN ranked AND rent IS NOT NULL
         THEN round(100 * percent_rank() OVER (PARTITION BY kind, state, ranked AND rent IS NOT NULL ORDER BY rent))::UTINYINT END AS rent_percent_in_state,
         known_as
FROM (SELECT *, coalesce(kind IN ('neighborhood', 'named_neighborhood', 'zip', 'city', 'county', 'metro', 'school_district') AND people >= 100, false) AS ranked
  FROM flat) flat LEFT JOIN names USING (id);
DROP TABLE names;
SET VARIABLE label = (SELECT 'SELECT id, list_filter([' || string_agg('CASE WHEN ' || rule || ' THEN ''' || tag || ''' END', ', ')
  || '], lambda t: t IS NOT NULL) AS tags FROM placed WHERE kind IN (''neighborhood'', ''named_neighborhood'', ''zip'', ''city'', ''county'', ''metro'', '
  '''school_district'')' FROM tags);
CREATE OR REPLACE TEMP TABLE labels AS FROM query(getvariable('label'));

-- 4. LIKE THIS ONE: for each ZIP code the ten most like it by price, homes, density, walkability, food, way to work and weather.
CREATE OR REPLACE TEMP TABLE traits AS
WITH t AS (SELECT id, unnest([{'t': 1, 'v': 1.5 * ln(home_value)}, {'t': 2, 'v': ln(rent)}, {'t': 3, 'v': detached_share}, {'t': 4, 'v': apartment_share},
  {'t': 5, 'v': year_built}, {'t': 6, 'v': ln(1 + people_per_sq_mile)}, {'t': 7, 'v': walkability}, {'t': 8, 'v': ln(1 + restaurants_within_mile)},
                              {'t': 9, 'v': commute_minutes}, {'t': 10, 'v': winter_low}, {'t': 11, 'v': summer_high}, {'t': 12, 'v': owned_share},
                              {'t': 13, 'v': ln(1 + coalesce(miles_to_ocean, 60))}, {'t': 14, 'v': transit_share}]::STRUCT(t INTEGER, v DOUBLE)[],
                              recursive := true) FROM flat WHERE kind = 'zip' AND people >= 500),
scaled AS (SELECT id, t, CASE t WHEN 1 THEN 1.5 ELSE 1 END * (v - avg(v) OVER (PARTITION BY t)) / stddev(v) OVER (PARTITION BY t) AS v FROM t
  WHERE v IS NOT NULL)
SELECT id, list(v ORDER BY t)::FLOAT[14] AS v FROM scaled GROUP BY id HAVING count(v) = 14;
-- To hold every ZIP code against every other is 555 million pairs. So each is first put with the nearest of some 600 centres.
-- Its tenth nearest there is a bound: a centre whose whole group lies beyond it is left out. The answer is exact, whichever the centres are.
CREATE OR REPLACE TEMP TABLE alike AS
WITH to_centre AS (SELECT a.rowid AS one, m.rowid AS centre, array_distance(a.v, m.v) AS far FROM traits a JOIN traits m ON m.rowid % 40 = 0),
grouped AS (SELECT one, v, centre, far FROM (SELECT one, arg_min(centre, far) AS centre, min(far) AS far FROM to_centre GROUP BY one)
  JOIN traits t ON t.rowid = one),
bounds AS (SELECT one, list_max(tenth) AS bound FROM (SELECT a.one, min(array_distance(a.v, b.v), 10) AS tenth FROM grouped a JOIN grouped b USING (centre)
  WHERE a.one <> b.one GROUP BY a.one) WHERE len(tenth) = 10),
in_reach AS (
  SELECT one, centre, coalesce(bound, 'infinity') AS bound FROM to_centre JOIN (SELECT centre, max(far) AS radius FROM grouped GROUP BY centre) USING (centre)
    LEFT JOIN bounds USING (one)
  WHERE far - radius <= coalesce(bound, 'infinity') + 0.001  -- the sums are of single precision
), closest AS (
  SELECT one, unnest(min_by({'other': other, 'apart': apart}, apart, 10), recursive := true)
  FROM (SELECT a.one, b.one AS other, array_distance(t.v, b.v) AS apart, bound FROM in_reach a JOIN grouped b USING (centre) JOIN traits t ON t.rowid = a.one
    WHERE a.one <> b.one) WHERE apart <= bound GROUP BY one
)
SELECT a.id[10:] AS zip_code, b.id[10:] AS similar_zip_code, round(apart::DOUBLE, 2) AS difference FROM closest JOIN traits a ON a.rowid = one
  JOIN traits b ON b.rowid = other;
DROP TABLE traits;

-- 5. NEARBY: for each ZIP code and kind of place, the nearest five by name and how many there are around.
-- homes_at: the map tiles within ten miles of the middle of each ZIP code, and no more. A degree of latitude is 69.1 miles, one of longitude less towards the
-- pole.
CREATE OR REPLACE TEMP TABLE homes_at AS
SELECT zip_code, latitude, longitude, x,
  unnest(range(floor((latitude - 0.1448) / 0.075)::INTEGER, floor((latitude + 0.1448) / 0.075)::INTEGER + 1))::INTEGER AS y
FROM (SELECT zip_code, latitude, longitude,
  unnest(range(floor((longitude - wide) / 0.15)::INTEGER, floor((longitude + wide) / 0.15)::INTEGER + 1))::INTEGER AS x
      FROM (SELECT zip_code, latitude, longitude, 0.1448 / cos(radians(latitude + 0.1448)) AS wide FROM flat WHERE kind = 'zip'));
CREATE OR REPLACE TEMP TABLE nearby AS
-- two at one distance: the first by name, the same in every build
SELECT zip_code, kind, round(min(miles), 2) AS miles, arg_min(name, (miles, name)) FILTER (name IS NOT NULL) AS nearest,
       min_by({'name': name, 'detail': detail, 'miles': round(miles, 2)}, (miles, name, detail), 5) FILTER (name IS NOT NULL AND NOT outline) AS nearest_five,
       CASE WHEN counted THEN count(kind) FILTER (miles <= 1 AND NOT outline)::INTEGER END AS within_1_mile, CASE WHEN counted THEN count(kind)
         FILTER (miles <= 3 AND NOT outline)::INTEGER END AS within_3_miles,
       CASE WHEN counted THEN count(kind) FILTER (miles <= 5 AND NOT outline)::INTEGER END AS within_5_miles, CASE WHEN counted THEN count(kind)
         FILTER (NOT outline)::INTEGER END AS within_10_miles
FROM (SELECT h.zip_code, kind, name, detail, outline, kind NOT IN ('highway', 'main_road', 'railway', 'lake', 'ocean', 'beach', 'lake_beach') AS counted,
  static_miles(h.latitude, h.longitude, p.latitude, p.longitude) AS miles
      FROM static_points p JOIN homes_at h USING (x, y) WHERE kind <> 'flood_zone')
WHERE miles <= 10 GROUP BY zip_code, kind, counted;

-- What is around an area as lists, so that one question can ask for several things at once: list_has_all for each of them,
-- list_has_any for one or the other.
CREATE OR REPLACE TEMP TABLE around AS
SELECT id, list(kind ORDER BY kind) FILTER (miles <= 0.5) AS within_half_mile, list(kind ORDER BY kind) FILTER (miles <= 1) AS within_1_mile,
  list(kind ORDER BY kind) FILTER (miles <= 3) AS within_3_miles, list(kind ORDER BY kind) FILTER (miles <= 5) AS within_5_miles
FROM (SELECT id, fact[10:] AS kind, value AS miles
  FROM (UNPIVOT (SELECT id, COLUMNS('^miles_to_.*')::DOUBLE FROM flat) ON COLUMNS(* EXCLUDE (id)) INTO NAME fact VALUE value) WHERE value <= 5) GROUP BY id;
-- Shops of a chain (25 or more in the country) within 5 miles, and the kitchens of the restaurants within 3, for ZIP codes.
-- 'Cvs Pharmacy' and 'CVS', 'Walmart Supercenter' and 'Walmart SC' are one chain, under the shorter name.
CREATE OR REPLACE TEMP MACRO brand(name) AS regexp_replace(regexp_replace(replace(trim(name), 'Whole Foods Market', 'Whole Foods'), '^The ', '', 'i'),
  '( (pharmacy|supercenter|sc|neighborhood market|wholesale|coffee company|tools|farmers market|donuts|supermarkets?|food market))+$', '', 'i');
CREATE OR REPLACE TEMP VIEW stores AS SELECT x, y, latitude, longitude, brand(name) AS brand, rtrim(lower(brand(name)), '''') AS key FROM static_points
  WHERE kind IN ('grocery', 'pharmacy', 'coffee_shop', 'gym', 'hardware_store') AND name IS NOT NULL;
CREATE OR REPLACE TEMP TABLE chains AS SELECT key, arg_max(brand, n) AS chain, sum(n) AS shops
  FROM (SELECT key, brand, count(latitude) AS n FROM stores GROUP BY ALL)
  GROUP BY key HAVING sum(n) >= 25;
CREATE OR REPLACE TEMP TABLE shops AS
WITH wanted AS (
  SELECT x, y, latitude, longitude, chain, NULL AS kitchen, 5 AS reach FROM stores JOIN chains USING (key)
  UNION ALL SELECT x, y, latitude, longitude, NULL, detail, 3 FROM static_points WHERE kind = 'restaurant' AND detail IS NOT NULL
)
SELECT '860Z200US' || zip_code AS id, list(DISTINCT chain ORDER BY chain) FILTER (chain IS NOT NULL) AS chains_within_5_miles,
  list(DISTINCT kitchen ORDER BY kitchen) FILTER (kitchen IS NOT NULL) AS kitchens_within_3_miles
FROM wanted p JOIN homes_at h USING (x, y) WHERE static_miles(h.latitude, h.longitude, p.latitude, p.longitude) <= reach GROUP BY zip_code;
DROP TABLE homes_at;

-- 6. Write them down.
-- Decimals and 64 bit numbers leave the database as text, so here every number is a plain one.
SET VARIABLE plain = (SELECT 'SELECT ' || string_agg(CASE WHEN data_type LIKE 'DECIMAL%' THEN column_name || '::DOUBLE AS ' || column_name
  WHEN data_type IN ('BIGINT', 'HUGEINT') THEN column_name || '::INTEGER AS ' || column_name ELSE column_name END, ', '
  ORDER BY column_index) || ', tags, within_half_mile, within_1_mile, within_3_miles, within_5_miles, chains_within_5_miles, kitchens_within_3_miles FROM '
  'placed LEFT JOIN labels USING (id) LEFT JOIN around USING (id) LEFT JOIN shops USING (id)' FROM duckdb_columns() WHERE table_name = 'placed');
COPY (FROM query(getvariable('plain')) ORDER BY kind, state, id)
TO 'db/static/data/ask/areas.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 20480);
-- One row for each area and number, with its place among areas of its kind: 0 the lowest, 100 the highest. Not for neighborhoods, which are most of the areas.
COPY (SELECT id, kind, CASE WHEN kind = 'zip' THEN id[10:] END AS zip_code, state, fact, round(value, 4) AS value,
             round(100 * percent_rank() OVER (PARTITION BY kind, state, fact ORDER BY value))::UTINYINT AS percent_in_state,
             round(100 * percent_rank() OVER (PARTITION BY kind, fact ORDER BY value))::UTINYINT AS percent_in_country
      FROM (UNPIVOT (FROM numbers WHERE kind NOT IN ('neighborhood', 'named_neighborhood')) ON COLUMNS(* EXCLUDE (id, kind, state)) INTO NAME fact VALUE value)
        ORDER BY kind, fact, state, id)
TO 'db/static/data/ask/ranks.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2);
COPY (SELECT n.name, also_called, n.city, parts, n.county, n.metro, n.state, zip_codes, outline, round(n.latitude, 5) AS latitude,
  round(n.longitude, 5) AS longitude, f.id AS area_id, people, homes FROM static_named_neighborhoods n LEFT JOIN flat f USING (id) ORDER BY n.state, n.city,
  n.name)
TO 'db/static/data/ask/neighborhoods.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 20480);
COPY (FROM ranges ORDER BY kind, fact, state) TO 'db/static/data/ask/ranges.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2);
COPY (SELECT tag, meaning, rule, count(l.id) FILTER (id LIKE '860%')::INTEGER AS zip_codes FROM tags
  LEFT JOIN (SELECT id, unnest(tags) AS tag FROM labels) l USING (tag) GROUP BY ALL ORDER BY tag) TO 'db/static/data/ask/tags.parquet' (FORMAT parquet);
COPY (FROM alike ORDER BY zip_code, difference) TO 'db/static/data/ask/alike.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2);
-- Minutes by car between ZIP codes, without traffic (OpenTimes, from OpenStreetMap's roads).
COPY (SELECT origin AS from_zip_code, destination AS to_zip_code, minutes FROM 'data/static/landed/drive_times.parquet' WHERE origin <> destination
  ORDER BY ALL) TO 'db/static/data/ask/drive_times.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 122880);
COPY (FROM nearby ORDER BY kind, zip_code) TO 'db/static/data/ask/nearby.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 40960);
-- Places as pins, in the order they are asked for. zip_code is the one they stand in.
COPY (SELECT kind, name, detail,
             -- the words of detail, one by one, and what can be said of a school
             list_filter(list_distinct(list_transform(string_split(coalesce(detail, ''), ', '),
             lambda t: replace(lower(regexp_replace(t, '^\d+ ', '')), ' ', '_'))
                 || CASE WHEN kind = 'school' THEN [CASE WHEN detail LIKE 'public charter%' THEN 'public' END, CASE WHEN detail LIKE 'public charter%'
                 THEN 'charter' END, CASE WHEN high_grade = '12' THEN 'has_grade_12' END, CASE WHEN low_grade IN ('PK', 'KG') THEN 'has_kindergarten' END,
                 CASE WHEN students >= 1000 THEN 'large' WHEN students BETWEEN 1 AND 299 THEN 'small' END, CASE WHEN test_rank >= 90 THEN 'top_results' END,
                 CASE WHEN test_rank >= 67 THEN 'good_results' END, CASE WHEN graduation_percent >= 95 THEN 'nearly_all_graduate' END,
                 CASE WHEN students_per_teacher < 14 THEN 'small_classes' END] ELSE [] END), lambda t: t IS NOT NULL AND t <> ''
                 AND NOT regexp_matches(t, '^(grades|\d|public_charter)')) AS tags,
             state, zip_code, latitude, longitude, level AS school_level, low_grade, high_grade, students, students_per_teacher, run_by AS district, test_rank,
             reading_percent, math_percent, graduation_percent FROM static_points WHERE NOT outline
             AND (name IS NOT NULL OR kind IN ('park', 'playground', 'dog_park', 'ferry_terminal', 'fatal_crash', 'railway_crossing')) ORDER BY kind, state,
             zip_code, name)
TO 'db/static/data/ask/places.parquet' (FORMAT parquet, COMPRESSION zstd, PARQUET_VERSION v2, ROW_GROUP_SIZE 40960);

-- 7. THE DICTIONARY: what every table and column means. A column without a line here stops the script.
CREATE OR REPLACE TEMP TABLE said (table_name VARCHAR, column_name VARCHAR, meaning VARCHAR, unit VARCHAR);
INSERT INTO said SELECT unnest([
  ('areas', '*', 'What a place is like. One row for each ZIP code, neighborhood, city, town, county, metro area, school district and state, so always filter '
  'on kind. Start here; every fact, distance and tag is a column.', NULL),
  ('areas', 'id', 'Key of the area, also in ranks.', NULL),
  ('areas', 'kind', 'The level: neighborhood (a Census tract, about 4,000 people, in every corner of the country), named_neighborhood (one with an everyday '
  'name, such as Capitol Hill, averaged from its tracts; they overlap, and neighborhoods.outline says whether its outline is known), zip, city, town, county, '
  'metro (a big town with its suburbs), school_district, state or country. Everything is already added up at each level, so read the level you need: never add '
  'up or average rows yourself, as areas of different kinds overlap.', NULL),
  ('areas', 'name', 'ZIP code, or name of the area. A neighborhood has a number here and its everyday names in known_as; a named_neighborhood has its name, '
  'such as Wicker Park.', NULL),
  ('areas', 'known_as', 'For a neighborhood or ZIP code: the everyday names of the neighborhoods it is in or holds, such as [Wicker Park, West Town]. Ask '
  'list_contains(known_as, ''Wicker Park'') with the city. NULL where none is known.', NULL),
  ('neighborhoods', '*', 'Every neighborhood with a name, 60,000 of them, and the ZIP codes it stands in. Start here when somebody names one: find it with '
  'name ILIKE and the city or state, then pass zip_codes to search_homes, or read what it is like in areas under area_id. Several cities can have one of the '
  'same name: ask which. None found: the name is not known here, which does not mean that there are no homes.', NULL),
  ('neighborhoods', 'name', 'The everyday name.', NULL), ('neighborhoods', 'also_called', 'Other names, in small letters.', NULL),
  ('neighborhoods', 'city', 'The city it is in; its county where it is in no city.', NULL),
  ('neighborhoods', 'parts', 'The larger parts it lies in, the biggest first, such as [New York, Queens].', NULL),
  ('neighborhoods', 'county', 'Its county.', NULL), ('neighborhoods', 'metro', 'Its metro area.', NULL), ('neighborhoods', 'state', 'Two letters.', NULL),
  ('neighborhoods', 'zip_codes', 'The ZIP codes it stands in, the one with most of it first. They reach beyond it: say so.', NULL),
  ('neighborhoods', 'outline',
  'true: its outline is known. false: only its middle is, and the ZIP codes are those within half a mile (a mile for a big part of a city). Say so.', NULL),
  ('neighborhoods', 'latitude', 'Its middle.', 'degrees'), ('neighborhoods', 'longitude', 'Its middle.', 'degrees'),
  ('neighborhoods', 'area_id', 'Its row in areas (areas.id), with every fact and tag. NULL where nobody is counted in it: read its first ZIP code instead.',
  NULL),
  ('neighborhoods', 'people', 'People, about: in its outline, or in the circle.', 'people'), ('neighborhoods', 'homes', 'Homes of every kind, about.', 'homes'),
  ('areas', 'city', 'City: for a ZIP code as on an envelope, for a neighborhood the one most of its people live in.', NULL),
  ('areas', 'zip_code', 'ZIP code: for a neighborhood the one most of its people live in. Pass these to search_homes.', NULL),
  ('areas', 'county', 'County most of its people live in.', NULL),
  ('areas', 'metro', 'Metro area it belongs to, such as Austin-Round Rock-San Marcos, TX. NULL outside of one. Search with ILIKE ''austin%''.', NULL),
  ('areas', 'state', 'Two letters, such as TX.', NULL),
  ('areas', 'latitude', 'Where its people live on average. static_miles(lat1, lon1, lat2, lon2) gives miles between two spots.', 'degrees'),
  ('areas', 'longitude', 'Where its people live on average.', 'degrees'),
  ('areas', 'school_district', 'School district most of its people live in. It does not say which school an address is assigned to.', NULL),
  ('areas', 'people_per_sq_mile', 'People for each square mile. Under 100 is rural, over 10,000 dense.', 'people a square mile'),
  ('areas', 'crime_reported_by', 'Whose count the crime columns are: the police of a city or county.', NULL),
  ('areas', 'district_students', 'Students in the public schools of the district, for kind = school_district.', 'students'),
  ('areas', 'district_students_per_teacher', 'Students for each teacher, for kind = school_district.', 'students'),
  ('areas', 'home_value_percent_in_state', 'Place of home_value among areas of its kind in the state: 0 the cheapest, 100 the dearest.', '0 to 100'),
  ('areas', 'rent_percent_in_state', 'Place of rent among areas of its kind in the state: 0 the cheapest, 100 the dearest.', '0 to 100'),
  ('areas', 'tags', 'Labels such as walkable or near_beach; the table tags says what each means. For all of several ask list_has_all(tags, [''walkable'', '
  '''by_the_train'']); for one or the other ask list_has_any(tags, [''near_beach'', ''near_lake'']) and never write OR. A tag is missing also where the number '
  'behind it is not known: to rule something out, ask as well that its column IS NOT NULL, such as NOT list_contains(tags, ''high_crime_town'') AND '
  'violent_crime IS NOT NULL.', NULL),
  ('areas', 'within_half_mile',
  'Kinds of places within half a mile of where its people live, as in places.kind and also highway, railway, lake, ocean, beach. All of them: '
  'list_has_all(within_half_mile, [''park'', ''grocery'']). One or the other: list_has_any(within_half_mile, [''gym'', ''swimming_pool'']). To stay away from '
  'something: NOT list_has_any(within_half_mile, [''highway'', ''railway'']). For a city or anything larger: of its middle neighborhood.', NULL),
  ('areas', 'within_1_mile', 'The same within a mile.', NULL), ('areas', 'within_3_miles', 'The same within 3 miles.', NULL),
  ('areas', 'within_5_miles', 'The same within 5 miles.', NULL),
  ('areas', 'chains_within_5_miles',
  'Chains with a shop within 5 miles, for ZIP codes: supermarkets, pharmacies, coffee shops, gyms and hardware stores. The biggest: '
  || (SELECT string_agg(chain, ', ' ORDER BY chain) FROM (SELECT chain FROM chains ORDER BY shops DESC LIMIT 60)) || '.', NULL),
  ('areas', 'kitchens_within_3_miles', 'Kitchens of the restaurants within 3 miles, for ZIP codes, such as ' || (SELECT string_agg(detail, ', ' ORDER BY detail)
  FROM (SELECT detail FROM static_points WHERE kind = 'restaurant' AND detail IS NOT NULL GROUP BY detail ORDER BY count(detail) DESC LIMIT 40)) || '.', NULL),
  ('nearby', '*', 'What is around each ZIP code: one row for each ZIP code and kind of place, with the nearest by name and how many there are. No row: none '
  'within 10 miles.', NULL),
  ('nearby', 'zip_code', 'ZIP code.', NULL),
  ('nearby', 'kind', 'Kind of place, as in places, and also highway, main_road, railway, lake, ocean, beach (on the sea), lake_beach.', NULL),
  ('nearby', 'miles', 'From where the people of the ZIP code live to the nearest, in a straight line. For a park or lake to its edge.', 'miles'),
  ('nearby', 'nearest', 'Name of the nearest that has one.', NULL),
  ('nearby', 'nearest_five', 'The five nearest with a name: a list of {name, detail, miles}.', NULL),
  ('nearby', 'within_1_mile',
  'How many within a mile. NULL for what is a line or an edge and cannot be counted (highway, main_road, railway, lake, ocean, beach, lake_beach): use miles.',
  'places'),
  ('nearby', 'within_3_miles', 'How many within 3 miles.', 'places'),
  ('nearby', 'within_5_miles', 'How many within 5 miles.', 'places'),
  ('nearby', 'within_10_miles', 'How many within 10 miles.', 'places'),
  ('places', '*', 'Every single place: schools, stations, parks, restaurants, shops, hospitals and more, 2.7 million. Always filter on kind and on state or '
  'zip_code. A count is of entries: a big park in several parts, or a shop that moved, can be there twice, so say about how many, or count(DISTINCT name).',
  NULL),
  ('places', 'kind', 'Kinds: ' || (SELECT string_agg(DISTINCT kind, ', ' ORDER BY kind) FROM static_points WHERE NOT outline) || '.', NULL),
  ('places', 'name', 'Name, NULL for some parks and playgrounds. Search with ILIKE.', NULL),
  ('places', 'detail', 'More on it, in small letters: the kitchen of a restaurant (ethiopian), kind of station (subway, Amtrak), of hospital (trauma level, '
  'emergency room), of school (public, private, charter).', NULL),
  ('places', 'tags', 'The same as words in a list. Schools: public, private, charter, high, has_grade_12, has_kindergarten, large (1,000 students or more), '
  'small (under 300), small_classes, good_results (better than two of three in the state), top_results (the best tenth), nearly_all_graduate. Stations: '
  'subway, light_rail, amtrak. Hospitals: emergency_room, level_i_trauma_center. Restaurants: the kitchen. Ask list_has_all(tags, [''public'', '
  '''top_results'']) for all, list_has_any(tags, [''thai'', ''vietnamese'']) for one or the other.', NULL),
  ('places', 'state', 'Two letters.', NULL),
  ('places', 'zip_code', 'ZIP code it stands in.', NULL),
  ('places', 'latitude', 'Where it is.', 'degrees'),
  ('places', 'longitude', 'Where it is.', 'degrees'),
  ('places', 'school_level', 'What a school teaches, one of: ' || (SELECT string_agg(DISTINCT level, ', ' ORDER BY level) FROM static_schools)
  || '. To find every high school ask for school_level IN (''high'', ''secondary'', ''middle to high'', ''elementary to high'') and see high_grade.', NULL),
  ('places', 'low_grade', 'Lowest grade a public school teaches: PK, KG, 1 to 12.', NULL),
  ('places', 'high_grade', 'Highest grade a public school teaches.', NULL),
  ('places', 'students', 'Students of a public school, 2025-26. NULL not known. 0 for programs whose students belong to other schools, so ask for students '
  '> 0.', 'students'),
  ('places', 'students_per_teacher', 'Students for each teacher of a public school.', 'students'),
  ('places', 'district', 'District or charter that runs a public school.', NULL),
  ('places', 'test_rank', 'How the students of a public school did in the state''s reading and math tests of 2018-19 against schools of the same level in the '
  'state: 0 the lowest, 100 the best. NULL not known. Say the year. Never compare across states.', '0 to 100'),
  ('places', 'reading_percent', 'Students of the school who passed the state''s reading test, 2018-19.', 'percent'),
  ('places', 'math_percent', 'Students of the school who passed the state''s math test, 2018-19.', 'percent'),
  ('places', 'graduation_percent', 'Students who finished high school in four years, 2019-20.', 'percent'),
  ('drive_times', '*', 'Minutes by car between ZIP codes, for every pair up to 90 minutes apart, without traffic. For "within 40 minutes of work": filter on '
  'to_zip_code and join areas on from_zip_code.', NULL),
  ('drive_times', 'from_zip_code', 'Where the drive starts.', NULL),
  ('drive_times', 'to_zip_code', 'Where it ends. A ZIP code is not listed with itself.', NULL),
  ('drive_times', 'minutes', 'Minutes on empty roads. In a big city at rush hour count on half as much again or double; say that it is without traffic.',
  'minutes'),
  ('ranks', '*', 'Every number of every ZIP code, city, county and school district in long form, with its place in the state and the country. For the most, '
  'the least, or how unusual a place is.', NULL),
  ('ranks', 'id', 'Key of the area, as in areas.', NULL),
  ('ranks', 'kind', 'zip, city, county, metro or school_district.', NULL),
  ('ranks', 'zip_code', 'ZIP code, for kind = zip.', NULL),
  ('ranks', 'state', 'Two letters.', NULL),
  ('ranks', 'fact', 'Name of the number: a column of areas.', NULL),
  ('ranks', 'value', 'The number itself.', NULL),
  ('ranks', 'percent_in_state', '0 the lowest among areas of its kind in the state, 100 the highest. High is not always good.', '0 to 100'),
  ('ranks', 'percent_in_country', 'The same in the country.', '0 to 100'),
  ('ranges', '*', 'How each number is spread, by kind of area, for each state and the country (state = US). Look here first to know what is cheap, cold or '
  'walkable in a place.', NULL),
  ('ranges', 'kind', 'zip, neighborhood, named_neighborhood, city, county, metro or school_district.', NULL),
  ('ranges', 'state', 'Two letters, or US for the whole country.', NULL),
  ('ranges', 'fact', 'Name of the number: a column of areas.', NULL),
  ('ranges', 'areas', 'How many areas it is known for.', 'areas'),
  ('ranges', 'lowest', 'Lowest value.', NULL), ('ranges', 'p10', 'One in ten areas is below.', NULL), ('ranges', 'p25', 'One in four is below.', NULL),
  ('ranges', 'middle', 'Half are below.', NULL),
  ('ranges', 'p75', 'Three in four are below.', NULL), ('ranges', 'p90', 'Nine in ten are below.', NULL), ('ranges', 'highest', 'Highest value.', NULL),
  ('alike', '*', 'For each ZIP code with 500 people or more the ten most like it anywhere in the country, by price, rent, homes, density, walkability, food, '
  'way to work and weather. For "a place like this, but".', NULL),
  ('alike', 'zip_code', 'The ZIP code to start from.', NULL),
  ('alike', 'similar_zip_code', 'One like it: join areas on kind = zip and zip_code for what it is like.', NULL),
  ('alike', 'difference', 'How different: under 1 very alike, over 3 not much.', NULL),
  ('tags', '*', 'What each tag in areas.tags means.', NULL),
  ('tags', 'tag', 'The word.', NULL), ('tags', 'meaning', 'What it says about an area.', NULL),
  ('tags', 'rule', 'The rule over the columns of areas that gives it.', NULL), ('tags', 'zip_codes', 'How many ZIP codes have it.', 'ZIP codes'),
  ('dictionary', '*', 'What every table and column here means.', NULL), ('dictionary', 'table_name', 'The table.', NULL),
  ('dictionary', 'column_name', 'The column, or * for the table itself.', NULL), ('dictionary', 'meaning', 'What it holds.', NULL),
  ('dictionary', 'unit', 'What it is counted in.', NULL)], max_depth := 2);
INSERT INTO said SELECT 'areas', name, description, unit FROM static_fact_names WHERE (name) NOT IN (SELECT column_name FROM said WHERE table_name = 'areas');
INSERT INTO said SELECT 'areas', column_name, CASE WHEN column_name LIKE 'miles_to_%' THEN 'Miles in a straight line from where its people live to the nearest '
  || replace(column_name[10:], '_', ' ') || '. NULL when none is within 60 miles. For a city or anything larger: the middle of its neighborhoods.'
                                              ELSE replace(regexp_replace(column_name, '_within_mile$', ''), '_', ' ')
                                                || ' within a mile of where its people live. For a city or anything larger: the middle of its neighborhoods.'
                                                END, CASE WHEN column_name LIKE 'miles_to_%' THEN 'miles' ELSE 'places' END
FROM (DESCRIBE placed) WHERE (column_name LIKE 'miles_to_%' OR column_name LIKE '%_within_mile')
  AND column_name NOT IN (SELECT column_name FROM said WHERE table_name = 'areas');
SELECT CASE WHEN count(column_name) > 0 THEN error('no line in the dictionary for ' || string_agg(table_name || '.' || column_name, ', ')) END
FROM (SELECT 'areas' AS table_name, column_name FROM (DESCRIBE FROM 'db/static/data/ask/areas.parquet') UNION ALL SELECT 'nearby', column_name
  FROM (DESCRIBE FROM 'db/static/data/ask/nearby.parquet')
      UNION ALL SELECT 'places', column_name FROM (DESCRIBE FROM 'db/static/data/ask/places.parquet') UNION ALL SELECT 'ranks', column_name
        FROM (DESCRIBE FROM 'db/static/data/ask/ranks.parquet')
      UNION ALL SELECT 'neighborhoods', column_name FROM (DESCRIBE FROM 'db/static/data/ask/neighborhoods.parquet') UNION ALL SELECT 'ranges', column_name
        FROM (DESCRIBE FROM 'db/static/data/ask/ranges.parquet') UNION ALL SELECT 'alike', column_name FROM (DESCRIBE FROM 'db/static/data/ask/alike.parquet')
        UNION ALL SELECT 'drive_times', column_name FROM (DESCRIBE FROM 'db/static/data/ask/drive_times.parquet'))
        ANTI JOIN said USING (table_name, column_name);
COPY (FROM said ORDER BY table_name, column_name <> '*', column_name) TO 'db/static/data/ask/dictionary.parquet' (FORMAT parquet);
