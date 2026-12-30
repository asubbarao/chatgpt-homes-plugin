-- The static layer as the plugin reads it. Everything is one dataset, static_us, made by db/static/4_build.sql; the other
-- views are the parts of it that a question asks for. Run from the repo folder,
-- after db/addresses.sql. Needs no extension and no network.
-- What each file's header says is not kept while the tables of db/3_homes.sql and db/4_map.sql are made, which read all 52 files: together that is
-- 95 MB for as long as the server runs, and DuckDB's memory limit counts 25 MB of it. The last line of db/load.sql turns it on.
SET GLOBAL parquet_metadata_cache = false;
CREATE OR REPLACE VIEW static_us AS SELECT * REPLACE (latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude)
  FROM read_parquet('db/static/data/us/*/*.parquet', hive_partitioning = true, hive_types = {'state': 'VARCHAR'});

-- Things to be near. Schools also have level, low_grade, high_grade, students, students_per_teacher and run_by (the district
-- or charter that runs it), and how its students did: test_rank (0 to 100 among schools of its state and level), the percent
-- proficient in reading and math (2018-19) and the percent who graduated in four years (2019-20).
CREATE OR REPLACE VIEW static_points AS SELECT state, x, y, kind, name, detail, latitude, longitude, outline, zip_code, source, level, low_grade, high_grade,
  students, students_per_teacher, run_by, test_rank, reading_percent, math_percent, graduation_percent FROM static_us WHERE x IS NOT NULL;
CREATE OR REPLACE VIEW static_schools AS SELECT name, detail, level, low_grade, high_grade, students, students_per_teacher, run_by, test_rank, reading_percent,
  math_percent, graduation_percent, NOT starts_with(detail, 'private') AS public, contains(detail, 'charter') AS charter, state, zip_code, latitude, longitude,
  x, y FROM static_us WHERE kind = 'school';
CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, state, latitude, longitude, zip_facts.*, homes, people, living, crime, risk, climate, market,
  school_rank, getting_around, school_district, miles_to, within_mile FROM static_us WHERE kind = 'zip';
-- What an area is like, every fact in a column of its own: neighborhood, zip, city, town, county, metro, school_district, state,
-- country. miles_to and within_mile are from where the people of a neighborhood or ZIP code live, and for larger areas the middle of its neighborhoods; the
-- risks are percentiles of all
-- neighborhoods (90: a home there loses more to it in a typical year than in 90 of 100); in_flood_zone and the shares go from 0 to 1.
CREATE OR REPLACE VIEW static_areas AS
SELECT kind, name, CASE WHEN kind = 'zip' THEN coalesce(zip_facts.post_city, zip_facts.place) WHEN kind IN ('city', 'town') THEN name ELSE in_city END AS city,
  zip_code, coalesce(zip_facts.county, CASE WHEN kind = 'county' THEN name ELSE in_county END) AS county, CASE WHEN kind = 'metro' THEN name ELSE in_metro
  END AS metro, state, geo_id, latitude, longitude, school_district, people,
       homes.total AS homes, homes.owned::DOUBLE / nullif(homes.owned + homes.rented, 0) AS owned_share, homes.for_rent AS homes_for_rent,
       homes.for_sale AS homes_for_sale,
       living.*, living.property_tax / nullif(living.home_value, 0) AS tax_rate, 12.0 * living.rent / nullif(living.home_value, 0) AS rent_to_price,
       crime.violent AS violent_crime, crime.property AS property_crime, crime.reported_by AS crime_reported_by, getting_around.*,
       risk.in_flood_zone AS in_flood_zone, risk.flood AS flood_risk, risk.coastal_flood AS coastal_flood_risk, risk.wildfire AS wildfire_risk,
       risk.hurricane AS hurricane_risk, risk.tornado AS tornado_risk, risk.earthquake AS earthquake_risk, risk.heat AS heat_risk,
       risk.winter_storm AS winter_storm_risk, risk.hail AS hail_risk,
       -- miles_to.park, within_mile.restaurant
       risk.disasters AS disasters, risk.fine_particles AS fine_particles, risk.radon_zone AS radon_zone, climate.*, market.*, school_rank, students,
       students_per_teacher, miles_to, within_mile,
       miles_to.highway AS miles_to_highway, miles_to.main_road AS miles_to_main_road, miles_to.railway AS miles_to_railway,
       miles_to.airport AS miles_to_airport, miles_to.train_station AS miles_to_train_station, miles_to.hospital AS miles_to_hospital,
       miles_to.superfund_site AS miles_to_superfund_site, miles_to.ocean AS miles_to_ocean, miles_to.beach AS miles_to_beach, miles_to.lake AS miles_to_lake,
       miles_to.ski_resort AS miles_to_ski_resort,
       within_mile.restaurant AS restaurants_within_mile, within_mile.coffee_shop AS coffee_shops_within_mile, within_mile.bar AS bars_within_mile,
       within_mile.park AS parks_within_mile, within_mile.grocery AS groceries_within_mile, within_mile.ev_charger AS ev_chargers_within_mile,
       within_mile.historic_place AS historic_places_within_mile, within_mile.fatal_crash AS fatal_crashes_within_mile
