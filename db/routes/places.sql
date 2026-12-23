-- Where to look, over Quack API: what plugin/src/homes.ts and places.ts ask about places before any home is fetched. All from the
-- static layer, but for one address, which the Census Bureau is asked about. Needs db/load.sql and db/routes/plugin.sql.
CREATE OR REPLACE GROUP places WITH (prefix='/places', auth=plugin, tags='places');

-- What a name in a state can be: a city, a county, or a neighborhood of one city or of several. most_like: the city or town of the
-- state whose name is spelled nearly the same, the bigger of two; "Pittsburg" is 0.98 like Pittsburgh and 0.85 like the next. At most
-- two slips of the finger, so that Fairville is not taken for Fairview.
CREATE OR REPLACE ROUTE places_named POST '/named' GROUP places BODY TYPE '{"name":"VARCHAR","state":"VARCHAR"}' AS
SELECT (SELECT count(*) > 0 FROM zips_of($body.name, $body.state)) AS city,
       (SELECT count(*) > 0 FROM static_zips WHERE state = upper($body.state) AND county_key(county) = county_key($body.name)) AS county,
       (SELECT coalesce(list({'name': name, 'city': city, 'zip_codes': zip_codes, 'outline': outline} ORDER BY city), [])
       FROM neighborhoods_called($body.name, $body.state, NULL) WHERE len(zip_codes) > 0) AS neighborhoods,
       (SELECT max_by(name, (likeness, people)) FROM (SELECT name, people, jaro_winkler_similarity(city_key($body.name), city_key) AS likeness FROM static_us
       WHERE state = upper($body.state) AND kind IN ('city', 'town'))
        WHERE likeness >= 0.92 AND damerau_levenshtein(city_key($body.name), city_key(name)) <= 2) AS most_like;

-- Which ZIP codes answer a question about places (areas_for), the best first.
CREATE OR REPLACE ROUTE places_areas POST '/areas' GROUP places
  BODY TYPE '{"state":"VARCHAR","city":"VARCHAR","county":"VARCHAR","latitude":"DOUBLE","longitude":"DOUBLE","within_miles":"DOUBLE",
    "asks":[{"kind":"VARCHAR","detail":"VARCHAR","name":"VARCHAR","max_miles":"DOUBLE","min_count":"INTEGER","min_students":"INTEGER",
    "max_students":"INTEGER"}],"facts":[{"fact":"VARCHAR","min":"DOUBLE","max":"DOUBLE"}],"district":"VARCHAR","most":"INTEGER"}' AS
FROM areas_for($body.state, $body.city, $body.latitude, $body.longitude, $body.within_miles, $body.asks, $body.facts, $body.district,
  $body.county) LIMIT $body.most;

-- One address as a person wrote it. No row: the Census Bureau knows none.
CREATE OR REPLACE ROUTE places_address POST '/address' GROUP places BODY TYPE '{"address":"VARCHAR"}' AS SELECT latitude, longitude
  FROM placed_address($body.address);

CREATE OR REPLACE ROUTE places_zips_around POST '/zips_around' GROUP places
  BODY TYPE '{"latitude":"DOUBLE","longitude":"DOUBLE","miles":"DOUBLE","most":"INTEGER"}' AS
SELECT zip_code FROM zips_around($body.latitude, $body.longitude, $body.miles) LIMIT $body.most;

-- The city and state of each ZIP code. And ZIP codes in the order to look through their home records in, with how many homes the
-- Census Bureau counts in each: those named, or a city's. Nearest first to a spot, else as they were named, else those whose homes
-- are worth nearest to the city's middle first, so that a few of them are like the city. One without homes is left out of a city's.
CREATE OR REPLACE ROUTE places_zips POST '/zips' GROUP places BODY TYPE '{"zip_codes":["VARCHAR"]}' AS FROM zip_places($body.zip_codes);
CREATE OR REPLACE ROUTE places_zips_of POST '/zips_of' GROUP places 
  BODY TYPE '{"zip_codes":["VARCHAR"],"city":"VARCHAR","state":"VARCHAR","latitude":"DOUBLE","longitude":"DOUBLE"}' AS
WITH asked AS (
  SELECT zip_code, turn FROM (SELECT unnest($body.zip_codes) AS zip_code, generate_subscripts($body.zip_codes, 1) AS turn)
  UNION ALL SELECT zip_code, NULL FROM zips_of($body.city, $body.state) SEMI JOIN (FROM static_zips WHERE homes.total IS DISTINCT FROM 0) USING (zip_code)
    WHERE $body.zip_codes IS NULL
), counted AS (
  SELECT zip_code, turn, coalesce(z.post_city, z.place) AS city, z.state, coalesce(z.homes.total, 0)::INTEGER AS homes, r.home_value,
    static_miles($body.latitude, $body.longitude, z.latitude, z.longitude) AS miles
  FROM asked JOIN static_zips z USING (zip_code) LEFT JOIN zip_rents r USING (zip_code)
)
SELECT zip_code, city, state, homes FROM counted ORDER BY miles, turn, abs(home_value - median(home_value) OVER ()), zip_code;

-- Where the middles of some ZIP codes, or of a city's, lie, and how many homes the Census Bureau counts there.
CREATE OR REPLACE ROUTE places_extent POST '/extent' GROUP places BODY TYPE '{"zip_codes":["VARCHAR"],"city":"VARCHAR","state":"VARCHAR"}' AS
SELECT min(latitude) - 0.02 AS south, min(longitude) - 0.02 AS west, max(latitude) + 0.02 AS north, max(longitude) + 0.02 AS east,
  coalesce(sum(homes.total), 0)::INTEGER AS addresses
FROM static_zips WHERE CASE WHEN $body.zip_codes IS NOT NULL THEN list_contains($body.zip_codes, zip_code) ELSE zip_code
  IN (SELECT zip_code FROM zips_of($body.city, $body.state)) END;

-- What owning and renting typically cost in some ZIP codes, or in a city's: the middle one of each figure (zip_rents, db/3_homes.sql).
-- The Census Bureau counts a tax bill up to 10,001 dollars, insurance up to 4,000 a year and power up to 250 a month. Where half the ZIP
-- codes or more are at such a limit, at_least names the figure: it is that or more. A home's worth past its own limit gives no tax rate.
CREATE OR REPLACE ROUTE places_money POST '/money' GROUP places BODY TYPE '{"zip_codes":["VARCHAR"],"city":"VARCHAR","state":"VARCHAR"}' AS
WITH asked AS (SELECT unnest($body.zip_codes) AS zip_code UNION SELECT zip_code FROM zips_of($body.city, $body.state) WHERE $body.zip_codes IS NULL)
SELECT count(zip_code)::INTEGER AS zips,
  median(coalesce(owning.tax_rate, CASE WHEN z.home_value <= 2000000 THEN living.property_tax / z.home_value END)) AS tax_rate,
  median(owning.insurance) AS insurance, median(owning.power) AS power,
  [median(fair[1]), median(fair[2]), median(fair[3]), median(fair[4]), median(fair[5])] AS fair,
  list_filter([CASE WHEN avg((living.property_tax > 10000)::INTEGER) >= 0.5 THEN 'tax' END, CASE WHEN median(owning.insurance) >= 4000 THEN 'insurance' END,
    CASE WHEN median(owning.power) >= 250 THEN 'power' END], lambda figure: figure IS NOT NULL) AS at_least
FROM zip_rents z SEMI JOIN asked USING (zip_code) LEFT JOIN static_zips USING (zip_code);
