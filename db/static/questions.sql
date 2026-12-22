-- Can the static dataset answer what people ask about places, with no home and no listing site involved? Each question is
-- asked in SQL, and passes when the answer holds what is known to be true. Run: duckdb < db/static/questions.sql
.read db/addresses.sql
.read db/static/read.sql
.read db/static/at.sql
CREATE OR REPLACE TEMP TABLE answers (n INTEGER, topic VARCHAR, question VARCHAR, answer VARCHAR, passes BOOLEAN);
CREATE OR REPLACE TEMP TABLE zips AS SELECT name AS zip, * EXCLUDE (name) FROM static_areas WHERE kind = 'zip';
CREATE OR REPLACE TEMP TABLE hoods AS SELECT * FROM static_areas WHERE kind = 'neighborhood';
CREATE OR REPLACE TEMP MACRO first(names, how_many) AS array_to_string(names[1:how_many], ', ');
-- Points of one kind around the ZIP codes of one state: whole miles apart from where the people live.
CREATE OR REPLACE TEMP MACRO near_zips(p_state, p_miles) AS TABLE
SELECT z.zip, z.city, p.*, static_miles(z.latitude, z.longitude, p.latitude, p.longitude) AS miles
FROM (SELECT zip, city, latitude, longitude, floor(longitude / 0.15)::INTEGER + dx AS x, floor(latitude / 0.075)::INTEGER + dy AS y FROM zips, (VALUES (-1), (0), (1)) i(dx), (VALUES (-1), (0), (1)) j(dy) WHERE state = p_state) z
JOIN static_points p USING (x, y) WHERE miles <= p_miles;
-- THE QUESTIONS
INSERT INTO answers SELECT 1, 'schools', 'Which ZIP codes around Austin are within a mile of a public high school with 1,000 or more students?', a::VARCHAR, coalesce(n BETWEEN 5 AND 60, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY s DESC, zip), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY s DESC, zip) AS l FROM (SELECT zip, any_value(city) AS city, max(students) AS s FROM near_zips('TX', 1) WHERE kind = 'school' AND level = 'high' AND students >= 1000 AND latitude BETWEEN 30.0 AND 30.7 AND longitude BETWEEN -98.1 AND -97.4 GROUP BY zip)) ON true;
INSERT INTO answers SELECT 2, 'schools', 'Which school district is this address in? (Austin City Hall)', a::VARCHAR, coalesce(a LIKE 'Austin%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT name AS a, 1 AS n FROM area_at(30.2649, -97.7474) WHERE kind = 'school_district') ON true;
INSERT INTO answers SELECT 3, 'schools', 'Which school district covers ZIP code 94301?', a::VARCHAR, coalesce(a LIKE 'Palo Alto%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT school_district AS a FROM zips WHERE zip = '94301') ON true;
INSERT INTO answers SELECT 4, 'schools', 'What is the biggest public high school in New York City?', a::VARCHAR, coalesce(a LIKE 'Brooklyn Tech%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ' (' || students || ')' ORDER BY students DESC), 3) AS a FROM static_schools WHERE state = 'NY' AND level = 'high' AND run_by ILIKE '%new york city%' OR (state = 'NY' AND level = 'high' AND zip_code LIKE '112%' AND students > 3000)) ON true;
INSERT INTO answers SELECT 5, 'schools', 'Which elementary schools within a mile of Coolidge Corner, Brookline have at most 13 students for each teacher?', a::VARCHAR, coalesce(n > 0, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ' (' || students_per_teacher || ')' ORDER BY students_per_teacher), 5) AS a, count(*) AS n FROM static_schools WHERE static_miles(42.3420, -71.1212, latitude, longitude) <= 1 AND level = 'elementary' AND students_per_teacher <= 13) ON true;
INSERT INTO answers SELECT 6, 'schools', 'Is there a Montessori school within 3 miles of downtown Denver?', a::VARCHAR, coalesce(n > 0, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles), 4) AS a, count(*) AS n FROM places_within(39.7392, -104.9903, 'school', 3) WHERE name ILIKE '%montessori%') ON true;
INSERT INTO answers SELECT 7, 'schools', 'Which charter schools are within 2 miles of ZIP code 85004?', a::VARCHAR, coalesce(n > 0, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles), 4) AS a, count(*) AS n FROM near_zips('AZ', 2) WHERE zip = '85004' AND kind = 'school' AND detail LIKE '%charter%') ON true;
INSERT INTO answers SELECT 8, 'schools', 'Which school districts have the most students?', a::VARCHAR, coalesce(a LIKE 'New York City%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ' (' || students || ')' ORDER BY students DESC), 4) AS a FROM static_areas WHERE kind = 'school_district' AND students IS NOT NULL) ON true;
INSERT INTO answers SELECT 9, 'schools', 'Where can I live within a mile of a university and pay a median rent under 1,000 dollars?', a::VARCHAR, coalesce(n > 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY rent), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY rent) AS l FROM zips WHERE miles_to.college <= 1 AND rent < 1000 AND people > 10000) ON true;
INSERT INTO answers SELECT 10, 'schools', 'Which big districts (20,000 students or more) have the fewest students for each teacher?', a::VARCHAR, coalesce(n > 100, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state || ' (' || students_per_teacher || ')' ORDER BY students_per_teacher), 4) AS a, count(*) AS n FROM static_areas WHERE kind = 'school_district' AND students >= 20000 AND students_per_teacher IS NOT NULL) ON true;
INSERT INTO answers SELECT 11, 'getting around', 'Which Chicago neighborhoods are a 15 minute walk (0.75 miles) from both a train and a supermarket?', a::VARCHAR, coalesce(n BETWEEN 200 AND 1300, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles_to.train_station + miles_to.grocery), 3) AS a, count(*) AS n, list(name ORDER BY miles_to.train_station + miles_to.grocery) AS l FROM hoods WHERE state = 'IL' AND city = 'Chicago' AND miles_to.train_station <= 0.75 AND miles_to.grocery <= 0.75) ON true;
INSERT INTO answers SELECT 12, 'getting around', 'Where do people earn over 100,000 dollars and get to work in under 20 minutes?', a::VARCHAR, coalesce(n > 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY household_income DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY household_income DESC) AS l FROM zips WHERE household_income > 100000 AND commute_minutes < 20 AND people > 5000) ON true;
INSERT INTO answers SELECT 13, 'getting around', 'Which ZIP code has the most jobs within 45 minutes by transit?', a::VARCHAR, coalesce(l[1] LIKE '1%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY jobs_by_transit DESC), 3) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY jobs_by_transit DESC) AS l FROM zips WHERE jobs_by_transit IS NOT NULL) ON true;
INSERT INTO answers SELECT 14, 'getting around', 'What is the nearest airport with airline flights to ZIP code 83713?', a::VARCHAR, coalesce(a LIKE 'Boise%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT arg_min(name, miles) AS a, min(miles) AS n FROM (SELECT p.name, static_miles(z.latitude, z.longitude, p.latitude, p.longitude) AS miles FROM zips z, static_points p WHERE zip = '83713' AND p.kind = 'airport')) ON true;
INSERT INTO answers SELECT 15, 'getting around', 'What is the closest subway stop to the American Museum of Natural History?', a::VARCHAR, coalesce(a LIKE '81 St%', false) FROM (SELECT 1) LEFT JOIN (
  SELECT name AS a FROM places_within(40.7813, -73.9740, 'train_station', 1) LIMIT 1) ON true;
INSERT INTO answers SELECT 16, 'getting around', 'In which cities of 100,000 or more do most people get to work by transit?', a::VARCHAR, coalesce(list_contains(l, 'New York, NY'), false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state ORDER BY transit_share DESC), 5) AS a, count(*) AS n, list(name || ', ' || state ORDER BY transit_share DESC) AS l FROM static_areas WHERE kind = 'city' AND people >= 100000 AND transit_share > 0.3) ON true;
INSERT INTO answers SELECT 17, 'getting around', 'Where do the most people work from home?', a::VARCHAR, coalesce(n > 5, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY home_office_share DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY home_office_share DESC) AS l FROM zips WHERE people > 20000 AND home_office_share > 0.35) ON true;
INSERT INTO answers SELECT 18, 'risk and quiet', 'Which neighborhoods of Travis County, Texas have no highway or railway within half a mile?', a::VARCHAR, coalesce(n BETWEEN 20 AND 280, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles_to.highway DESC), 3) AS a, count(*) AS n, list(name ORDER BY miles_to.highway DESC) AS l FROM hoods WHERE state = 'TX' AND name LIKE '%Travis County' AND miles_to.highway > 0.5 AND miles_to.railway > 0.5) ON true;
INSERT INTO answers SELECT 19, 'risk and quiet', 'Is this spot in a flood zone? (Ocean Drive, Miami Beach)', a::VARCHAR, coalesce(a IS NOT NULL, false) FROM (SELECT 1) LEFT JOIN (
  SELECT zone AS a FROM flood_zone_at(25.7805, -80.1310)) ON true;
