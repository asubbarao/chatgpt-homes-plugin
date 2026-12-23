-- Is the built static layer sound? Stops with an error at the first thing that is not. Run from the repo folder after a
-- rebuild: duckdb -bail -c ".read db/static/check.sql"
.read db/addresses.sql
.read db/static/read.sql
CREATE OR REPLACE TEMP MACRO must(what, holds) AS CASE WHEN holds THEN what ELSE error('static layer: not true that ' || what) END;

SELECT must('all 50 states and DC have points', count(DISTINCT state) = 51) FROM static_points;
SELECT must('every state has schools, parks, groceries, hospitals and bus stops', count(*) = 51 * 5)
FROM (SELECT DISTINCT state, kind FROM static_points WHERE kind IN ('school', 'park', 'grocery', 'hospital', 'bus_stop'));
-- Counted in the map of 2026-12-23: a source that came back with half its rows, or a step that threw them away, stops here.
SELECT must('no kind of place has shrunk by a fifth or doubled: ' || coalesce(string_agg(t.kind || ' ' || coalesce(n, 0) || ' of ' || was, ', ')
  FILTER (NOT coalesce(n BETWEEN 0.8 * was AND 2 * was, false)), ''), bool_and(coalesce(n BETWEEN 0.8 * was AND 2 * was, false)))
FROM (VALUES ('airport', 500), ('bar', 70563), ('beach', 17879), ('bus_stop', 624000), ('coffee_shop', 102484),
             ('college', 6265), ('community_center', 13601), ('daycare', 60518), ('dog_park', 7386), ('emergency_room', 1458),
             ('ev_charger', 56716), ('farmers_market', 12802), ('fatal_crash', 112937), ('ferry_terminal', 984),
             ('fire_station', 31688), ('flood_zone', 2412958), ('golf_course', 12324), ('grocery', 40425), ('gym', 94470),
             ('hardware_store', 31399), ('highway', 1403175), ('hiking_trail', 4806), ('historic_district', 14537),
             ('historic_place', 69342), ('hospital', 5907), ('lake', 442220), ('lake_beach', 11734), ('library', 21294), ('live_venue', 21348),
             ('main_road', 1094142), ('marina', 6393), ('movie_theater', 7028), ('museum', 22544), ('nature_reserve', 383057),
             ('ocean', 160580), ('park', 854891), ('pharmacy', 49265), ('playground', 149481), ('police_station', 16635),
             ('post_office', 24638), ('railway', 832661), ('railway_crossing', 101559), ('restaurant', 810446),
             ('school', 113915), ('ski_resort', 414), ('small_grocery', 20900), ('special_school', 7282), ('superfund_site', 1316),
             ('swimming_pool', 7360), ('train_station', 5214), ('urgent_care', 2721), ('veterinarian', 38446)) t(kind, was)
LEFT JOIN (SELECT kind, count(*) AS n FROM static_points GROUP BY kind) USING (kind);
SELECT must('points carry the tile they are in', bool_and(x = floor(longitude / 0.15) AND y = floor(latitude / 0.075))) FROM static_points;
SELECT must('ZIP codes are unique', count(*) = count(DISTINCT zip_code) AND count(*) > 33000) FROM static_zips;
SELECT must('ZIP codes keep their leading zeros', bool_and(length(zip_code) = 5)) FROM static_zips;
SELECT must('nearly every ZIP code with an outline has one here', count(*) FILTER (s.zip_code IS NULL) = 0) FROM static_zips z
  LEFT JOIN static_zip_shapes s USING (zip_code) WHERE z.has_shape;
SELECT must('Austin, Boise, Nashville and St Louis are found by their everyday names', count(DISTINCT state) = 4)
FROM static_city_zips WHERE (state, city) IN (('TX', 'austin'), ('ID', 'boise'), ('TN', 'nashville'), ('MO', 'st louis'));
SELECT must('Ft. Worth, Canon City, Mt Vernon and Port Saint Lucie are found by those names', count(DISTINCT city) = 4) FROM static_city_zips
  WHERE (state, city) IN (('TX', city_key('Ft. Worth')), ('CO', city_key('Canon City')), ('NY', city_key('Mt Vernon')), ('FL', city_key('Port Saint Lucie')));

