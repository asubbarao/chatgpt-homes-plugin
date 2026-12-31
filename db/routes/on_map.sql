-- Every home that fits, whether it is shown or not. Needs db/routes/homes.sql. What the macro holds is what home_meets asks of a home, as in homes_rank. sure:
-- all it must have is known to be so,
-- and not only not known to be otherwise. For the two routes that look at all of them, the map's and the one for ChatGPT's SQL (saved.sql).
CREATE OR REPLACE MACRO homes_that_fit(p_table, p_squares, p_status, p_latitude, p_longitude, p_criteria) AS TABLE
WITH streets AS (  -- the address as a key, if a street was asked for
  SELECT address, street_key(address) AS own_street
    FROM (SELECT DISTINCT address FROM query_table(p_table)
      WHERE len(list_filter(p_criteria, lambda c: c.must_have AND c.what = 'street')) > 0)  -- not criteria_read: planned twice, a tenth more
), homes AS (
  SELECT home_id, place_id, listing_level, price_kind, price_usd, price_max_usd, price_note, unit_prices, bedrooms, bedrooms_max, bathrooms, bathrooms_max,
    sqft, sqft_max, year_built, lot_sqft, property_type, has, sale, latitude, longitude, own_street, nearby, map_known, r.fair,
    miles_between(latitude, longitude, p_latitude, p_longitude) AS miles
  FROM homes_with_nearest(p_table, p_squares) LEFT JOIN streets USING (address) LEFT JOIN zip_rents r USING (zip_code)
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
CREATE OR REPLACE ROUTE homes_on_map POST '/on_map' GROUP homes
  BODY TYPE '{"table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR","near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],"tries":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE",
    "high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER","latitude":"DOUBLE","longitude":"DOUBLE"}],"shown":["VARCHAR"]}' AS
WITH fits AS (
  FROM homes_that_fit($body.table, $body.squares, $body.status, $body.near.latitude, $body.near.longitude, $body.criteria)
), places AS (  -- of a place several sites list, the listing with the lowest price that is no doubtful one
  SELECT place_id, arg_min({'id': home_id, 'latitude': latitude, 'longitude': longitude},
      {'noted': price_note IS NOT NULL, 'price': coalesce(price_usd, 1e12), 'id': home_id}) AS best,
    min(price_usd) FILTER (price_note IS NULL) AS price, bool_or(list_contains($body.shown, home_id)) AS on_list
  FROM fits GROUP BY place_id
), marks AS (
  SELECT best.id AS id, best.latitude AS latitude, best.longitude AS longitude, price,
    CASE WHEN on_list THEN 'listed' WHEN best.latitude + best.longitude IS NULL THEN 'unplaced' ELSE 'spot' END AS kind,
    CASE WHEN count(place_id) FILTER (NOT on_list) OVER () > 1500 THEN 2 ELSE 5 END AS digits
  FROM places
), counted AS (
  SELECT kind, round(avg(latitude), 5) AS latitude, round(avg(longitude), 5) AS longitude, count(id)::INTEGER AS homes, min(price)::INTEGER AS price,
    list(id ORDER BY price NULLS LAST, id)[:50] AS ids, NULL AS criterion
  FROM marks GROUP BY kind, round(latitude, digits), round(longitude, digits)
  UNION ALL BY NAME
  SELECT 'try' AS kind, n AS criterion, count(DISTINCT place_id)::INTEGER AS homes
  FROM (SELECT n, place_id, home_meets(h, c) AS met FROM fits h CROSS JOIN criteria_read($body.tries)) WHERE met IS DISTINCT FROM false GROUP BY n
)
SELECT coalesce(sum(homes) FILTER (kind <> 'try'), 0)::INTEGER AS total, coalesce(sum(homes) FILTER (kind = 'unplaced'), 0)::INTEGER AS unplaced,
  coalesce(list({'latitude': latitude, 'longitude': longitude, 'homes': homes, 'price': price, 'ids': ids} ORDER BY homes DESC, latitude, longitude)
    FILTER (kind = 'spot'), []) AS spots,
  coalesce(list({'criterion': criterion, 'homes': homes} ORDER BY criterion) FILTER (kind = 'try'), []) AS left_by
FROM counted;