INSERT INTO answers SELECT 20, 'risk and quiet', 'And this one? (the State Capitol in Denver)', a::VARCHAR, coalesce(a = 'not in one', false) FROM (SELECT 1) LEFT JOIN (
  SELECT coalesce(max(zone), 'not in one') AS a FROM flood_zone_at(39.7393, -104.9848)) ON true;
INSERT INTO answers SELECT 21, 'risk and quiet', 'Which Houston ZIP codes have under 2 percent of their buildings in a flood zone?', a::VARCHAR, coalesce(n BETWEEN 5 AND 90, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY in_flood_zone), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY in_flood_zone) AS l FROM zips WHERE state = 'TX' AND city = 'Houston' AND in_flood_zone < 0.02 AND people > 10000) ON true;
INSERT INTO answers SELECT 22, 'risk and quiet', 'Does Paradise, California have a high risk of wildfire?', a::VARCHAR, coalesce(n >= 90, false) FROM (SELECT 1) LEFT JOIN (
  SELECT 'more than ' || wildfire_risk || ' of 100 neighborhoods' AS a, wildfire_risk AS n FROM zips WHERE zip = '95969') ON true;
INSERT INTO answers SELECT 23, 'risk and quiet', 'Which large cities have low earthquake, hurricane, tornado and wildfire risk?', a::VARCHAR, coalesce(n BETWEEN 1 AND 60, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state ORDER BY coalesce(earthquake_risk, 0) + coalesce(hurricane_risk, 0) + tornado_risk + wildfire_risk), 5) AS a, count(*) AS n, list(name || ', ' || state ORDER BY coalesce(earthquake_risk, 0) + coalesce(hurricane_risk, 0) + tornado_risk + wildfire_risk) AS l FROM static_areas WHERE kind = 'city' AND people > 150000 AND coalesce(earthquake_risk, 0) < 50 AND coalesce(hurricane_risk, 0) < 50 AND tornado_risk < 50 AND wildfire_risk < 50) ON true;
INSERT INTO answers SELECT 24, 'risk and quiet', 'How far is the nearest Superfund site from the Gowanus Canal in Brooklyn?', a::VARCHAR, coalesce(n < 0.6, false) FROM (SELECT 1) LEFT JOIN (
  SELECT arg_min(name, m) || ', ' || round(min(m), 2) || ' miles' AS a, min(m) AS n FROM (SELECT name, static_miles(40.6740, -73.9900, latitude, longitude) AS m FROM static_points WHERE kind = 'superfund_site')) ON true;