-- How many homes there are, against the Census Bureau's own totals.
SELECT must('the country has about 144 million homes', total BETWEEN 140000000 AND 155000000) FROM expected_homes(NULL, NULL, NULL);
SELECT must('the states add up to the country', abs(sum(homes.total) - (SELECT total FROM expected_homes(NULL, NULL, NULL))) = 0 AND count(homes) = 51)
  FROM static_us WHERE kind = 'state';
SELECT must('Austin has about 480,000 homes', total BETWEEN 440000 AND 560000) FROM expected_homes('Austin', 'TX', NULL);
SELECT must('Ventura, Greenwich and Manhattan are found by those names', count(*) = 3)
FROM (FROM expected_homes('Ventura', 'CA', NULL) UNION ALL FROM expected_homes('Greenwich', 'CT', NULL) UNION ALL FROM expected_homes('Manhattan', 'NY', NULL));
SELECT must('nearly every ZIP code area has a count of homes', count(homes) > 0.99 * count(*)) FROM static_zips WHERE has_shape;

-- Known neighbours, at distances checked against a map.
SELECT must('Central Park is beside the Museum of Natural History', bool_or(kind = 'park' AND name = 'Central Park' AND miles < 0.1))
  FROM nearest_places(40.7810, -73.9730, ['park'], 1);
SELECT must('the museum has its subway stop', bool_or(starts_with(name, '81 St') AND detail = 'subway'))
  FROM nearest_places(40.7810, -73.9730, ['train_station'], 1);
SELECT must('Amtrak stations are here', count(*) FILTER (contains(detail, 'Amtrak')) > 300) FROM static_points WHERE kind = 'train_station';
SELECT must('Union Station in Washington is a station', bool_or(contains(lower(name), 'union station') AND miles < 0.2))
  FROM nearest_places(38.8977, -77.0063, ['train_station'], 1);
SELECT must('Yellowstone has no train station within 5 miles of Old Faithful', count(*) = 0) FROM nearest_places(44.4605, -110.8281, ['train_station'], 5);

-- Schools: how big, which district, which grades.
SELECT must('most public schools have a count of students', count(students) FILTER (public) > 0.9 * count(*) FILTER (public)) FROM static_schools;
SELECT must('Brooklyn Tech has 5,000 to 6,500 students', count(*) = 1) FROM static_schools WHERE starts_with(lower(name), 'brooklyn technical')
  AND students BETWEEN 5000 AND 6500;
SELECT must('New York City and Los Angeles are the biggest school districts', list(name ORDER BY students DESC)[1:2] = ['New York City Department Of Education',
  'Los Angeles Unified School District']) FROM static_areas WHERE kind = 'school_district' AND students IS NOT NULL;

-- What areas are like, against numbers known from elsewhere.
SELECT must('there is every kind of area', bool_and(n BETWEEN low AND high) AND count(*) = 7)
FROM (SELECT kind, count(*) AS n FROM static_areas GROUP BY kind)
JOIN (VALUES ('neighborhood', 83000, 86000), ('zip', 33000, 36000), ('city', 31000, 33000), ('county', 3140, 3150), ('school_district', 13000, 13600),
  ('state', 51, 51), ('metro', 900, 940)) t(kind, low, high) USING (kind);
SELECT must('ZIP codes 98102, 60614 and 02116 are known as Capitol Hill, Lincoln Park and Back Bay', count(zip_code) = 3) FROM static_zips
  WHERE (zip_code, title_name) IN (('98102', 'Capitol Hill'), ('60614', 'Lincoln Park'), ('02116', 'Back Bay'));
