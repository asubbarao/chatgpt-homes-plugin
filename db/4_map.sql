-- Where homes are. What is around them comes from the static layer (db/static), which is on disk: a school does not
-- move between searches, so nothing here asks the network about it. Needs db/web.sql for placing addresses.

-- The static layer files its places by tile of 0.15 by 0.075 degrees, at least five miles each way below 60 degrees
-- north. So everything within five miles of a home is in its tile or the eight around it.
CREATE OR REPLACE MACRO tile_x(lon) AS floor(lon / 0.15)::INTEGER;
CREATE OR REPLACE MACRO tile_y(lat) AS floor(lat / 0.075)::INTEGER;
CREATE OR REPLACE MACRO map_square(lat, lon) AS (round(lat * 1000)::BIGINT * 1000000 + round(lon * 1000)::BIGINT);
-- Is place p one that ask a means? The one rule for the nearest places (db/3_homes.sql) and for the search by area (db/6_areas.sql). Words
-- are looked for anywhere in the place's own. A school that reports 0 students has none of its own (a program run inside another
-- school): it is no small school. NULL in an ask asks nothing.
CREATE OR REPLACE MACRO answers_ask(p, a) AS p.kind = a.kind AND coalesce(contains(lower(p.detail), a.detail), a.detail IS NULL)
  AND coalesce(contains(lower(p.name), a.name), a.name IS NULL)
  AND coalesce(p.students >= a.min_students, a.min_students IS NULL) AND coalesce(nullif(p.students, 0) <= a.max_students, a.max_students IS NULL);
CREATE OR REPLACE VIEW around AS SELECT dx, dy FROM (SELECT unnest([-1, 0, 1]) AS dx) CROSS JOIN (SELECT unnest([-1, 0, 1]) AS dy);

CREATE OR REPLACE MACRO same_street(p_matched,
  p_asked) AS coalesce(on_street(street_key(split_part(p_matched, ',', 1)), street_key(split_part(p_asked, ',', 1)))
  AND key_house(street_key(split_part(p_matched, ',', 1))) = key_house(street_key(split_part(p_asked, ',', 1))), false);

-- Addresses from a file, placed by the US Census geocoder (free, no key) in one request, after which the file goes. It also gives their ZIP codes.
CREATE OR REPLACE MACRO placed_addresses(p_file) AS TABLE
-- The geocoder answers with the nearest address it knows, which can be on another street: '400 West St' came back as 400 West
-- Ave. An answer on a street of another name, kind or direction, or at another number, places nothing: the home is then not on
-- the map, which is better than on it in the wrong place. Needs db/addresses.sql.
SELECT asked, CASE WHEN same_street THEN TRY_CAST(split_part(lon_lat, ',', 2) AS DOUBLE) END AS latitude, CASE WHEN same_street
  THEN TRY_CAST(split_part(lon_lat, ',', 1) AS DOUBLE) END AS longitude,
       CASE WHEN same_street THEN nullif(regexp_extract(matched, '(\d{5})$', 1), '') END AS zip_code, now() AS looked_up_at, 'census' AS placed_by
FROM (SELECT *, same_street(matched, address) AS same_street
  FROM read_csv(concat('curl -sS --fail --max-time 30 -F addressFile=@', p_file,
  ' -F benchmark=Public_AR_Current https://geocoding.geo.census.gov/geocoder/locations/addressbatch; code=$?; rm -f ', p_file, '; exit $code |'),
  -- the columns are spelled out because an answer in which nothing matched has only the first three
  auto_detect = false, header = false, delim = ',', quote = '"', escape = '"', null_padding = true,
  columns = {asked: 'VARCHAR', address: 'VARCHAR', found: 'VARCHAR', how: 'VARCHAR', matched: 'VARCHAR', lon_lat: 'VARCHAR', tiger_id: 'VARCHAR',
  side: 'VARCHAR'}));

-- One address as a person wrote it, placed by the same geocoder: where somebody works, for homes near it. No row: it knows none.
CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE
SELECT (found->>'$.coordinates.y')::DOUBLE AS latitude, (found->>'$.coordinates.x')::DOUBLE AS longitude, found->>'$.matchedAddress' AS matched
FROM (SELECT result->'$.addressMatches[0]' AS found
      -- the address is the person's own words: it goes to curl as one quoted word, and curl puts it in the URL
      FROM read_json(concat('curl -sS --fail --max-time 30 --get --data benchmark=Public_AR_Current --data format=json --data-urlencode address=',
        '''', replace(p_address, '''', '''\'''''), '''', ' https://geocoding.geo.census.gov/geocoder/locations/onelineaddress |'),
        columns = {'result': 'JSON'}, format = 'unstructured'))
WHERE found IS NOT NULL;

-- The ZIP codes whose homes can lie within a distance of a spot, nearest first: a search near a spot is a search of these,
-- whichever city each is in. A ZIP code reaches about as far from its middle as a circle of its size would.
CREATE OR REPLACE MACRO zips_around(p_lat, p_lon, p_miles) AS TABLE
SELECT zip_code FROM static_zips
WHERE static_miles(p_lat, p_lon, latitude, longitude) <= p_miles + sqrt(coalesce(land_sq_miles, 0) / pi()) AND homes.total IS DISTINCT FROM 0
ORDER BY static_miles(p_lat, p_lon, latitude, longitude), zip_code;
