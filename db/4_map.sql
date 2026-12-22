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

-- One address as a person wrote it, placed by the same geocoder: where somebody works, for homes near it. No row: it knows none.
CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE
SELECT (found->>'$.coordinates.y')::DOUBLE AS latitude, (found->>'$.coordinates.x')::DOUBLE AS longitude, found->>'$.matchedAddress' AS matched
FROM (SELECT TRY_CAST(content AS JSON)->'$.result.addressMatches[0]' AS found
      -- the address is the person's own words: it goes to curl as one quoted word, and curl puts it in the URL
      FROM read_text(concat('curl -sS --fail --max-time 30 --get --data benchmark=Public_AR_Current --data format=json --data-urlencode address=',
        '''', replace(p_address, '''', '''\'''''), '''', ' https://geocoding.geo.census.gov/geocoder/locations/onelineaddress |')))
WHERE found IS NOT NULL;

-- The ZIP codes whose homes can lie within a distance of a spot, nearest first: a search near a spot is a search of these,
-- whichever city each is in. A ZIP code reaches about as far from its middle as a circle of its size would.
CREATE OR REPLACE MACRO zips_around(p_lat, p_lon, p_miles) AS TABLE
SELECT zip_code FROM static_zips
WHERE static_miles(p_lat, p_lon, latitude, longitude) <= p_miles + sqrt(coalesce(land_sq_miles, 0) / pi()) AND homes.total IS DISTINCT FROM 0
ORDER BY static_miles(p_lat, p_lon, latitude, longitude), zip_code;
