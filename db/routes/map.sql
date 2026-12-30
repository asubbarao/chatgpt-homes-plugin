-- The map of the country over Quack API: every question the plugin itself asks of it is one of these routes, each a SELECT over
-- the tables of db/static/ask.sql. A route's BODY TYPE is what a request must hold and its SELECT list is what comes back: a
-- value of another type is answered 422 before any SQL runs, and /openapi.json is written from the same two things.
-- Needs db/routes/plugin.sql and db/static/ask.sql. Goes online for nothing.
CREATE OR REPLACE GROUP map WITH (prefix='/map', auth=plugin, tags='map');

-- Every table, its columns, what each means and its unit.
CREATE OR REPLACE ROUTE map_dictionary GET '/dictionary' GROUP map AS
SELECT table_name, column_name, meaning, unit FROM dictionary ORDER BY table_name, column_name;

-- The labels an area can carry, and the rule behind each.
CREATE OR REPLACE ROUTE map_tags GET '/tags' GROUP map AS
SELECT tag, meaning, rule, zip_codes FROM tags ORDER BY tag;

-- What areas are like. Each is a ZIP code, an id of the areas table, or a city with its state ('Austin, TX'); one that is not on
-- the map is absent. miles is the circle with as much land as the area; parts are its neighborhoods.
CREATE OR REPLACE ROUTE map_areas POST '/areas' GROUP map BODY TYPE '{"areas":["VARCHAR"]}' AS
WITH asked AS (
  SELECT DISTINCT ask, CASE WHEN regexp_full_match(ask, '\d{5}') THEN '860Z200US' || ask ELSE ask END AS id, ask[:-5] AS name, ask[-2:] AS state
    FROM (SELECT unnest($body.areas[:12]) AS ask)
), chosen AS (  -- of the areas' many columns only those the answer has
  SELECT ask, id, kind, a.name, city, county, a.state, zip_code, latitude, longitude, people, people_per_sq_mile, rent, home_value, property_tax,
    commute_minutes,
         restaurants_within_mile, coffee_shops_within_mile, parks_within_mile, tags FROM areas a JOIN asked USING (id)
  UNION ALL BY NAME
  SELECT ask, a.id, kind, name, city, county, state, zip_code, latitude, longitude, people, people_per_sq_mile, rent, home_value, property_tax, commute_minutes,
         restaurants_within_mile, coffee_shops_within_mile, parks_within_mile, tags FROM areas a JOIN (FROM asked WHERE ask[-4:-3] = ', ') USING (name, state)
         WHERE kind = 'city'
  QUALIFY row_number() OVER (PARTITION BY ask ORDER BY people DESC) = 1
), around AS (
  SELECT zip_code, list({'kind': kind, 'name': nearest, 'miles': miles, 'within_1_mile': within_1_mile} ORDER BY miles, kind) AS near
  FROM nearby WHERE zip_code IN (SELECT zip_code FROM chosen WHERE kind = 'zip') AND miles <= 5 GROUP BY zip_code
), pieces AS (
  SELECT zip_code, list({'latitude': latitude, 'longitude': longitude, 'miles': round(sqrt(people / nullif(people_per_sq_mile, 0) / pi()), 2)})
         FILTER (people / nullif(people_per_sq_mile, 0) > 0) AS parts
  FROM areas WHERE kind = 'neighborhood' AND zip_code IN (SELECT zip_code FROM chosen WHERE kind = 'zip') GROUP BY zip_code
)
SELECT ask, c.id, c.kind, c.name, c.city, c.county, c.state, c.zip_code, c.latitude, c.longitude,
       round(coalesce(sqrt(people / nullif(people_per_sq_mile, 0) / pi()), 1), 2) AS miles, rent, home_value, property_tax, commute_minutes,
       restaurants_within_mile AS restaurants, coffee_shops_within_mile AS coffee_shops, parks_within_mile AS parks, tags, near, parts
FROM chosen c
LEFT JOIN around ON around.zip_code = c.zip_code AND c.kind = 'zip'
LEFT JOIN pieces ON pieces.zip_code = c.zip_code AND c.kind = 'zip';

-- What lies inside the edges of a map: at most 30 of each kind, those nearest its middle. Asked for a high school, only high
-- schools come back.
CREATE OR REPLACE ROUTE map_places POST '/places' GROUP map
  BODY TYPE '{"south":"DOUBLE","west":"DOUBLE","north":"DOUBLE","east":"DOUBLE","asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR",
    "min_students":"INTEGER","max_students":"INTEGER"}]}' AS
