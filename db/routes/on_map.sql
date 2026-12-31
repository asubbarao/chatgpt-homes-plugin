-- Every listed home that fits, whether it is shown or not. Needs db/routes/homes.sql. What the macro holds is what home_meets asks of a home, as in
-- homes_rank. sure: all it must have is known to be so, and not only not known to be otherwise. For the two routes that look at all of them, the map's and the
-- one for ChatGPT's SQL (saved.sql).
CREATE OR REPLACE MACRO homes_that_fit(p_table, p_squares, p_status, p_latitude, p_longitude, p_criteria) AS TABLE
WITH homes AS (
  SELECT home_id, place_id, listing_level, price_kind, price_usd, price_max_usd, price_note, unit_prices, bedrooms, bedrooms_max, bathrooms, bathrooms_max,
    sqft, sqft_max, year_built, lot_sqft, property_type, has, sale, latitude, longitude, own_street, nearby, map_known, r.fair,
    miles_between(latitude, longitude, p_latitude, p_longitude) AS miles
  FROM homes_with_nearest(p_table, p_squares) LEFT JOIN zip_rents r USING (zip_code)
  WHERE coalesce(status = p_status, true)
), verdicts AS (
  SELECT home_id, bool_or(NOT met) AS fails, bool_or(met IS NULL) AS unknown
    FROM (SELECT home_id, home_meets(h, c) AS met FROM (SELECT home_id, homes AS h FROM homes) CROSS JOIN criteria_read(p_criteria) WHERE must_have)
      GROUP BY home_id
)
SELECT homes.*, NOT coalesce(unknown, false) AS sure FROM homes LEFT JOIN verdicts USING (home_id) WHERE NOT coalesce(fails, false);

-- Every home that fits, for the map of a list that shows only the best of them.
-- shown: the homes on the list, which have marks of their own. The other places that fit are in spots, each place once however many
-- sites list it: where, how many, the lowest price that is a home's own, and the homes, cheapest first. Places at one point (a building's)
-- are one spot. Past 1,500 places a spot is a square of about half a mile, so that all of a city still fits in one answer.
-- unplaced: how many more fit whose place nobody gives. tries: criteria not asked for yet; left_by says how many would still fit with each.
-- p_fits: the listed ones, a step of the statement that asks; p_unlisted: the ones on record that no site lists, each a place of its own, so only
-- the listed homes are put together. left_by there: the numbers of the tries it would still fit.
CREATE OR REPLACE MACRO marks_on_map(p_fits, p_unlisted, p_tries, p_shown) AS TABLE
WITH places AS (  -- of a place several sites list, the listing with the lowest price that is no doubtful one
  SELECT arg_min({'id': home_id, 'latitude': latitude, 'longitude': longitude},
      {'noted': price_note IS NOT NULL, 'price': coalesce(price_usd, 1e12), 'id': home_id}) AS best,
    min(price_usd) FILTER (price_note IS NULL) AS price, bool_or(list_contains(p_shown, home_id)) AS on_list
  FROM query_table(p_fits) GROUP BY place_id
), marks AS (
  SELECT id, latitude, longitude, price, CASE WHEN on_list THEN 'listed' WHEN latitude + longitude IS NULL THEN 'unplaced' ELSE 'spot' END AS kind,
    CASE WHEN count(id) FILTER (NOT on_list) OVER () > 1500 THEN 2 ELSE 5 END AS digits
  FROM (SELECT best.id AS id, best.latitude AS latitude, best.longitude AS longitude, price, on_list FROM places
    UNION ALL BY NAME SELECT home_id AS id, latitude, longitude, list_contains(p_shown, home_id) AS on_list FROM query_table(p_unlisted))
), counted AS (
  SELECT kind, round(avg(latitude), 5) AS latitude, round(avg(longitude), 5) AS longitude, count(id)::INTEGER AS homes, min(price)::INTEGER AS price,
    list(id ORDER BY price NULLS LAST, id)[:50] AS ids, NULL AS criterion
  FROM marks GROUP BY kind, round(latitude, digits), round(longitude, digits)
), left_with AS (
  SELECT n, sum(homes)::INTEGER AS homes FROM (
    SELECT n, count(DISTINCT place_id) AS homes FROM (
      SELECT n, place_id, home_meets(h, c) AS met FROM query_table(p_fits) h CROSS JOIN criteria_read(p_tries)) WHERE met IS DISTINCT FROM false GROUP BY n
    UNION ALL
    SELECT n, count(n) AS homes FROM (SELECT unnest(left_by) AS n FROM query_table(p_unlisted)) GROUP BY n) GROUP BY n
)
SELECT coalesce(sum(homes), 0)::INTEGER AS total, coalesce(sum(homes) FILTER (kind = 'unplaced'), 0)::INTEGER AS unplaced,
  coalesce(list({'latitude': latitude, 'longitude': longitude, 'homes': homes, 'price': price, 'ids': ids} ORDER BY homes DESC, latitude, longitude)
    FILTER (kind = 'spot'), []) AS spots,
  (SELECT coalesce(list({'criterion': n, 'homes': homes} ORDER BY n), []) FROM left_with) AS left_by
FROM counted;

CREATE OR REPLACE ROUTE homes_on_map POST '/on_map' GROUP homes
  BODY TYPE '{"table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR",
    "near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],"tries":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE",
    "high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER","latitude":"DOUBLE","longitude":"DOUBLE"}],"shown":["VARCHAR"]}' AS
WITH fits AS (
  FROM homes_that_fit($body.table, $body.squares, $body.status, $body.near.latitude, $body.near.longitude, $body.criteria)
), unlisted AS (SELECT NULL::VARCHAR AS home_id, NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::INTEGER[] AS left_by WHERE false)
FROM marks_on_map('fits', 'unlisted', $body.tries, $body.shown);

-- The same with the homes on record in some areas that no site lists. A route of its own: one statement for both was planned whole for either.
CREATE OR REPLACE ROUTE homes_on_map_unlisted POST '/on_map_unlisted' GROUP homes
  BODY TYPE '{"table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"squares":"VARCHAR","status":"VARCHAR",
    "near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],"tries":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE",
    "high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER","latitude":"DOUBLE","longitude":"DOUBLE"}],"shown":["VARCHAR"]}' AS
WITH fits AS (
  FROM homes_that_fit($body.table, $body.squares, $body.status, $body.near.latitude, $body.near.longitude, $body.criteria)
), asks AS (  -- of the unlisted: what must be, what may be asked next, and a row that asks nothing for a search without either
  SELECT 0 AS n, true AS must, c FROM criteria_read($body.criteria) WHERE must_have
  UNION ALL BY NAME SELECT n, false AS must, c FROM criteria_read($body.tries)
  UNION ALL BY NAME SELECT 0 AS n, false AS must
), unlisted AS (  -- left_by: the numbers of the tries it would still fit
  SELECT home_id, latitude, longitude, list(n) FILTER (NOT must AND n > 0 AND met IS DISTINCT FROM false) AS left_by
  FROM (SELECT h.home_id, h.latitude, h.longitude, asks.n, asks.must, home_meets(h, asks.c) AS met
    FROM unlisted_judged($body.table, $body.areas, $body.squares, $body.near.latitude, $body.near.longitude) h CROSS JOIN asks)
  GROUP BY ALL HAVING count(met) FILTER (must AND NOT met) = 0
)
FROM marks_on_map('fits', 'unlisted', $body.tries, $body.shown);
