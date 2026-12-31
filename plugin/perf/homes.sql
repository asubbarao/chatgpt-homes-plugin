-- Made-up homes for the speed tests: the size of a server that has been searched for a day. The same rows every time, as every choice
-- comes from the hash of a row's number. The ZIP codes, their middles and their cities are the real ones of the map that ships with
-- the plugin, so that a question about Austin meets the ZIP codes, schools and parks of Austin.
-- If this file changes, every number in budgets.json is of another database: measure again (npm run perf -- --write).
CREATE MACRO dice(n, salt, sides) AS (hash(n, salt) % sides)::INTEGER;
CREATE MACRO one_of(list, n, salt) AS list[1 + dice(n, salt, len(list))];

CREATE TABLE perf_cities AS SELECT unnest([
  {'city': 'Austin', 'state': 'TX', 'listings': 6000, 'records': 160000}, {'city': 'Chicago', 'state': 'IL', 'listings': 8000, 'records': 80000},
  {'city': 'Dallas', 'state': 'TX', 'listings': 5000, 'records': 30000}, {'city': 'San Antonio', 'state': 'TX', 'listings': 4000, 'records': 30000},
  {'city': 'Tulsa', 'state': 'OK', 'listings': 1000, 'records': 20000}], recursive := true);
-- Its ZIP codes with homes in them, numbered.
CREATE TABLE perf_zips AS
SELECT c.city, c.state, z.zip_code, z.latitude, z.longitude, row_number() OVER (PARTITION BY c.city ORDER BY z.zip_code) - 1 AS turn, count(z.zip_code) OVER (PARTITION BY c.city) AS zips
FROM perf_cities c JOIN static_city_zips n ON n.state = c.state AND n.city = city_key(c.city) JOIN static_zips z ON z.zip_code = n.zip_code WHERE z.homes.total > 1000;

