-- The homes of a search as a table for ChatGPT's own SQL. This process works out which homes fit and writes them to a file; the question
-- is run over that file by the other process (db/routes/sql.sql), so it can neither wait for a search nor harm one.
-- Needs db/routes/homes.sql and db/routes/on_map.sql.

-- One row for each place that fits, from the listing with the lowest price that is no doubtful one, as on the map. What the listing does
-- not say is NULL. The words for each column are HOMES_COLUMNS in plugin/src/query.ts.
-- p_areas: also the homes on record there that no site lists, each a place of its own.
CREATE OR REPLACE MACRO homes_to_ask(p_table, p_areas, p_squares, p_status, p_latitude, p_longitude, p_criteria) AS TABLE
WITH best AS (
  SELECT arg_min(home_id, {'noted': price_note IS NOT NULL, 'price': coalesce(price_usd, 1e12), 'id': home_id}) AS home_id, bool_or(sure) AS fits_for_sure
  FROM homes_that_fit(p_table, p_squares, p_status, p_latitude, p_longitude, p_criteria) GROUP BY place_id
), on_record AS (FROM unlisted_judged(p_table, p_areas, p_squares, p_latitude, p_longitude)
), verdicts AS (
  SELECT home_id, bool_or(NOT met) AS fails, bool_or(met IS NULL) AS unknown
    FROM (SELECT home_id, home_meets(h, c) AS met FROM on_record h CROSS JOIN criteria_read(p_criteria) WHERE must_have) GROUP BY home_id
), homes AS (
  FROM (FROM query_table(p_table) SEMI JOIN best USING (home_id)) JOIN best USING (home_id)
  UNION ALL BY NAME
  SELECT on_record.* EXCLUDE (nearby, map_known, miles, own_street, known_of_it, fair), NOT coalesce(unknown, false) AS fits_for_sure
    FROM on_record LEFT JOIN verdicts USING (home_id) WHERE NOT coalesce(fails, false)
)
SELECT home_id, fits_for_sure, status, property_type, address, city, state, zip_code, latitude, longitude, price_usd,
  round(CASE WHEN price_note IS NULL AND coalesce(price_max_usd, price_usd) = price_usd THEN price_usd / nullif(sqft, 0) END, 2) AS usd_per_sqft,
  price_max_usd, price_note, bedrooms, bathrooms, sqft, lot_sqft, year_built, sale.hoa_usd_month AS hoa_usd_month, sale.tax_usd_year AS tax_usd_year,
  sale.days_on_market AS days_on_market, last_sold_usd, last_sold_date,
  as_rental(status, price_kind, price_usd, price_note, bedrooms, property_type, r.fair).yield_percent AS rent_yield_percent,
  round(miles_between(latitude, longitude, p_latitude, p_longitude), 2) AS miles_away, once_each(features) AS features, source, source_url
FROM homes LEFT JOIN zip_rents r USING (zip_code);

CREATE OR REPLACE ROUTE homes_save POST '/save' GROUP homes
  BODY TYPE '{"name":"VARCHAR","table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"squares":"VARCHAR","status":"VARCHAR",
    "near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{
    "what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}]}' AS
SELECT (answered(quackapi_selfdispatch(concat('COPY (FROM homes_to_ask(', quoted(kept_table($body.table)), ', ',
  CASE WHEN $body.areas IS NULL THEN 'NULL' ELSE quoted($body.areas::JSON) END, '::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[], ',
    quoted(kept_table($body.squares)), ', ',
  CASE WHEN $body.status IS NULL THEN 'NULL' ELSE quoted($body.status) END, ', ', coalesce($body.near.latitude::VARCHAR, 'NULL::DOUBLE'), ', ',
  coalesce($body.near.longitude::VARCHAR, 'NULL::DOUBLE'), ', ', quoted($body.criteria::JSON),
  '::JSON::STRUCT(what VARCHAR, must_have BOOLEAN, least DOUBLE, most DOUBLE, low DOUBLE, high DOUBLE, words VARCHAR[], text VARCHAR, ask INTEGER, ',
  'latitude DOUBLE, longitude DOUBLE)[])) TO ', quoted(saved_file($body.name)), ' (FORMAT parquet)')))::JSON->>'$[0].Count')::INTEGER AS homes;