FROM static_us WHERE geo_id IS NOT NULL;
-- The list is opened in the SELECT: opened in a join, with its positions beside it, the scan lost its filter and naming a place took 5.3 s, not 0.7 s.
CREATE OR REPLACE VIEW static_city_zips AS SELECT state, city_key AS city, rank, unnest(zip_codes) AS zip_code, unnest(range(1, len(zip_codes) + 1)) AS turn
  FROM static_us WHERE kind = 'city_name';
-- Neighborhoods by the names people use: Capitol Hill in Seattle. zip_codes: the ZIP codes it stands in, the one with most
-- of it first. outline: false where only its middle is known, and it is taken as a circle of half a mile (a mile for a big
-- part of a city): say so. parts: what it lies in, such as New York and Queens. city is the county where there is no city.
CREATE OR REPLACE VIEW static_named_neighborhoods AS SELECT name, city_key AS name_key, also_called, in_city AS city, parts, in_county AS county,
  in_metro AS metro, state, zip_code, zip_codes, outline, latitude, longitude, shape, tracts, 'overture:' || detail AS id FROM static_us
  WHERE kind = 'named_neighborhood';
-- The neighborhoods of a name in a state, and in a city if that is known: neighborhoods_called('Capitol Hill', 'WA', NULL).
-- More than one row: several cities have one of that name, so ask which.
CREATE OR REPLACE MACRO neighborhoods_called(p_name, p_state, p_city) AS TABLE
SELECT * FROM static_named_neighborhoods
WHERE state = upper(p_state) AND list_contains(list_prepend(name_key, also_called), city_key(p_name))
  AND CASE WHEN p_city IS NULL THEN true ELSE list_contains([city_key(p) FOR p IN list_prepend(city, parts)], city_key(p_city)) END;
-- These have a shape column (GEOMETRY). Turning it into a map needs the spatial extension: ST_AsGeoJSON(shape).
CREATE OR REPLACE VIEW static_zip_shapes AS SELECT zip_code, state, shape FROM static_us WHERE kind = 'zip' AND shape IS NOT NULL;
CREATE OR REPLACE VIEW static_places AS SELECT geo_id[10:] AS place_id, name AS city, city_key, state, latitude, longitude, homes, shape FROM static_us
  WHERE kind = 'city';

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
      WHERE list_contains(p_kinds, kind) AND latitude BETWEEN p_lat - p_miles / 68.7 AND p_lat + p_miles / 68.7
        AND longitude BETWEEN p_lon - p_miles / (68.7 * cos(radians(p_lat))) AND p_lon + p_miles / (68.7 * cos(radians(p_lat))))
WHERE miles <= p_miles GROUP BY kind ORDER BY miles;

-- How many places of a kind lie around one spot: FROM places_within(40.7808, -73.9730, 'restaurant', 0.5).
CREATE OR REPLACE MACRO places_within(p_lat, p_lon, p_kind, p_miles) AS TABLE
SELECT name, detail, round(static_miles(p_lat, p_lon, latitude, longitude), 2) AS miles, latitude, longitude FROM static_points
WHERE kind = p_kind AND NOT outline AND latitude BETWEEN p_lat - p_miles / 68.7 AND p_lat + p_miles / 68.7
  AND longitude BETWEEN p_lon - p_miles / (68.7 * cos(radians(p_lat))) AND p_lon + p_miles / (68.7 * cos(radians(p_lat)))
  AND static_miles(p_lat, p_lon, latitude, longitude) <= p_miles ORDER BY miles;