INSERT INTO answers SELECT 25, 'risk and quiet', 'Is San Francisco riskier for earthquakes than Chicago?', a::VARCHAR, coalesce(n > 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT max(earthquake_risk) FILTER (name = 'San Francisco') || ' against ' || max(earthquake_risk) FILTER (name = 'Chicago') AS a, max(earthquake_risk) FILTER (name = 'San Francisco') - max(earthquake_risk) FILTER (name = 'Chicago') AS n FROM static_areas WHERE kind = 'city' AND ((name = 'San Francisco' AND state = 'CA') OR (name = 'Chicago' AND state = 'IL'))) ON true;
INSERT INTO answers SELECT 26, 'money', 'Which ZIP codes within 15 miles of downtown Philadelphia have a median household income above 150,000 dollars?', a::VARCHAR, coalesce(n BETWEEN 5 AND 60, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY household_income DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY household_income DESC) AS l FROM zips WHERE household_income > 150000 AND people > 1000 AND static_miles(39.9526, -75.1652, latitude, longitude) <= 15) ON true;
INSERT INTO answers SELECT 27, 'money', 'In which cities of 100,000 or more is the typical home worth least?', a::VARCHAR, coalesce(n BETWEEN 3 AND 40, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state || ' (' || home_value || ')' ORDER BY home_value), 5) AS a, count(*) AS n, list(name || ', ' || state || ' (' || home_value || ')' ORDER BY home_value) AS l FROM static_areas WHERE kind = 'city' AND people >= 100000 AND home_value < 150000) ON true;
INSERT INTO answers SELECT 28, 'money', 'Where is rent under 1,300 dollars in a place where one can walk to most things?', a::VARCHAR, coalesce(n > 10, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY walkability DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY walkability DESC) AS l FROM zips WHERE rent < 1300 AND walkability >= 15 AND people > 10000 AND within_mile.restaurant >= 50) ON true;
INSERT INTO answers SELECT 29, 'money', 'Which states have the highest and the lowest property tax for the worth of the home?', a::VARCHAR, coalesce(a LIKE '%HI lowest' AND (a LIKE 'NJ%' OR a LIKE 'IL%'), false) FROM (SELECT 1) LEFT JOIN (
  SELECT arg_max(state, tax_rate) || ' highest, ' || arg_min(state, tax_rate) || ' lowest' AS a FROM static_areas WHERE kind = 'state') ON true;
