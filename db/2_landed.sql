-- Layer 2, landed: what each source said, in one shape per kind of fact. A fetch task only ever writes its own rows
-- (its page, its ZIP code, its map tile), so tasks never wait for each other. Nothing is merged here; db/3_homes.sql
-- does that when somebody searches. Goes online for nothing.

-- Every site's listings, one row per listing per page. NULL means the site did not tell us.
CREATE TABLE IF NOT EXISTS listings (
  page VARCHAR NOT NULL,  -- the address of the page it was read from
  home_id VARCHAR NOT NULL, source VARCHAR NOT NULL, source_url VARCHAR NOT NULL, fetched_at TIMESTAMPTZ NOT NULL,
  status VARCHAR CHECK (status IN ('for_rent', 'for_sale')),
  listing_level VARCHAR CHECK (listing_level IN ('unit', 'building')),  -- building: the _max columns make a range
  building_name VARCHAR, unit VARCHAR, address VARCHAR, city VARCHAR, state VARCHAR, zip_code VARCHAR,
  latitude DOUBLE, longitude DOUBLE, property_type VARCHAR,
  bedrooms DOUBLE, bedrooms_max DOUBLE, bathrooms DOUBLE, bathrooms_max DOUBLE,  -- 0 bedrooms is a studio
  sqft INTEGER, sqft_max INTEGER, lot_sqft INTEGER, year_built INTEGER,
  price_usd INTEGER, price_max_usd INTEGER, price_kind VARCHAR CHECK (price_kind IN ('list', 'rent_monthly')),
  price_includes_fees BOOLEAN,  -- true: rent plus required monthly fees; false: base rent
  photo_url VARCHAR, features VARCHAR[]);

-- Home records, listed or not, one row per address. Filled from db/sources/records.sql, one ZIP code at a time.
CREATE TABLE IF NOT EXISTS records (
  record_id VARCHAR, fetched_at TIMESTAMPTZ, street VARCHAR, unit VARCHAR, city VARCHAR, state VARCHAR, zip_code VARCHAR,
  latitude DOUBLE, longitude DOUBLE, property_type VARCHAR, bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, lot_sqft INTEGER, year_built INTEGER,
  features VARCHAR[], last_sold_usd INTEGER, last_sold_date DATE, address_key VARCHAR, building VARCHAR, city_key VARCHAR);

-- Where an address is, for listings whose site does not say. No location: nobody could place it.
CREATE TABLE IF NOT EXISTS geocodes (asked VARCHAR, latitude DOUBLE, longitude DOUBLE, zip_code VARCHAR, looked_up_at TIMESTAMPTZ);

-- Schools, stations, parks, groceries and hospitals, by map tile, and the tiles that are here.
CREATE TABLE IF NOT EXISTS points (x INTEGER, y INTEGER, kind VARCHAR, name VARCHAR, latitude DOUBLE, longitude DOUBLE);
CREATE TABLE IF NOT EXISTS map_tiles (x INTEGER, y INTEGER, loaded_at TIMESTAMPTZ);
