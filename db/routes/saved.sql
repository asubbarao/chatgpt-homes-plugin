-- The homes of a search as a table for ChatGPT's own SQL. This process works out which homes fit and writes them to a file; the question
-- is run over that file by the other process (db/routes/sql.sql), so it can neither wait for a search nor harm one.
-- Needs db/routes/homes.sql and db/routes/on_map.sql.

-- One row for each place that fits, from the listing with the lowest price that is no doubtful one, as on the map. What the listing does
-- not say is NULL. The words for each column are HOMES_COLUMNS in plugin/src/query.ts.
CREATE OR REPLACE MACRO homes_to_ask(p_table, p_squares, p_status, p_latitude, p_longitude, p_criteria) AS TABLE
WITH best AS (SELECT home.home_id, home.fair, fits_for_sure FROM (
  SELECT arg_min({'home_id': home_id, 'fair': fair}, {'noted': price_note IS NOT NULL, 'price': coalesce(price_usd, 1e12), 'id': home_id}) AS home,
    bool_or(sure) AS fits_for_sure
  FROM homes_that_fit(p_table, p_squares, p_status, p_latitude, p_longitude, p_criteria) GROUP BY place_id)
)
SELECT home_id, fits_for_sure, status, property_type, address, city, state, zip_code, latitude, longitude, price_usd,
  round(CASE WHEN price_note IS NULL AND coalesce(price_max_usd, price_usd) = price_usd THEN price_usd / nullif(sqft, 0) END, 2) AS usd_per_sqft,
  price_max_usd, price_note, bedrooms, bathrooms, sqft, lot_sqft, year_built, sale.hoa_usd_month AS hoa_usd_month, sale.tax_usd_year AS tax_usd_year,
  sale.days_on_market AS days_on_market, last_sold_usd, last_sold_date,
  as_rental(status, price_kind, price_usd, price_note, bedrooms, property_type, fair).yield_percent AS rent_yield_percent,
  round(miles_between(latitude, longitude, p_latitude, p_longitude), 2) AS miles_away, once_each(features) AS features, source, source_url
FROM query_table(p_table) JOIN best USING (home_id);

CREATE OR REPLACE ROUTE homes_save POST '/save' GROUP homes
  BODY TYPE '{"name":"VARCHAR","table":"VARCHAR","squares":"VARCHAR","status":"VARCHAR","near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{
    "what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}]}' AS
SELECT (answered(quackapi_selfdispatch(concat('COPY (FROM homes_to_ask(', quoted(kept_table($body.table)), ', ', quoted(kept_table($body.squares)), ', ',
  coalesce(quoted($body.status), 'NULL'), ', ', coalesce($body.near.latitude::VARCHAR, 'NULL::DOUBLE'), ', ',
  coalesce($body.near.longitude::VARCHAR, 'NULL::DOUBLE'), ', ', quoted($body.criteria::JSON),
  '::JSON::STRUCT(what VARCHAR, must_have BOOLEAN, least DOUBLE, most DOUBLE, low DOUBLE, high DOUBLE, words VARCHAR[], text VARCHAR, ask INTEGER, ',
  'latitude DOUBLE, longitude DOUBLE)[])) TO ', quoted(saved_file($body.name)), ' (FORMAT parquet)')))::JSON->>'$[0].Count')::INTEGER AS homes;