INSERT INTO answers SELECT 30, 'money', 'Is the typical home in Beverly Hills 90210 worth over 2 million dollars?', a::VARCHAR, coalesce(n >= 2000000, false) FROM (SELECT 1) LEFT JOIN (
  SELECT home_value AS a, home_value AS n FROM zips WHERE zip = '90210') ON true;
INSERT INTO answers SELECT 31, 'money', 'Where does a year of rent come closest to the price of a home (for a buyer who lets)?', a::VARCHAR, coalesce(n > 5, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state ORDER BY rent_to_price DESC), 5) AS a, count(*) AS n, list(name || ', ' || state ORDER BY rent_to_price DESC) AS l FROM static_areas WHERE kind = 'city' AND people >= 50000 AND rent_to_price > 0.08) ON true;
INSERT INTO answers SELECT 32, 'safety', 'Which cities of 100,000 or more report the least violent crime?', a::VARCHAR, coalesce(n > 200, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state || ' (' || violent_crime || ')' ORDER BY violent_crime), 5) AS a, count(*) AS n, list(name || ', ' || state || ' (' || violent_crime || ')' ORDER BY violent_crime) AS l FROM static_areas WHERE kind = 'city' AND people >= 100000 AND violent_crime IS NOT NULL) ON true;
INSERT INTO answers SELECT 33, 'safety', 'Is there more violent crime in Dallas or in Austin?', a::VARCHAR, coalesce(a = 'Dallas' AND n = 2, false) FROM (SELECT 1) LEFT JOIN (
  SELECT arg_max(name, violent_crime) AS a, count(violent_crime) AS n FROM static_areas WHERE kind = 'city' AND state = 'TX' AND name IN ('Dallas', 'Austin')) ON true;
