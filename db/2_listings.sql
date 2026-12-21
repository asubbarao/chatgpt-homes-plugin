-- Layer 2, clean: every site's listings in one table with the same columns, one row per listing per site.
-- NULL means the site did not tell us. fetched_at says how recent the row is. Goes online for nothing.
CREATE TABLE IF NOT EXISTS listings (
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

-- Parse one site's recent pages with its view in db/sources/. Dispatched on its own: when a site changes
-- its page and the view fails, that site keeps the listings it had and the others still update.
CREATE OR REPLACE MACRO refresh_source(p_source) AS dispatch(concat(
  'MERGE INTO listings USING (FROM ', p_source, '_homes QUALIFY row_number() OVER (PARTITION BY home_id ORDER BY fetched_at DESC) = 1) page USING (home_id) ',
  'WHEN MATCHED THEN UPDATE BY NAME WHEN NOT MATCHED THEN INSERT BY NAME'));