WITH asks AS (
  SELECT a.kind, ask_words(a.kind, a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students FROM (SELECT unnest($body.asks) AS a)
), seen AS (  -- the box first: the join on the asks then reads only what is in it
  SELECT kind, name, detail, students, latitude, longitude FROM places_by_tile
  WHERE y BETWEEN floor($body.south / 0.075)::INTEGER AND floor($body.north / 0.075)::INTEGER
    AND x BETWEEN floor($body.west / 0.15)::INTEGER AND floor($body.east / 0.15)::INTEGER
    AND latitude BETWEEN $body.south AND $body.north AND longitude BETWEEN $body.west AND $body.east AND kind IN (SELECT kind FROM asks)
)
SELECT kind, name, latitude, longitude FROM seen p
WHERE EXISTS (FROM asks a WHERE answers_ask(p, a))
QUALIFY row_number() OVER (PARTITION BY kind ORDER BY static_miles(latitude, longitude, ($body.south + $body.north) / 2, ($body.west + $body.east) / 2),
  name) <= 30;

-- Places called something, inside the edges of a box: "santa clara univ", "zilker park", which is Zilker Metropolitan Park: every word is in
-- the name, wherever it stands. One called just that comes first, then the nearest to the middle. Left out is what is only called after a place
-- near it, or is not one to live near: bus stops, chargers and polluted ground.
CREATE OR REPLACE ROUTE map_called POST '/called' GROUP map
  BODY TYPE '{"south":"DOUBLE","west":"DOUBLE","north":"DOUBLE","east":"DOUBLE","words":"VARCHAR"}' AS
WITH seen AS (
  SELECT kind, name, latitude, longitude FROM places_by_tile
  WHERE y BETWEEN floor($body.south / 0.075)::INTEGER AND floor($body.north / 0.075)::INTEGER
    AND x BETWEEN floor($body.west / 0.15)::INTEGER AND floor($body.east / 0.15)::INTEGER
    AND latitude BETWEEN $body.south AND $body.north AND longitude BETWEEN $body.west AND $body.east
    AND kind NOT IN ('bus_stop', 'ev_charger', 'superfund_site')
    AND list_bool_and(list_transform(string_split_regex(trim(lower($body.words)), '\s+'), lambda word: contains(lower(name), word)))
)
SELECT kind, name, latitude, longitude FROM seen
QUALIFY row_number() OVER (PARTITION BY lower(name), round(latitude, 2), round(longitude, 2) ORDER BY kind, latitude, longitude) = 1
ORDER BY lower(name) <> lower($body.words),
  static_miles(latitude, longitude, ($body.south + $body.north) / 2, ($body.west + $body.east) / 2), kind, name LIMIT 6;

-- What is outside each door: the nearest place of each kind within a mile, nearest first. door in the answer counts from 0.
CREATE OR REPLACE ROUTE map_walks POST '/walks' GROUP map BODY TYPE '{"doors":[{"latitude":"DOUBLE","longitude":"DOUBLE"}],"kinds":["VARCHAR"]}' AS
WITH doors AS (
  SELECT n - 1 AS door, d.latitude AS la, d.longitude AS lo FROM unnest($body.doors[:12]) WITH ORDINALITY AS asked(d, n)
), tiles AS (  -- those a mile around each door touches; a degree of latitude is 69 miles
  SELECT door, la, lo, y, unnest(range(floor((lo - 1 / (69 * cos(radians(la)))) / 0.15)::INTEGER, floor((lo + 1 / (69 * cos(radians(la)))) / 0.15)::INTEGER
    + 1))::INTEGER
    AS x
  FROM (SELECT door, la, lo, unnest(range(floor((la - 1 / 69) / 0.075)::INTEGER, floor((la + 1 / 69) / 0.075)::INTEGER + 1))::INTEGER AS y FROM doors)
), near AS (
  SELECT door, kind, name, p.latitude, p.longitude, static_miles(p.latitude, p.longitude, la, lo) AS miles
  FROM tiles JOIN places_by_tile p ON p.x = tiles.x AND p.y = tiles.y AND p.latitude BETWEEN la - 1 / 69 AND la + 1 / 69
    AND p.longitude BETWEEN lo - 1 / (69 * cos(radians(la))) AND lo + 1 / (69 * cos(radians(la)))
  WHERE list_contains($body.kinds, kind) AND CASE WHEN kind NOT IN ('park', 'playground') THEN name IS NOT NULL ELSE true END
    AND NOT regexp_matches(coalesce(name, ''), '\.(com|net|org)$', 'i')
)
SELECT door, kind, name, round(near.miles, 2) AS miles, round(latitude, 5) AS latitude, round(longitude, 5) AS longitude
FROM near WHERE near.miles <= 1
QUALIFY row_number() OVER (PARTITION BY door, kind ORDER BY near.miles, name) = 1
ORDER BY door, near.miles, kind;