INSERT INTO answers SELECT 34, 'safety', 'How far is the nearest hospital with an emergency room from downtown Boise?', a::VARCHAR, coalesce(n < 3, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || miles || ' miles' ORDER BY miles), 2) AS a, min(miles) AS n FROM places_within(43.6150, -116.2023, 'hospital', 10) WHERE detail LIKE '%emergency room%') ON true;
INSERT INTO answers SELECT 35, 'safety', 'Which ZIP codes in Montana are more than 30 miles from a hospital?', a::VARCHAR, coalesce(n BETWEEN 20 AND 200, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY miles_to.hospital DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY miles_to.hospital DESC) AS l FROM zips WHERE state = 'MT' AND miles_to.hospital > 30) ON true;
INSERT INTO answers SELECT 36, 'close by', 'How many coffee shops are within a 10 minute walk (half a mile) of Pike Place in Seattle?', a::VARCHAR, coalesce(n > 40, false) FROM (SELECT 1) LEFT JOIN (
  SELECT count(*) || ' coffee shops' AS a, count(*) AS n FROM places_within(47.6097, -122.3422, 'coffee_shop', 0.5)) ON true;
INSERT INTO answers SELECT 37, 'close by', 'Which ZIP codes in Minnesota are within a mile of a Trader Joes?', a::VARCHAR, coalesce(n BETWEEN 2 AND 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY zip), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY zip) AS l FROM (SELECT DISTINCT zip, city FROM near_zips('MN', 1) WHERE kind = 'grocery' AND name ILIKE 'trader joe%')) ON true;
INSERT INTO answers SELECT 38, 'close by', 'How far is the nearest Costco from ZIP code 30309 in Atlanta?', a::VARCHAR, coalesce(a LIKE '%, 6.% miles', false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || round(miles, 1) || ' miles' ORDER BY miles), 1) AS a, count(*) AS n FROM near_zips('GA', 15) WHERE zip = '30309' AND kind = 'grocery' AND name ILIKE 'costco%') ON true;
INSERT INTO answers SELECT 39, 'close by', 'Which Denver neighborhoods have a dog park, a park and a vet within a mile?', a::VARCHAR, coalesce(n BETWEEN 10 AND 170, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles_to.dog_park), 3) AS a, count(*) AS n, list(name ORDER BY miles_to.dog_park) AS l FROM hoods WHERE state = 'CO' AND city = 'Denver' AND miles_to.dog_park <= 1 AND miles_to.park <= 1 AND miles_to.veterinarian <= 1) ON true;
INSERT INTO answers SELECT 40, 'close by', 'Where is the closest Ethiopian restaurant to Dupont Circle?', a::VARCHAR, coalesce(n >= 1, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || miles || ' miles' ORDER BY miles), 2) AS a, count(*) AS n FROM places_within(38.9096, -77.0434, 'restaurant', 2) WHERE detail = 'ethiopian') ON true;
INSERT INTO answers SELECT 41, 'close by', 'Which Seattle area neighborhoods have a gym, a supermarket and a pharmacy within half a mile?', a::VARCHAR, coalesce(n BETWEEN 40 AND 400, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name ORDER BY miles_to.grocery), 3) AS a, count(*) AS n, list(name ORDER BY miles_to.grocery) AS l FROM hoods WHERE state = 'WA' AND name LIKE '%King County' AND miles_to.gym <= 0.5 AND miles_to.grocery <= 0.5 AND miles_to.pharmacy <= 0.5) ON true;
INSERT INTO answers SELECT 42, 'close by', 'Which ZIP codes in North Carolina have a daycare, a playground and a library within a mile?', a::VARCHAR, coalesce(n BETWEEN 20 AND 400, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY miles_to.daycare + miles_to.playground + miles_to.library), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY miles_to.daycare + miles_to.playground + miles_to.library) AS l FROM zips WHERE state = 'NC' AND miles_to.daycare <= 1 AND miles_to.playground <= 1 AND miles_to.library <= 1) ON true;
INSERT INTO answers SELECT 43, 'close by', 'Where can I find 100 or more restaurants and a cinema within a mile, with rent under 2,000 dollars?', a::VARCHAR, coalesce(n > 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY within_mile.restaurant DESC), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY within_mile.restaurant DESC) AS l FROM zips WHERE within_mile.restaurant >= 100 AND miles_to.movie_theater <= 1 AND rent < 2000) ON true;
INSERT INTO answers SELECT 44, 'outdoors and weather', 'Where is the typical home under 300,000 dollars within 2 miles of an ocean beach?', a::VARCHAR, coalesce(n > 5, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(zip || ' ' || city || ' ' || state ORDER BY home_value), 5) AS a, count(*) AS n, list(zip || ' ' || city || ' ' || state ORDER BY home_value) AS l FROM zips WHERE miles_to.beach <= 2 AND miles_to.ocean <= 2 AND home_value < 300000 AND people > 5000) ON true;
INSERT INTO answers SELECT 45, 'outdoors and weather', 'Which ZIP codes in Minnesota have a lake within half a mile?', a::VARCHAR, coalesce(n > 20, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY miles_to.lake), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY miles_to.lake) AS l FROM zips WHERE state = 'MN' AND miles_to.lake <= 0.5 AND people > 5000) ON true;
INSERT INTO answers SELECT 46, 'outdoors and weather', 'Which ZIP codes within 10 miles of a ski resort have the lowest rent?', a::VARCHAR, coalesce(n > 30, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(zip || ' ' || city || ' ' || state ORDER BY rent), 5) AS a, count(*) AS n, list(zip || ' ' || city || ' ' || state ORDER BY rent) AS l FROM zips WHERE miles_to.ski_resort <= 10 AND state IN ('CO', 'UT', 'VT', 'MT', 'ID', 'NH', 'NM') AND rent IS NOT NULL AND people > 2000) ON true;
INSERT INTO answers SELECT 47, 'outdoors and weather', 'Where are winters mild and summers not hot (nights above 38, days below 80)?', a::VARCHAR, coalesce(n > 20 AND len(list_filter(l, lambda w: w LIKE '% CA')) > 0.8 * n, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(zip || ' ' || city || ' ' || state ORDER BY people DESC), 5) AS a, count(*) AS n, list(zip || ' ' || city || ' ' || state ORDER BY people DESC) AS l FROM zips WHERE winter_low >= 38 AND summer_high < 80 AND people > 10000) ON true;
INSERT INTO answers SELECT 48, 'outdoors and weather', 'Does Syracuse get more than 100 inches of snow in a year?', a::VARCHAR, coalesce(n > 100, false) FROM (SELECT 1) LEFT JOIN (
  SELECT snow_inches || ' inches' AS a, snow_inches AS n FROM static_areas WHERE kind = 'city' AND name = 'Syracuse' AND state = 'NY') ON true;
