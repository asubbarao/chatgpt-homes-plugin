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

-- The homes on record there that no site lists, each a place of its own. The columns above that are not here are what only a listing says.
CREATE OR REPLACE MACRO unlisted_to_ask(p_table, p_areas, p_squares, p_latitude, p_longitude, p_criteria) AS TABLE
WITH homes AS (FROM unlisted_judged(p_table, p_areas, p_squares, p_latitude, p_longitude)
), verdicts AS (
  SELECT home_id, bool_or(NOT met) AS fails, bool_or(met IS NULL) AS unknown
    FROM (SELECT home_id, home_meets(h, c) AS met FROM homes h CROSS JOIN criteria_read(p_criteria) WHERE must_have) GROUP BY home_id
)
SELECT home_id, NOT coalesce(unknown, false) AS fits_for_sure, status, property_type, address, city, state, zip_code, latitude, longitude, bedrooms, bathrooms,
  sqft, lot_sqft, year_built, last_sold_usd, last_sold_date, round(miles, 2) AS miles_away, once_each(features) AS features, source
FROM homes LEFT JOIN verdicts USING (home_id) WHERE NOT coalesce(fails, false);

-- areas: also the unlisted homes there; without them they are not even named in the statement, which DuckDB would plan all the same.
CREATE OR REPLACE ROUTE homes_save POST '/save' GROUP homes
  BODY TYPE '{"name":"VARCHAR","table":"VARCHAR","areas":[{"city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR"}],"squares":"VARCHAR","status":"VARCHAR",
    "near":{"latitude":"DOUBLE","longitude":"DOUBLE"},"criteria":[{
    "what":"VARCHAR","must_have":"BOOLEAN","least":"DOUBLE","most":"DOUBLE","low":"DOUBLE","high":"DOUBLE","words":["VARCHAR"],"text":"VARCHAR","ask":"INTEGER",
    "latitude":"DOUBLE","longitude":"DOUBLE"}]}' AS
WITH said AS (
  SELECT quoted(kept_table($body.table)) AS homes, quoted(kept_table($body.squares)) AS squares,
    CASE WHEN $body.status IS NULL THEN 'NULL' ELSE quoted($body.status) END AS status,
    CASE WHEN $body.areas IS NOT NULL THEN concat(quoted($body.areas::JSON), '::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[]') END AS areas,
    concat(coalesce($body.near.latitude::VARCHAR, 'NULL::DOUBLE'), ', ', coalesce($body.near.longitude::VARCHAR, 'NULL::DOUBLE'), ', ',
      quoted($body.criteria::JSON), '::JSON::STRUCT(what VARCHAR, must_have BOOLEAN, least DOUBLE, most DOUBLE, low DOUBLE, high DOUBLE, ',
      'words VARCHAR[], text VARCHAR, ask INTEGER, latitude DOUBLE, longitude DOUBLE)[]') AS wanted
)
SELECT (answered(quackapi_selfdispatch(concat('COPY (FROM homes_to_ask(', homes, ', ', squares, ', ', status, ', ', wanted, ')',
  CASE WHEN areas IS NOT NULL THEN concat(' UNION ALL BY NAME FROM unlisted_to_ask(', homes, ', ', areas, ', ', squares, ', ', wanted, ')') END,
  ') TO ', quoted(saved_file($body.name)), ' (FORMAT parquet)')))::JSON->>'$[0].Count')::INTEGER AS homes FROM said;