-- Is a spot in a flood zone? The zone's letters (A and AE: a chance of one in a hundred a year; V and VE: with waves), or no
-- row. True to about 100 metres and only where there are buildings; FEMA's own map decides for a home near the line.
CREATE OR REPLACE MACRO flood_zone_at(p_lat, p_lon) AS TABLE
SELECT detail AS zone FROM static_points WHERE kind = 'flood_zone' AND latitude BETWEEN p_lat - 0.00051 AND p_lat + 0.00051
  AND longitude BETWEEN p_lon - 0.00051 AND p_lon + 0.00051
ORDER BY static_miles(p_lat, p_lon, latitude, longitude), detail LIMIT 1;

-- WHAT CAN BE SEARCHED. Every number in static_areas that somebody may ask a home's surroundings to be above or below, and what
-- it means. A new column needs one more line here and nothing in the plugin, which reads this list when it starts. Household
-- income and college share stay out, so that homes are not chosen by who lives around them.
CREATE OR REPLACE VIEW static_fact_names AS FROM (SELECT unnest([
  ('people', 'People who live there.', 'people', NULL),
  ('homes', 'Homes of every kind, by the Census Bureau''s count.', 'homes', NULL),
  ('owned_share', 'Share of the homes with somebody in them that are lived in by their owner, 0 to 1.', '0 to 1', NULL),
  ('homes_for_rent', 'Empty homes that were on offer to rent when the Census Bureau asked (2020 to 2024): the size of the market, not today''s count.', 'homes',
  'high'),
  ('homes_for_sale', 'Empty homes that were on offer to buy when the Census Bureau asked (2020 to 2024): the size of the market, not today''s count.', 'homes',
  'high'),
  ('home_value', 'What the middle home is worth, in dollars, by its owner''s estimate. Counted up to 2,000,001, which means above 2 million.', 'dollars',
  'low'),
  ('rent', 'The middle rent with utilities, in dollars a month. Counted up to 3,501, which means above 3,500.', 'dollars a month', 'low'),
  ('property_tax', 'The middle property tax bill of owners, in dollars a year. Counted up to 10,001, which means above 10,000.', 'dollars a year', 'low'),
  ('tax_rate', 'Property tax a year as a share of what the home is worth: 0.01 is one percent.', 'share, 0 to 1', 'low'),
  ('rent_to_price', 'A year of the middle rent as a share of the middle home''s worth: 0.05 is five percent. For somebody who buys to let.', 'share, 0 to 1',
  'high'),
  ('commute_minutes', 'Average minutes to work, one way.', 'minutes', 'low'),
  ('transit_share', 'Share of workers who go by public transport, 0 to 1.', '0 to 1', 'high'),
  ('walk_share', 'Share of workers who walk to work, 0 to 1.', '0 to 1', 'high'),
  ('home_office_share', 'Share of workers who work from home, 0 to 1.', '0 to 1', NULL),
  ('year_built', 'The year the middle home was built.', 'year', NULL),
  ('detached_share', 'Share of homes that are houses standing alone, 0 to 1.', '0 to 1', NULL),
  ('townhouse_share', 'Share of homes that are townhouses or row houses, 0 to 1.', '0 to 1', NULL),
  ('apartment_share', 'Share of homes in buildings of five or more, 0 to 1.', '0 to 1', NULL),
  ('violent_crime', 'Violent crimes reported to the police in a year for each 1,000 people. One figure for a whole police force, the same for every ZIP code '
  'of a city: it compares towns, never parts of a city.', 'a year per 1,000 people', 'low'),
  ('property_crime', 'Thefts, burglaries and stolen cars reported to the police in a year for each 1,000 people. One figure for a whole police force, the same '
  'for every ZIP code of a city: it compares towns, never parts of a city.', 'a year per 1,000 people', 'low'),
  ('walkability', 'How easy it is to walk to things, 1 to 20, by the EPA''s index; above 15 is very walkable, below 6 one needs a car.', '1 to 20', 'high'),
  ('jobs_by_car', 'Jobs within 45 minutes by car.', 'jobs', 'high'),
  ('jobs_by_transit', 'Jobs within 45 minutes by public transport.', 'jobs', 'high'),
  ('in_flood_zone', 'Share of the buildings that stand in a FEMA flood zone (a chance of one in a hundred a year), 0 to 1.', '0 to 1', 'low'),
  ('flood_risk', 'Expected loss from river and rain floods, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('coastal_flood_risk', 'Expected loss from floods from the sea, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of '
  '100.', 'percentile, 0 to 100', 'low'),
  ('wildfire_risk', 'Expected loss from wildfire, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('hurricane_risk', 'Expected loss from hurricanes, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('tornado_risk', 'Expected loss from tornadoes, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('earthquake_risk', 'Expected loss from earthquakes, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('heat_risk', 'Expected loss from heat waves, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('winter_storm_risk', 'Expected loss from winter storms, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('hail_risk', 'Expected loss from hail, as a percentile of the country''s neighborhoods, 0 to 100 (FEMA): 90 is worse than 90 of 100.',
  'percentile, 0 to 100', 'low'),
  ('winter_low', 'A usual night in December to February, in degrees Fahrenheit.', 'degrees F', NULL),
  ('summer_high', 'A usual afternoon in June to August, in degrees Fahrenheit.', 'degrees F', NULL),
  ('rain_inches', 'Rain and melted snow in a usual year, in inches.', 'inches a year', NULL),
  ('snow_inches', 'Snow in a usual year, in inches.', 'inches a year', NULL),
  ('rent_1_bedroom', 'The middle rent of homes with one bedroom, utilities included, in dollars a month.', 'dollars a month', 'low'),
  ('rent_2_bedrooms', 'The middle rent of homes with two bedrooms, utilities included, in dollars a month.', 'dollars a month', 'low'),
  ('rent_3_bedrooms', 'The middle rent of homes with three bedrooms, utilities included, in dollars a month.', 'dollars a month', 'low'),
  ('home_insurance', 'What the middle owner who has home insurance pays for it, in dollars a year. Counted up to 4,000, which means 4,000 or more.',
  'dollars a year', 'low'),
  ('electricity_bill', 'The middle electricity bill, in dollars a month. Counted up to 250, which means 250 or more.', 'dollars a month', 'low'),
  ('three_bedroom_share', 'Share of homes with three bedrooms or more, 0 to 1.', '0 to 1', 'high'),
  ('wired_internet_share', 'Share of households with cable, fiber or DSL internet, 0 to 1.', '0 to 1', 'high'),
  ('price_change_1_year', 'How much home prices rose in the last year, by the same homes sold again: 0.05 is five percent, below 0 they fell (Federal Housing '
  'Finance Agency).', 'share', NULL),
  ('price_change_5_years', 'How much home prices rose in the last five years, by the same homes sold again: 0.5 is fifty percent.', 'share', NULL),
  ('price_change_10_years', 'How much home prices rose in the last ten years, by the same homes sold again: 1 means they doubled.', 'share', NULL),
  ('new_homes_per_1000', 'Homes allowed to be built in 2025 for each 1,000 there are. One figure for a whole county.', 'homes per 1,000', NULL),
  ('power_price', 'What a kilowatt hour of electricity costs a home, in cents.', 'cents a kWh', 'low'),
  ('insurance_not_renewed',
  'Share of home insurance policies that the insurer did not renew, a year, 2020 to 2022: 0.01 is one in a hundred. Not known for Texas. High where insurers '
  'are leaving.', 'share, 0 to 1', 'low'),
  ('fair_rent_studio', 'What the government takes as the fair rent of a modest studio, utilities included, in dollars a month (HUD, fiscal 2026). It is the '
  'limit for many housing vouchers.', 'dollars a month', 'low'),
  ('fair_rent_1_bedroom', 'The same for a home with one bedroom.', 'dollars a month', 'low'),
  ('fair_rent_2_bedrooms', 'The same for a home with two bedrooms.', 'dollars a month', 'low'),
  ('fair_rent_3_bedrooms', 'The same for a home with three bedrooms.', 'dollars a month', 'low'),
  ('fair_rent_4_bedrooms', 'The same for a home with four bedrooms.', 'dollars a month', 'low'),
  ('loan_limit', 'The largest ordinary mortgage for a home for one family in the county in 2027, in dollars (Federal Housing Finance Agency). Above it one '
  'needs a jumbo loan. Averaged for anything larger than a county.', 'dollars', NULL),
  ('rural_loan_share', 'Share of the people who live where the Department of Agriculture lends for a home without a down payment, 0 to 1: 1 means the whole '
  'area qualifies. Income limits apply as well, and only its own map settles a single address.', '0 to 1', 'high'),
  ('income_tax_per_person',
  'Income tax the state collects in a year for each person living in the state, in dollars. 0: the state has no income tax on wages (Washington''s is on large '
  'capital gains). It is not a tax rate.', 'dollars a year', 'low'),
  ('sales_tax_per_person', 'General sales tax the state itself collects in a year for each person living in the state, in dollars, without what cities and '
  'counties add. 0: no state sales tax.', 'dollars a year', 'low'),
  ('school_rank', 'How the public schools around did in the state''s reading and math tests of 2018-19, against schools of the same level in the state: 0 the '
  'lowest, 100 the best. The average of the five nearest to where people live; it does not say which school an address is assigned to. Compare within a state '
  'only.', '0 to 100', 'high'),
  ('fine_particles', 'Fine particles in the air (PM2.5), the average of 2022, in micrograms a cubic metre. The EPA''s limit is 9.', 'micrograms a cubic metre',
  'low'),
  ('radon_zone', 'The EPA''s radon zone of the county: 1 the highest risk of radon in homes, 3 the lowest.', '1 to 3', 'high'),
  ('disasters', 'Storms, floods, fires and other disasters the President declared for the county since December 2016, the pandemic apart.',
  'disasters in ten years', 'low'),
  ('days_above_90', 'Days above 90 F in a usual year.', 'days a year', 'low'),
  ('nights_below_32', 'Nights below freezing in a usual year.', 'nights a year', 'low'),
  ('snowy_days', 'Days with an inch of snow or more in a usual year.', 'days a year', NULL),
  ('heating_degree_days', 'How much heating a home needs in a usual year: about 0 in Miami, 6,000 in Chicago.', 'degree days', 'low'),
  ('cooling_degree_days', 'How much cooling a home needs in a usual year: about 4,500 in Miami, 200 in Seattle.', 'degree days', 'low'),
  ('summer_dew_point', 'How sticky the summer air is: a dew point in degrees Fahrenheit, June to August. Under 55 is dry, over 65 is muggy.', 'degrees F',
  'low'),
  ('clear_sky_percent', 'Of the hours by day in a usual year, how many percent have a clear or nearly clear sky.', 'percent', 'high'),
  ('ev_chargers_within_mile', 'Public charging spots for electric cars within a mile of where its people live.', 'places', 'high'),
  ('historic_places_within_mile', 'Buildings and sites on the National Register of Historic Places within a mile of where its people live.', 'places', 'high'),
  ('fatal_crashes_within_mile', 'Road crashes that killed somebody within a mile of where its people live, 2022 to 2024.', 'crashes in three years', 'low'),
  ('miles_to_highway', 'Miles in a straight line from where its people live to the nearest highway. A minimum keeps away from it. Not known when none is '
  'within about 60 miles.', 'miles', NULL),
  ('miles_to_main_road', 'Miles in a straight line from where its people live to the nearest main road. A minimum keeps away from it. Not known when none is '
  'within about 60 miles.', 'miles', NULL),
  ('miles_to_railway', 'Miles in a straight line from where its people live to the nearest railway line. A minimum keeps away from it. Not known when none is '
  'within about 60 miles.', 'miles', NULL),
  ('miles_to_airport', 'Miles in a straight line from where its people live to the nearest airport with airline flights. A minimum keeps away from it. Not '
  'known when none is within about 60 miles.', 'miles', NULL),
  ('miles_to_train_station',
  'Miles in a straight line from where its people live to the nearest train or subway station. A minimum keeps away from it. Not known when none is within '
  'about 60 miles.', 'miles', 'low'),
  ('miles_to_hospital', 'Miles in a straight line from where its people live to the nearest hospital. A minimum keeps away from it. Not known when none is '
  'within about 60 miles.', 'miles', 'low'),
  ('miles_to_superfund_site',
  'Miles in a straight line from where its people live to the nearest Superfund site (a polluted place on the EPA''s list). A minimum keeps away from it. Not '
  'known when none is within about 60 miles.', 'miles', 'high'),
  ('miles_to_ocean', 'Miles in a straight line from where its people live to the nearest sea. A minimum keeps away from it. Not known when none is within '
  'about 60 miles.', 'miles', 'low'),
  ('miles_to_beach', 'Miles in a straight line from where its people live to the nearest beach on the sea. A minimum keeps away from it. Not known when none '
  'is within '
  'about 60 miles.', 'miles', 'low'),
  ('miles_to_lake', 'Miles in a straight line from where its people live to the nearest lake. A minimum keeps away from it. Not known when none is within '
  'about 60 miles.', 'miles', 'low'),
  ('miles_to_ski_resort', 'Miles in a straight line from where its people live to the nearest ski resort. A minimum keeps away from it. Not known when none is '
  'within about 60 miles.', 'miles', 'low'),
  ('restaurants_within_mile', 'Restaurants within a mile of where its people live.', 'places', 'high'),
  ('coffee_shops_within_mile', 'Coffee shops within a mile of where its people live.', 'places', 'high'),
  ('bars_within_mile', 'Bars within a mile of where its people live.', 'places', 'high'),
  ('parks_within_mile', 'Parks within a mile of where its people live.', 'places', 'high'),
  ('groceries_within_mile', 'Groceries within a mile of where its people live.', 'places', 'high')],
  max_depth := 2)) t(name, description, unit, usually_wanted);
-- One row for each ZIP code and fact, without the unknown ones.
CREATE OR REPLACE VIEW static_fact_values AS
FROM (UNPIVOT (SELECT zip_code, (COLUMNS(* EXCLUDE (zip_code)))::DOUBLE
  FROM (SELECT zip_code, people, homes, owned_share, homes_for_rent, homes_for_sale, home_value, rent, property_tax, tax_rate, rent_to_price, commute_minutes,
  transit_share, walk_share, home_office_share, year_built, detached_share, townhouse_share, apartment_share, violent_crime, property_crime, walkability,
  jobs_by_car, jobs_by_transit, in_flood_zone, flood_risk, coastal_flood_risk, wildfire_risk, hurricane_risk, tornado_risk, earthquake_risk, heat_risk,
  winter_storm_risk, hail_risk, winter_low, summer_high, rain_inches, snow_inches, rent_1_bedroom, rent_2_bedrooms, rent_3_bedrooms, home_insurance,
  electricity_bill, three_bedroom_share, wired_internet_share, price_change_1_year, price_change_5_years, price_change_10_years, new_homes_per_1000,
  power_price, insurance_not_renewed, income_tax_per_person, sales_tax_per_person, fair_rent_studio, fair_rent_1_bedroom, fair_rent_2_bedrooms,
  fair_rent_3_bedrooms, fair_rent_4_bedrooms, loan_limit, rural_loan_share, school_rank, fine_particles, radon_zone, disasters, days_above_90, nights_below_32,
  snowy_days, heating_degree_days, cooling_degree_days, summer_dew_point, clear_sky_percent, ev_chargers_within_mile, historic_places_within_mile,
  fatal_crashes_within_mile, miles_to_highway, miles_to_main_road, miles_to_railway, miles_to_airport, miles_to_train_station, miles_to_hospital,
  miles_to_superfund_site, miles_to_ocean, miles_to_beach, miles_to_lake, miles_to_ski_resort, restaurants_within_mile, coffee_shops_within_mile,
  bars_within_mile, parks_within_mile, groceries_within_mile FROM static_areas WHERE kind = 'zip'))
      ON COLUMNS(* EXCLUDE (zip_code)) INTO NAME fact VALUE value);
CREATE OR REPLACE VIEW static_facts AS
SELECT name, description, unit, lowest, highest, usually_wanted, zip_codes
FROM static_fact_names JOIN (SELECT fact, min(value) AS lowest, max(value) AS highest, count(zip_code) AS zip_codes FROM static_fact_values GROUP BY fact)
  ON fact = name;