INSERT INTO answers SELECT 49, 'outdoors and weather', 'Where is it warm in winter with little hurricane risk?', a::VARCHAR, coalesce(n > 3 AND NOT list_contains(l, 'Miami, FL'), false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state ORDER BY winter_low DESC), 5) AS a, count(*) AS n, list(name || ', ' || state ORDER BY winter_low DESC) AS l FROM static_areas WHERE kind = 'city' AND people > 200000 AND winter_low > 38 AND coalesce(hurricane_risk, 0) < 20) ON true;
INSERT INTO answers SELECT 50, 'outdoors and weather', 'Which Scottsdale ZIP codes have a golf course within a mile?', a::VARCHAR, coalesce(n BETWEEN 1 AND 15, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY miles_to.golf_course), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY miles_to.golf_course) AS l FROM zips WHERE state = 'AZ' AND city = 'Scottsdale' AND miles_to.golf_course <= 1) ON true;
INSERT INTO answers SELECT 51, 'homes', 'How many homes should there be in Austin?', a::VARCHAR, coalesce(n = 483071, false) FROM (SELECT 1) LEFT JOIN (
  SELECT total || ' homes, ' || for_rent || ' empty for rent' AS a, total AS n FROM expected_homes('Austin', 'TX', NULL)) ON true;
