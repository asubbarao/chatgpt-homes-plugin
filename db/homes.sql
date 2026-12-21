-- Bring the homes table up to date with the saved pages. Goes online for nothing.
-- Needs db/setup.sql, db/web.sql and db/raw_pages.sql. NULL means the site did not tell us.
CREATE TABLE IF NOT EXISTS homes (
  home_id VARCHAR PRIMARY KEY, source VARCHAR NOT NULL, source_url VARCHAR NOT NULL, fetched_at TIMESTAMPTZ NOT NULL,
  status VARCHAR CHECK (status IN ('for_rent', 'for_sale')),
  listing_level VARCHAR CHECK (listing_level IN ('unit', 'building')),  -- building: the _max columns make a range
  building_name VARCHAR, unit VARCHAR, address VARCHAR, city VARCHAR, state VARCHAR, zip_code VARCHAR,
  latitude DOUBLE, longitude DOUBLE, property_type VARCHAR,
  bedrooms DOUBLE, bedrooms_max DOUBLE, bathrooms DOUBLE, bathrooms_max DOUBLE,  -- 0 bedrooms is a studio
  sqft INTEGER, sqft_max INTEGER, lot_sqft INTEGER, year_built INTEGER,
  price_usd INTEGER, price_max_usd INTEGER, price_kind VARCHAR CHECK (price_kind IN ('list', 'rent_monthly')),
  price_includes_fees BOOLEAN,  -- true: rent plus required monthly fees; false: base rent
  photo_url VARCHAR, features VARCHAR[]);

-- One statement per site, each dispatched on its own: when a site changes its page and its view
-- fails, that site keeps the homes it had and the others still update.
CREATE OR REPLACE MACRO refresh_source(p_source) AS dispatch(concat(
  'MERGE INTO homes USING (FROM ', p_source, '_homes QUALIFY row_number() OVER (PARTITION BY home_id ORDER BY fetched_at DESC) = 1) page USING (home_id) ',
  'WHEN MATCHED THEN UPDATE BY NAME WHEN NOT MATCHED THEN INSERT BY NAME ',
  'WHEN NOT MATCHED BY SOURCE AND homes.source = ', sql_text(p_source), ' THEN DELETE'));

CREATE OR REPLACE TEMP TABLE refreshed AS
SELECT source, refresh_source(source).error AS error FROM (VALUES ('zumper'), ('apartmentlist')) sites(source);
