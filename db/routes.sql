-- The data service's HTTP surface: QuackAPI routes over `homes`. The TypeScript MCP server is the only caller,
-- over loopback. Run after db/schema.sql:  LOAD quackapi;  .read db/routes.sql;  SELECT * FROM quackapi_serve(8000);
-- Every filter is optional: a NULL parameter does not filter. There is no exec route.
-- Not yet run against QuackAPI (its extension could not be downloaded where this was written); the handler
-- SELECTs were prepared and executed on DuckDB 2.0.1 with the same $parameters.

-- GET /coverage: what the data can answer, so the model can say so instead of returning nothing.
CREATE OR REPLACE ROUTE coverage GET '/coverage' AS
SELECT state, city, source, status, count(*) AS homes, max(fetched_at) AS freshest
FROM homes GROUP BY ALL ORDER BY homes DESC;

-- GET /homes: search. bbox = 'west,south,east,north' for the map view; features = comma-separated, all required.
CREATE OR REPLACE ROUTE search_homes GET '/homes'
  PARAM city VARCHAR DEFAULT NULL          PARAM state VARCHAR DEFAULT NULL
  PARAM zip_code VARCHAR DEFAULT NULL      PARAM bbox VARCHAR DEFAULT NULL
  PARAM status VARCHAR DEFAULT NULL        PARAM property_type VARCHAR DEFAULT NULL
  PARAM min_bedrooms DOUBLE DEFAULT NULL   PARAM min_bathrooms DOUBLE DEFAULT NULL
  PARAM min_sqft INTEGER DEFAULT NULL      PARAM min_year_built INTEGER DEFAULT NULL
  PARAM min_price_usd BIGINT DEFAULT NULL  PARAM max_price_usd BIGINT DEFAULT NULL
  PARAM features VARCHAR DEFAULT NULL
  PARAM sort VARCHAR DEFAULT 'price_asc'
  PARAM limit INTEGER DEFAULT 12 GE 1 LE 50
  PARAM offset INTEGER DEFAULT 0 GE 0
  AS
WITH asked AS (
    SELECT string_split($bbox::VARCHAR, ',')::DOUBLE[] AS box,
           coalesce(string_split($features::VARCHAR, ','), []) AS wanted
), matched AS (
    SELECT homes.*, count(*) OVER () AS total_matches
    FROM homes, asked
    WHERE ($city::VARCHAR IS NULL OR lower(city) = lower($city::VARCHAR))
      AND ($state::VARCHAR IS NULL OR state = upper($state::VARCHAR))
      AND ($zip_code::VARCHAR IS NULL OR zip_code = $zip_code::VARCHAR)
      AND (box IS NULL OR (longitude BETWEEN box[1] AND box[3] AND latitude BETWEEN box[2] AND box[4]))
      AND ($status::VARCHAR IS NULL OR status = $status::VARCHAR)
      AND ($property_type::VARCHAR IS NULL OR property_type = $property_type::VARCHAR)
      AND ($min_bedrooms::DOUBLE IS NULL OR bedrooms >= $min_bedrooms::DOUBLE)
      AND ($min_bathrooms::DOUBLE IS NULL OR bathrooms >= $min_bathrooms::DOUBLE)
      AND ($min_sqft::INTEGER IS NULL OR sqft >= $min_sqft::INTEGER)
      AND ($min_year_built::INTEGER IS NULL OR year_built >= $min_year_built::INTEGER)
      AND ($min_price_usd::BIGINT IS NULL OR price_usd >= $min_price_usd::BIGINT)
      AND ($max_price_usd::BIGINT IS NULL OR price_usd <= $max_price_usd::BIGINT)
      AND list_has_all(coalesce(homes.features, []), wanted)
)
SELECT * FROM matched
ORDER BY CASE $sort::VARCHAR WHEN 'price_asc' THEN price_usd WHEN 'price_desc' THEN -price_usd
              WHEN 'sqft_desc' THEN -sqft WHEN 'newest' THEN -year_built END NULLS LAST, home_id
LIMIT $limit::INTEGER OFFSET $offset::INTEGER;

-- GET /homes/compare?ids=a,b,c: the listed homes, in the order asked. Declared before /homes/:id.
CREATE OR REPLACE ROUTE compare_homes GET '/homes/compare'
  PARAM ids VARCHAR MIN_LENGTH 1
  AS
SELECT homes.* FROM unnest(string_split($ids::VARCHAR, ',')) WITH ORDINALITY AS asked(home_id, position)
JOIN homes USING (home_id) ORDER BY position;

-- GET /homes/:id: one home.
CREATE OR REPLACE ROUTE get_home GET '/homes/:id' AS
SELECT * FROM homes WHERE home_id = $id::VARCHAR;

-- GET /areas/:zip_code: what the homes on file look like in one ZIP, for "is this a fair price" follow-ups.
CREATE OR REPLACE ROUTE area_summary GET '/areas/:zip_code' AS
SELECT zip_code, status, price_kind, count(*) AS homes, median(price_usd) AS median_price_usd,
       median(sqft) AS median_sqft, median(price_usd / nullif(sqft, 0)) AS median_price_per_sqft,
       min(year_built) AS oldest_year_built, max(year_built) AS newest_year_built
FROM homes WHERE zip_code = $zip_code::VARCHAR GROUP BY ALL ORDER BY homes DESC;