INSERT INTO answers SELECT 52, 'homes', 'Where in Texas are most homes detached and built after 2010?', a::VARCHAR, coalesce(n BETWEEN 10 AND 200, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', zip, city) ORDER BY year_built DESC, zip), 5) AS a, count(*) AS n, list(concat_ws(' ', zip, city) ORDER BY year_built DESC, zip) AS l FROM zips WHERE state = 'TX' AND year_built >= 2010 AND detached_share > 0.7 AND people > 10000) ON true;
INSERT INTO answers SELECT 53, 'homes', 'Where are the old, walkable neighborhoods with houses from before 1940?', a::VARCHAR, coalesce(n > 10, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(zip || ' ' || city ORDER BY year_built, zip), 5) AS a, count(*) AS n, list(zip || ' ' || city ORDER BY year_built, zip) AS l FROM zips WHERE year_built < 1940 AND walkability >= 14 AND apartment_share < 0.4 AND people > 10000) ON true;
INSERT INTO answers SELECT 54, 'homes', 'Where do over 85 percent of people own the home they live in?', a::VARCHAR, coalesce(n > 5, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(name || ', ' || state ORDER BY owned_share DESC), 5) AS a, count(*) AS n, list(name || ', ' || state ORDER BY owned_share DESC) AS l FROM static_areas WHERE kind = 'city' AND people > 30000 AND owned_share > 0.85) ON true;
INSERT INTO answers SELECT 55, 'everything at once', 'Within 25 miles of downtown Chicago: typical home under 450,000, little crime, at most 14 students for each teacher in the district, a park within half a mile, under 1 in 50 buildings in a flood zone, a train within 2 miles?', a::VARCHAR, coalesce(n > 0, false) FROM (SELECT 1) LEFT JOIN (
  SELECT first(list(concat_ws(' ', z.zip, z.city) ORDER BY z.violent_crime), 5) AS a, count(*) AS n FROM zips z JOIN (SELECT name, state, max(students_per_teacher) AS r FROM static_areas WHERE kind = 'school_district' GROUP BY ALL) d ON d.name = z.school_district AND d.state = z.state WHERE static_miles(41.8781, -87.6298, latitude, longitude) <= 25 AND home_value < 450000 AND violent_crime < 2 AND r <= 14 AND miles_to.park <= 0.5 AND in_flood_zone < 0.02 AND miles_to.train_station <= 2) ON true;
-- What it cannot answer yet, kept here so that nobody claims it can.
INSERT INTO answers VALUES (56, 'schools', 'How good are the test results of this school?', 'not in the data: the Education Department refuses automated downloads of them', false);
INSERT INTO answers VALUES (57, 'schools', 'Which school is a child at this address assigned to?', 'not in the data: no current national file of attendance zones exists', false);
INSERT INTO answers VALUES (58, 'getting around', 'How long is the drive to downtown at 8 in the morning?', 'not in the data: needs a routing service with traffic; distances and average commutes are here', false);
INSERT INTO answers VALUES (59, 'risk and quiet', 'How loud is it at this address?', 'not in the data as decibels; distance to highways, railways and airports is', false);
INSERT INTO answers VALUES (60, 'safety', 'How much crime is there on this street?', 'not in the data: police forces report by city or county only', false);
INSERT INTO answers VALUES (61, 'homes', 'What are the dues of the homeowners association here?', 'not in the data: only listings have them', false);
.maxrows 100
.maxwidth 250
SELECT n, question, passes, answer FROM answers ORDER BY n;
SELECT topic, count(*) FILTER (passes) AS answered, count(*) AS asked FROM answers GROUP BY ROLLUP (topic) ORDER BY topic;