SELECT must('every ZIP code has the name of a town', count(*) = 0) FROM static_zips WHERE coalesce(post_city, place) IS NULL;
SELECT must('cities are found by nickname and by the name on the envelope', count(DISTINCT city) = 6) FROM static_city_zips
WHERE (state, city, zip_code) IN (('DC', 'washington dc', '20001'), ('NY', 'nyc', '10001'), ('NY', 'new york', '10001'), ('CA', 'canoga park', '91303'),
  ('CA', 'sf', '94110'), ('NY', 'the bronx', '10451'));
SELECT must('neighborhoods are found by name, in the right ZIP code', count(*) = 8)
FROM (VALUES ('Capitol Hill', 'WA', 'Seattle', '98102'), ('Hyde Park', 'IL', 'Chicago', '60615'), ('Astoria', 'NY', 'Queens', '11102'),
  ('SoHo', 'NY', 'New York', '10012'), ('Hyde Park', 'TX', 'Austin', '78751'), ('Wicker Park', 'IL', 'Chicago', '60622'),
  ('Capitol Hill', 'DC', 'Washington', '20003'), ('Midtown', 'GA', 'Atlanta', '30308')) t(n, s, c, z)
WHERE EXISTS (FROM static_named_neighborhoods h WHERE h.state = s AND name_key = city_key(n) AND (city = c OR list_contains(parts, c))
  AND list_contains(h.zip_codes, z));
SELECT must('there are neighborhoods by name, once for each city, and all with a ZIP code', count(*) BETWEEN 50000 AND 65000
  AND count(*) = count(DISTINCT (state, city, name_key)) AND bool_and(len(zip_codes) > 0) AND bool_and(shape IS NOT NULL)) FROM static_named_neighborhoods;
SELECT must('every school is listed once', count(*) = count(DISTINCT (state, name, latitude, longitude, detail, students, coalesce(run_by, '')))) FROM static_us
  WHERE kind = 'school' AND source = 'nces' AND starts_with(detail, 'public') AND students > 0;
SELECT must('no school has two test results', bool_and(ranks <= 1)) FROM (SELECT count(DISTINCT test_rank) AS ranks FROM static_us WHERE kind = 'school'
  GROUP BY state, name, latitude, longitude, detail, students);
SELECT must('no name has &amp; in it', count(*) = 0) FROM static_us WHERE contains(name, '&amp;');
SELECT must('areas are listed once', count(*) = count(DISTINCT geo_id)) FROM static_areas;
SELECT must('nearly every neighborhood with people knows what it is like', bool_and(share > 0.97))
FROM (SELECT unnest([count(walkability), count(flood_risk), count(winter_low), count(miles_to), count(school_district)]) / count(*) AS share FROM static_areas
  WHERE kind = 'neighborhood' AND people > 100);
SELECT must('shares go from 0 to 1 and risks from 0 to 100', bool_and(coalesce(in_flood_zone, 0) BETWEEN 0 AND 1 AND coalesce(owned_share, 0) BETWEEN 0 AND 1
  AND coalesce(transit_share, 0) BETWEEN 0 AND 1 AND coalesce(wildfire_risk, 0) BETWEEN 0 AND 100)) FROM static_areas;
SELECT must('Miami is hotter than Minneapolis in winter, San Francisco has more earthquakes than Chicago, Newark more transit than Dallas',
  max(winter_low) FILTER (name = 'Miami' AND state = 'FL') > max(winter_low) FILTER (name = 'Minneapolis' AND state = 'MN') + 30
  AND max(earthquake_risk) FILTER (name = 'San Francisco' AND state = 'CA') > max(earthquake_risk) FILTER (name = 'Chicago' AND state = 'IL')
  AND max(transit_share) FILTER (name = 'Newark' AND state = 'NJ') > max(transit_share) FILTER (name = 'Dallas' AND state = 'TX')) FROM static_areas
    WHERE kind = 'city';
SELECT must('Ocean Drive is in a flood zone and the Capitol in Denver is not', (SELECT count(*) FROM flood_zone_at(25.7805, -80.1310)) = 1
  AND (SELECT count(*) FROM flood_zone_at(39.7393, -104.9848)) = 0);

