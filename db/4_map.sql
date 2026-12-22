-- Where homes are. What is around them comes from the static layer (db/static), which is on disk: a school does not
-- move between searches, so nothing here asks the network about it. Needs db/web.sql for placing addresses.

-- The static layer files its places by tile of 0.15 by 0.075 degrees, at least five miles each way below 60 degrees
-- north. So everything within five miles of a home is in its tile or the eight around it.
CREATE OR REPLACE MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;
CREATE OR REPLACE MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE MACRO map_square(lat, lon) AS (round(lat * 1000)::BIGINT * 1000000 + round(lon * 1000)::BIGINT);
CREATE OR REPLACE VIEW around AS SELECT dx, dy FROM (VALUES (-1), (0), (1)) a(dx), (VALUES (-1), (0), (1)) b(dy);

-- Addresses from a file, placed by the US Census geocoder (free, no key) in one request. It also gives their ZIP codes.
CREATE OR REPLACE MACRO placed_addresses(p_file) AS TABLE
SELECT asked, TRY_CAST(split_part(lon_lat, ',', 2) AS DOUBLE) AS latitude, TRY_CAST(split_part(lon_lat, ',', 1) AS DOUBLE) AS longitude,
       nullif(regexp_extract(matched, '(\d{5})$', 1), '') AS zip_code, now() AS looked_up_at
FROM read_csv(concat('curl -sS --fail --max-time 180 -F addressFile=@', p_file, ' -F benchmark=Public_AR_Current https://geocoding.geo.census.gov/geocoder/locations/addressbatch |'),
  -- the columns are spelled out because an answer in which nothing matched has only the first three
  auto_detect = false, header = false, delim = ',', quote = '"', escape = '"', null_padding = true,
  columns = {asked: 'VARCHAR', address: 'VARCHAR', found: 'VARCHAR', how: 'VARCHAR', matched: 'VARCHAR', lon_lat: 'VARCHAR', tiger_id: 'VARCHAR', side: 'VARCHAR'});
