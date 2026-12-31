-- Where homes are. What is around them comes from the static layer (db/static), which is on disk: a school does not
-- move between searches, so nothing here asks the network about it. Needs db/web.sql for placing addresses.

-- The static layer files its places by tile of 0.15 by 0.075 degrees, at least five miles each way below 60 degrees
-- north. So everything within five miles of a home is in its tile or the eight around it.
CREATE OR REPLACE MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;
CREATE OR REPLACE MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE MACRO map_square(lat, lon) AS (round(lat * 1000)::BIGINT * 1000000 + round(lon * 1000)::BIGINT);
-- Which states' files hold a tile's places: one, or more on a state line. A question about a few tiles joins this first, by which the scan
-- opens only their part of the map. A small table made when the database is set up, in a fifth of a second.
CREATE OR REPLACE VIEW tile_states_of_map AS SELECT DISTINCT state, x, y FROM static_points;
CREATE OR REPLACE TABLE tile_states AS FROM tile_states_of_map;
CREATE OR REPLACE VIEW around AS SELECT dx, dy FROM (SELECT unnest([-1, 0, 1]) AS dx) CROSS JOIN (SELECT unnest([-1, 0, 1]) AS dy);

-- Both are keys (street_key), worked out in a step before: a macro's argument is written out wherever the macro names it, here twelve times.
CREATE OR REPLACE MACRO same_street(matched_key, asked_key) AS coalesce(on_street(matched_key, asked_key) AND key_house(matched_key) = key_house(asked_key),
  false);

-- The addresses of a file are placed by the US Census geocoder (free, no key) in one request, which also gives their ZIP codes. curl saves the
-- answer beside the file, which then goes, and says only how it went. Read straight from curl, an answer that took the Bureau 20 seconds had
-- 87 MB waiting for it all that time, up to four at once.
CREATE OR REPLACE MACRO census_asked(p_file) AS TABLE
SELECT response_code FROM read_csv(concat(
  'curl -sS --fail --max-time 30 -F addressFile=@', p_file,  -- review: allow the caller (plugin/src/fetch.ts) names the file: 0-9 and a-f only
  ' -F benchmark=Public_AR_Current -o ', p_file, '.answer',
  ' --write-out ''%{response_code}'' https://geocoding.geo.census.gov/geocoder/locations/addressbatch; code=$?; rm -f ', p_file,
  '; exit $code |'), auto_detect = false, header = false, columns = {response_code: 'INTEGER'},
  buffer_size = 65536, max_line_size = 65536);  -- these are held all the while: 32 MB unless it is told, and read_json does not listen
CREATE OR REPLACE MACRO placed_addresses(p_answer) AS TABLE
-- The geocoder answers with the nearest address it knows, which can be on another street: '400 West St' came back as 400 West
-- Ave. An answer on a street of another name, kind or direction, or at another number, places nothing: the home is then not on
-- the map, which is better than on it in the wrong place. Needs db/addresses.sql.
SELECT asked, CASE WHEN same_street THEN TRY_CAST(split_part(lon_lat, ',', 2) AS DOUBLE) END AS latitude, CASE WHEN same_street
  THEN TRY_CAST(split_part(lon_lat, ',', 1) AS DOUBLE) END AS longitude,
       CASE WHEN same_street THEN nullif(regexp_extract(matched, '(\d{5})$', 1), '') END AS zip_code, now() AS looked_up_at, 'census' AS placed_by
FROM (SELECT *, same_street(matched_key, asked_key) AS same_street
  FROM (SELECT *, street_key(split_part(matched, ',', 1)) AS matched_key, street_key(split_part(address, ',', 1)) AS asked_key FROM read_csv(p_answer,
  -- the columns are spelled out because an answer in which nothing matched has only the first three
  auto_detect = false, header = false, buffer_size = 1048576, max_line_size = 65536, delim = ',', quote = '"', escape = '"', null_padding = true,
  columns = {asked: 'VARCHAR', address: 'VARCHAR', found: 'VARCHAR', how: 'VARCHAR', matched: 'VARCHAR', lon_lat: 'VARCHAR', tiger_id: 'VARCHAR',
  side: 'VARCHAR'})));

-- One address as a person wrote it, placed by the same geocoder: where somebody works, for homes near it. No row: it knows none.
CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE
SELECT (found->>'$.coordinates.y')::DOUBLE AS latitude, (found->>'$.coordinates.x')::DOUBLE AS longitude, found->>'$.matchedAddress' AS matched
FROM (SELECT result->'$.addressMatches[0]' AS found
      -- the address is the person's own words: it goes to curl as one quoted word, and curl puts it in the URL
      FROM read_json(concat('curl -sS --fail --max-time 30 --get --data benchmark=Public_AR_Current --data format=json --data-urlencode address=',
        '''', replace(p_address, '''', '''\'''''), '''', ' https://geocoding.geo.census.gov/geocoder/locations/onelineaddress |'),
        columns = {'result': 'JSON'}, format = 'unstructured'))
WHERE found IS NOT NULL;

-- Where each ZIP code's middle is, how far it reaches from there, as a circle of its size would, how many homes the Census Bureau counts, and
-- what it is a part of. A small table made when the database is set up, since every page that lands and most searches ask it, and the map
-- itself is a large file: a question to that took ten times as long.
CREATE OR REPLACE VIEW zip_middles_of_map AS SELECT zip_code, latitude, longitude, sqrt(coalesce(land_sq_miles, 0) / pi()) AS reach, homes.total AS homes,
  coalesce(post_city, place) AS city, county, state
FROM static_zips;
CREATE OR REPLACE TABLE zip_middles AS FROM zip_middles_of_map;

-- The ZIP codes whose homes can lie within a distance of a spot, nearest first: a search near a spot is a search of these,
-- whichever city each is in. A ZIP code reaches about as far from its middle as a circle of its size would.
CREATE OR REPLACE MACRO zips_around(p_lat, p_lon, p_miles) AS TABLE
SELECT zip_code FROM zip_middles
WHERE static_miles(p_lat, p_lon, latitude, longitude) <= p_miles + reach AND homes IS DISTINCT FROM 0
ORDER BY static_miles(p_lat, p_lon, latitude, longitude), zip_code;