SELECT must('Florida pays more for home insurance than Ohio, Hawaii more for power than Washington, Phoenix has more clear sky than Seattle',
  max(home_insurance) FILTER (state = 'FL') > max(home_insurance) FILTER (state = 'OH') + 500 AND max(power_price) FILTER (state = 'HI') > 2 * max(power_price)
  FILTER (state = 'WA') AND max(clear_sky_percent) FILTER (state = 'AZ') > max(clear_sky_percent) FILTER (state = 'WA') + 20) FROM static_areas
  WHERE kind = 'state';
SELECT must('Texas, Florida and seven more take no income tax, and Oregon no sales tax', count(*) FILTER (income_tax_per_person < 150) BETWEEN 8 AND 10
  AND bool_and(income_tax_per_person < 150) FILTER (state IN ('TX', 'FL', 'NV', 'SD', 'WY', 'AK', 'TN')) AND bool_and(sales_tax_per_person = 0)
  FILTER (state = 'OR')) FROM static_areas WHERE kind = 'state';
SELECT must('two of three public schools have test results, and the best high school in Virginia is near the top', count(test_rank)
  FILTER (public) > 0.66 * count(*) FILTER (public) AND bool_or(test_rank >= 98) FILTER (name ILIKE '%thomas jefferson%sci%' AND state = 'VA'))
  FROM static_schools;
SELECT must('nearly every neighborhood with people knows its schools, air, prices and disasters', bool_and(share > 0.9))
FROM (SELECT unnest([count(school_rank), count(fine_particles), count(disasters), count(clear_sky_percent), count(power_price)]) / count(*) AS share
  FROM static_areas WHERE kind = 'neighborhood' AND people > 100);

SELECT must('metro areas are known: New York is the biggest, Austin has five counties of Texas',
  (SELECT arg_max(name, people) FROM static_areas WHERE kind = 'metro')[:8] = 'New York'
  AND (SELECT count(*) FROM static_areas WHERE kind = 'county' AND starts_with(metro, 'Austin-')) = 5);
SELECT must('levels add up: the counties of a metro area have its people', max(abs(m.people - c.people) / m.people) < 0.001) FROM static_areas m
  JOIN (SELECT metro, sum(people) AS people FROM static_areas WHERE kind = 'county' GROUP BY metro) c ON c.metro = m.name WHERE m.kind = 'metro';

-- The five sources added last.
SELECT must('fair rents and mortgage limits are known for nearly every ZIP code', count(fair_rent_2_bedrooms) > 0.95 * count(*)
  AND count(loan_limit) > 0.95 * count(*) AND min(loan_limit) >= 500000 AND min(fair_rent_2_bedrooms) >= 300) FROM 'db/static/data/ask/areas.parquet'
  WHERE kind = 'zip' AND people > 0;
SELECT must('Manhattan gets no rural loan and rural Montana does', bool_and(rural_loan_share = CASE name WHEN '10001' THEN 0 ELSE 1 END) AND count(*) = 2)
  FROM 'db/static/data/ask/areas.parquet' WHERE kind = 'zip' AND name IN ('10001', '59001');
SELECT must('railway crossings are in the 50 states and some are quiet zones', count(*) > 80000 AND count(*) FILTER (contains(detail, 'quiet zone')) > 2000
  AND min(latitude) > 17 AND max(longitude) < -64) FROM 'db/static/data/ask/places.parquet' WHERE kind = 'railway_crossing';
SELECT must('four hospitals in ten with stars have them here', count(*) FILTER (contains(detail, 'rated')) > 2500) FROM 'db/static/data/ask/places.parquet'
  WHERE kind = 'hospital';

-- What can be searched.
SELECT must('every fact on the list is known for many ZIP codes', (SELECT count(*) FROM static_facts WHERE zip_codes > 7000) = (SELECT count(*)
  FROM static_fact_names));
SELECT must('income and college share are not searchable', count(*) = 0) FROM static_fact_names WHERE name IN ('household_income', 'college_share');
SELECT must('each fact is there once for a ZIP code', count(*) = count(DISTINCT (zip_code, fact))) FROM static_fact_values;
