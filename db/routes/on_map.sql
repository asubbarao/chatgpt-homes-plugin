-- Every home that fits, for the map of a list that shows only the best of them. Needs db/routes/homes.sql.
-- shown: the homes on the list, which have marks of their own. The other places that fit are in spots, each place once however many
-- sites list it: where, how many, the lowest price that is a home's own, and the homes, cheapest first. Places at one point (a building's)
-- are one spot. Past 1,500 places a spot is a square of about half a mile, so that all of a city still fits in one answer.
-- unplaced: how many more fit whose place nobody gives. tries: criteria not asked for yet; left_by says how many would still fit with each.
CREATE OR REPLACE ROUTE homes_on_map POST '/on_map' GROUP homes
  BODY TYPE '{"table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR","near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{"what":"VARCHAR",
    "must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}],"tries":[{"what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE",
    "high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER","latitude":"DOUBLE","longitude":"DOUBLE"}],"shown":["VARCHAR"]}' AS
WITH musts AS MATERIALIZED (FROM criteria_read($body.criteria) WHERE must_have
), streets AS (  -- the address as a key, if a street was asked for
  SELECT address, street_key(address) AS own_street
    FROM (SELECT DISTINCT address FROM query_table($body.table) WHERE (SELECT bool_or(c.what = 'street') FROM musts))
), homes AS MATERIALIZED (  -- what home_meets asks of a home, as in homes_rank
  SELECT home_id, place_id, listing_level, price_kind, price_usd, price_max_usd, price_note, unit_prices, bedrooms, bedrooms_max, bathrooms, bathrooms_max,
    sqft, sqft_max, year_built, lot_sqft, property_type, has, sale, latitude, longitude, own_street, nearby, map_known, r.fair,
    miles_between(latitude, longitude, $body.near.latitude, $body.near.longitude) AS miles
  FROM homes_with_nearest($body.table, $body.squares) LEFT JOIN streets USING (address) LEFT JOIN zip_rents r USING (zip_code)
  WHERE coalesce(status = $body.status, true)
), failed AS (SELECT DISTINCT home_id FROM homes h CROSS JOIN musts WHERE NOT home_meets(h, c)
), fits AS MATERIALIZED (FROM homes ANTI JOIN failed USING (home_id)
), places AS MATERIALIZED (  -- of a place several sites list, the listing with the lowest price that is no doubtful one
  SELECT place_id, arg_min({'id': home_id, 'latitude': latitude, 'longitude': longitude},
      {'noted': price_note IS NOT NULL, 'price': coalesce(price_usd, 1e12), 'id': home_id}) AS best,
    min(price_usd) FILTER (price_note IS NULL) AS price, bool_or(list_contains($body.shown, home_id)) AS on_list
  FROM fits GROUP BY place_id
), others AS MATERIALIZED (
  SELECT best.id AS id, best.latitude AS latitude, best.longitude AS longitude, price, count(place_id) OVER () > 1500 AS crowded
  FROM places WHERE NOT on_list AND best.latitude IS NOT NULL AND best.longitude IS NOT NULL
), spots AS (
  SELECT round(avg(latitude), 5) AS latitude, round(avg(longitude), 5) AS longitude, count(id)::INTEGER AS homes, min(price)::INTEGER AS price,
    list(id ORDER BY price NULLS LAST, id)[:50] AS ids
  FROM others GROUP BY round(latitude, CASE WHEN crowded THEN 2 ELSE 5 END), round(longitude, CASE WHEN crowded THEN 2 ELSE 5 END)
), left_by AS (
  SELECT n, count(DISTINCT place_id)::INTEGER AS homes FROM (SELECT n, place_id, home_meets(h, c) AS met FROM fits h CROSS JOIN criteria_read($body.tries))
  WHERE met IS DISTINCT FROM false GROUP BY n
)
SELECT (SELECT count(place_id) FROM places)::INTEGER AS total,
  (SELECT count(place_id) FROM places WHERE NOT on_list AND coalesce(best.latitude, best.longitude) IS NULL)::INTEGER AS unplaced,
  (SELECT coalesce(list(s ORDER BY homes DESC, latitude, longitude), []) FROM spots s) AS spots,
  (SELECT coalesce(list({'criterion': n, 'homes': homes} ORDER BY n), []) FROM left_by) AS left_by;