-- A home, whoever speaks of it: every second record is an apartment of a building of twelve.
CREATE TABLE perf_homes AS
SELECT i, c.city, c.state, z.zip_code, i % 2 = 0 AS apartment, CASE WHEN apartment THEN i // 24 ELSE i END AS house,
       concat(100 + dice(house, 'number', 9800), ' ', one_of(['', '', '', 'N ', 'S ', 'E ', 'W '], house, 'way'),
         one_of(['Oak', 'Pine', 'Maple', 'Cedar', 'Elm', 'Lake', 'Hill', 'Walnut', 'Spring', 'Ridge', 'Willow', 'Meadow', 'Forest', 'River', 'Sunset', 'Railroad', 'Church', 'Jackson', 'Lincoln', 'Franklin', 'Duval', 'Congress', 'Barton Springs', 'Burnet', 'Guadalupe', 'Manor', 'Riverside', 'Oltorf', 'Slaughter', 'Lamar'], house, 'street'), ' ',
         one_of(['Street', 'Ave', 'Dr', 'Lane', 'Rd', 'Blvd', 'Ct'], house, 'kind')) AS street,
       CASE WHEN apartment THEN (101 + (i // 2) % 12)::VARCHAR END AS unit,
       z.latitude + (dice(house, 'lat', 4000) - 2000) / 100000 AS latitude, z.longitude + (dice(house, 'lon', 4000) - 2000) / 100000 AS longitude, 1 + dice(i, 'beds', 5) AS bedrooms
FROM (SELECT * EXCLUDE (before), unnest(range(before, before + records)) AS i FROM (SELECT *, (sum(records) OVER (ORDER BY city) - records)::BIGINT AS before FROM perf_cities)) c
JOIN perf_zips z ON z.city = c.city AND z.turn = dice(CASE WHEN i % 2 = 0 THEN i // 24 ELSE i END, 'zip', z.zips);

INSERT INTO records BY NAME
SELECT concat('r', i) AS record_id, now() AS fetched_at, street, unit, city, state, zip_code, latitude, longitude, CASE WHEN apartment THEN 'apartment' ELSE one_of(['single-family', 'single-family', 'townhouse', 'condo'], i, 'type') END AS property_type,
       bedrooms, 1 + dice(i, 'baths', 3) AS bathrooms, 600 + dice(i, 'sqft', 2600) AS sqft, 1940 + dice(house, 'year', 84) AS year_built, CASE WHEN dice(i, 'garage', 3) = 0 THEN ['Garage', 'Central air'] ELSE [] END AS features,
       concat(street_key(concat_ws(' # ', street, unit)), '|', zip_code) AS address_key, concat(building_key(street), '|', zip_code) AS building, city_key(city) AS city_key
FROM perf_homes QUALIFY row_number() OVER (PARTITION BY address_key ORDER BY record_id) = 1;
-- Kept in step by the land_records route on the server (db/sources/records.sql): a search finds the records of a ZIP code by it.
INSERT INTO record_zips BY NAME SELECT zip_code, state, city_key, count(address_key) AS homes, max(fetched_at) AS fetched_at FROM records GROUP BY ALL;

-- Listings: two in three homes are on one site and the rest on two, a third do not say where they are, and one in five is a whole building.
CREATE TABLE perf_listings AS
SELECT h.*, l.nth AS nth, c.listings, one_of(['apartmentlist', 'rentable', 'xome', 'coldwellbanker'], nth, 'site') AS source, source IN ('apartmentlist', 'rentable') AS rent, dice(nth // 3, 'building', 5) = 0 AS whole
FROM (SELECT *, unnest(range(listings)) AS nth FROM perf_cities) l JOIN perf_cities c USING (city)
JOIN (SELECT *, row_number() OVER (PARTITION BY city ORDER BY hash(i)) - 1 AS turn FROM perf_homes) h ON h.city = l.city AND h.turn = l.nth - CASE WHEN l.nth % 3 = 2 THEN 1 ELSE 0 END;
INSERT INTO listings BY NAME
SELECT concat('https://', source, '.example/', city_key(city), '/', nth // 30) AS page, concat(source, ':', city_key(city), nth) AS home_id, source, concat('https://', source, '.example/home/', city_key(city), nth) AS source_url,
       now() - INTERVAL 1 HOUR AS fetched_at, CASE WHEN rent THEN 'for_rent' ELSE 'for_sale' END AS status, CASE WHEN whole THEN 'building' ELSE 'unit' END AS listing_level,
       CASE WHEN whole THEN concat('The ', one_of(['Vue', 'Marlowe', 'Domain', 'Catherine', 'Bowie', 'Quincy', 'Ashton'], house, 'name'), ' ', house) END AS building_name, CASE WHEN NOT whole THEN unit END AS unit,
       CASE WHEN dice(nth, 'no street', 20) > 0 THEN concat_ws(' # ', street, CASE WHEN NOT whole THEN unit END) END AS address, city, state, zip_code,
       CASE WHEN nth % 3 > 0 THEN latitude + 0.0001 END AS latitude, CASE WHEN nth % 3 > 0 THEN longitude END AS longitude, CASE WHEN dice(nth, 'typed', 3) > 0 THEN CASE WHEN apartment THEN 'apartment' ELSE 'single-family' END END AS property_type,
       CASE WHEN whole THEN 0 ELSE bedrooms END AS bedrooms, CASE WHEN whole THEN 3 ELSE bedrooms END AS bedrooms_max, 1 AS bathrooms, 2 AS bathrooms_max, 500 + dice(nth, 'sqft', 2000) AS sqft, sqft AS sqft_max,
       CASE WHEN rent THEN 900 + 10 * dice(nth, 'rent', 300) ELSE 150000 + 1000 * dice(nth, 'price', 900) END AS price_usd, CASE WHEN whole THEN (price_usd * 1.6)::INTEGER ELSE price_usd END AS price_max_usd, CASE WHEN rent THEN 'rent_monthly' ELSE 'list' END AS price_kind,
       concat('https://images.example/', nth, '.jpg') AS photo_url,
       list_distinct([one_of(['Pet Friendly', 'Dogs allowed', 'No pets', 'Cats OK'], nth, 'pets'), one_of(['In-unit laundry', 'Laundry in building', 'Washer/Dryer hookups'], nth, 'wash'), one_of(['Garage', 'Off-street parking', 'Garage: none'], nth, 'car'),
         one_of(['Swimming pool', 'Fitness center', 'Balcony', 'Patio', 'Hardwood floors', 'Walk-in closets', 'Dishwasher', 'Fireplace', 'Elevator'], nth, 'extra'), concat('Built by ', one_of(range(400)::VARCHAR[], nth, 'builder'))]) AS features
FROM perf_listings;
-- Most of the addresses no site places were looked up already.
INSERT INTO geocodes BY NAME
SELECT asked, 30.0 + dice(asked, 'lat', 1000) / 1000 AS latitude, -97.0 AS longitude, zip_code, now() AS looked_up_at, 'census' AS placed_by FROM lost_addresses WHERE dice(asked, 'known', 10) > 0;

-- What was fetched for them, page by page, and what each site said of itself.
CREATE TABLE perf_readings AS
WITH asks AS (SELECT list({'city': city, 'state': state, 'kind': kind, 'page': 1, 'filters': '{}', 'source': NULL} ORDER BY city, kind) AS asks
  FROM (SELECT *, unnest(['rent', 'sale']) AS kind FROM perf_cities)),
asked AS (SELECT ask.*, n FROM unnest((SELECT asks FROM asks)) WITH ORDINALITY AS asked(ask, n))
SELECT asked.city, asked.state, asked.kind, p.* EXCLUDE (n, page) FROM site_pages((SELECT asks FROM asks)) p JOIN asked USING (n);
INSERT INTO site_totals BY NAME SELECT reading, area, source, filters::JSON AS filters, 1000 AS reported, 40 AS pages, now() AS read_at FROM perf_readings;
INSERT INTO fetch_tasks BY NAME
SELECT concat('page|https://', source, '.example/', city_key(city), '/', page) AS task, source, reading AS area, name AS label, json_object('kind', kind, 'page', page) AS detail, page AS place, 'done' AS state,
       now() - INTERVAL 1 HOUR AS asked_at, now() - INTERVAL 1 HOUR AS started_at, now() - INTERVAL 59 MINUTES AS finished_at, nextval('landings') AS landed, now() + INTERVAL 1 DAY AS due_again
FROM (SELECT *, unnest(range(1, 41)) AS page FROM perf_readings) ON CONFLICT DO NOTHING;
INSERT INTO fetch_tasks BY NAME
SELECT DISTINCT concat('zip|', zip_code) AS task, 'realestatedataset' AS source, 'home records' AS label, '{}' AS detail, 1 AS place, 'done' AS state, now() - INTERVAL 1 HOUR AS asked_at, now() - INTERVAL 1 HOUR AS started_at, now() - INTERVAL 1 HOUR AS finished_at, 1 AS landed, now() + INTERVAL 30 DAYS AS due_again
FROM perf_zips;

-- A page of Rentable with thirty buildings, as the site writes its cards, and the file of home records of one ZIP code.
INSERT INTO made_up_pages
SELECT 'https://www.rentable.co/austin-tx?page=2', 200, '{}', concat('<html>', repeat('<script>var unrelated = 1;</script>', 8000), '<p>1 - 30 of 766 Results</p>', string_agg(concat(
  '<div id="serp-item-property-id-', 9000 + n, '"><a class="prop-page-link" href="#"></a><div class="property-name "><a href="/austin-tx/b', n, '" class="x">The Perf ', n, '</a></div><div class="property-address"> ', 100 + n, ' Oak Street Austin, TX </div>',
  '<div class="rent-range-item"> $', 1000 + n, ' - $', 2000 + n, '</div><img src="https://images.rentable.co/', n, '.jpg"><span><svg></svg> </span> 1 - 3 BR <div class="property-tile-keyword"> Pet Friendly </div><div class="property-tile-keyword"> Garage </div></div>'), '' ORDER BY n), '</html>')
FROM range(30) t(n);
-- The page one of those buildings has of its own, with twelve floor plans.
INSERT INTO made_up_pages
SELECT 'https://www.rentable.co/austin-tx/b1', 200, '{}', concat('<html>', repeat('<script>var unrelated = 1;</script>', 8000),
  '<script>{"mainEntity": [{"@type": "ApartmentComplex", "address": {"streetAddress": "101 Oak Street", "postalCode": "78704"}, ',
  '"geo": {"latitude": "30.25", "longitude": "-97.76"}}]}</script><span>Year Built: </span> 1999 <span>Total Unit Count: </span> 240 ',
  string_agg(concat('<section id="floorPlansAccordionSection', n, '"><div class="floor-plan-title">', 1 + n % 3, ' Bed, ', 1 + n % 2,
    ' Bath</div> <div class="floor-plan-info-row"> $', 1500 + n, ' - $', 1900 + n, '</div> ', 700 + n, ' ft<sup>2</sup> 3 Available <</section>'), '' ORDER BY n),
  '</html>')
FROM range(12) t(n);
-- And the own pages of two homes for sale, the ones the tests read: each is one line.
INSERT INTO made_up_pages
SELECT CASE WHEN contains(filename, 'xome') THEN 'https://www.xome.com/realestate/12-Test-LN-Austin-TX-78700-L1'
  ELSE 'https://www.coldwellbanker.com/tx/austin/12-test-ln/lid-P1' END, 200, '{}', line
FROM read_csv(['plugin/test/pages/xome-home.html', 'plugin/test/pages/coldwellbanker-home.html'], columns = {line: 'VARCHAR'}, header = false, delim = '\t',
  quote = '', escape = '', filename = true);
COPY (SELECT concat('new', i) AS id, street, unit, city, state, zip_code AS zip, latitude AS lat, longitude AS lng, 'Single Family' AS property_type, bedrooms AS beds, 2 AS baths, 1500 AS sqft, 1990 AS year_built, true AS garage FROM perf_homes ORDER BY i LIMIT 20000)
  TO 'plugin/dist/perf/zip=78704.parquet' (FORMAT parquet);
CHECKPOINT;
