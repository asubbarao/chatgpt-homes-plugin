-- Layer 2, landed: what each source said, in one shape per kind of fact. A fetch task only ever writes its own rows
-- (its page, its ZIP code), so tasks never wait for each other. Nothing is merged here; db/3_homes.sql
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
  photo_url VARCHAR, features VARCHAR[],
  from_nearby BOOLEAN,  -- true: the site showed it under the homes asked for, as one from elsewhere; not in the site's total
  facts VARIANT);  -- all the site said about it, as it said it, but for contacts (db/sources/facts.sql); the columns above are read from it
ALTER TABLE listings ADD COLUMN IF NOT EXISTS facts VARIANT;  -- a database made before there was one
ALTER TABLE listings ADD COLUMN IF NOT EXISTS from_nearby BOOLEAN;
DELETE FROM listings WHERE source NOT IN (SELECT source FROM fetch_sources);  -- of a site that is no longer read

-- What a home's own page adds to its listing, for the homes a search has shown: one row per page. plans: the sizes of home it
-- offers, each with how many are free now. db/3_homes.sql fills a listing's gaps from it; the listing's own word always stands.
CREATE TABLE IF NOT EXISTS details (
  source_url VARCHAR PRIMARY KEY, source VARCHAR NOT NULL, read_at TIMESTAMPTZ NOT NULL, address VARCHAR, zip_code VARCHAR, latitude DOUBLE, longitude DOUBLE,
  year_built INTEGER,
  plans STRUCT(bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, sqft_max INTEGER, rent_usd INTEGER, rent_max_usd INTEGER, available INTEGER)[],
  features VARCHAR[], facts VARIANT);
-- units: the single homes free in it, where the page names them, each by the id its site's list gives the same home.
ALTER TABLE details ADD COLUMN IF NOT EXISTS units STRUCT(unit_id VARCHAR, title VARCHAR, bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, rent_usd INTEGER)[];
-- home: what the own page of a home for sale says of it; NULL for a building of rentals.
ALTER TABLE details ADD COLUMN IF NOT EXISTS home STRUCT(bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, lot_sqft INTEGER, property_type VARCHAR,
  stories INTEGER,
  garage_spaces INTEGER, hoa_usd_month INTEGER, tax_usd_year INTEGER, days_on_market INTEGER, listed_on DATE, sale_status VARCHAR);
DELETE FROM details WHERE source NOT IN (SELECT source FROM fetch_sources);

-- Home records, listed or not, one row per address. Filled from db/sources/records.sql, one ZIP code at a time.
CREATE TABLE IF NOT EXISTS records (
  record_id VARCHAR, fetched_at TIMESTAMPTZ, street VARCHAR, unit VARCHAR, city VARCHAR, state VARCHAR, zip_code VARCHAR,
  latitude DOUBLE, longitude DOUBLE, property_type VARCHAR, bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, lot_sqft INTEGER, year_built INTEGER,
  features VARCHAR[], last_sold_usd INTEGER, last_sold_date DATE, address_key VARCHAR, building VARCHAR, city_key VARCHAR);

-- Where an address is, for listings whose site does not say. No location: nobody could place it.
-- `placed_by` says whose point it is: 'records' for a home record's, which stands only until the Census Bureau has answered.
CREATE TABLE IF NOT EXISTS geocodes (asked VARCHAR, latitude DOUBLE, longitude DOUBLE, zip_code VARCHAR, looked_up_at TIMESTAMPTZ, placed_by VARCHAR);
ALTER TABLE geocodes ADD COLUMN IF NOT EXISTS placed_by VARCHAR;

-- What a site said about a reading on its first page: how many homes match, and on how many pages. NULL: it does not say.
CREATE TABLE IF NOT EXISTS site_totals (
  reading VARCHAR PRIMARY KEY, area VARCHAR NOT NULL, source VARCHAR NOT NULL, filters JSON NOT NULL, reported INTEGER, pages INTEGER NOT NULL,
  read_at TIMESTAMPTZ NOT NULL);

-- What is too old to be shown again leaves at each start, so that the file does not keep every city ever asked for. A listing counts for two days
-- (db/3_homes.sql), a home's own page for as long as a listing can lead to it, and a record until its ZIP code is due again, which is after
-- 30 days (db/0_control.sql); the day more is so that none leaves while its task still says it is here.
DELETE FROM listings WHERE fetched_at < now() - INTERVAL 3 DAYS;
DELETE FROM details WHERE read_at < now() - INTERVAL 3 DAYS;
DELETE FROM records WHERE fetched_at < now() - INTERVAL 31 DAYS;
DELETE FROM geocodes WHERE looked_up_at < now() - INTERVAL 31 DAYS;
DELETE FROM site_totals WHERE read_at < now() - INTERVAL 3 DAYS;
-- Which cities were asked for is not kept either. A task of a site that is closed is due in ten years, so those go by when they ended.
DELETE FROM fetch_tasks WHERE state IN ('done', 'failed')
  AND least(due_again, coalesce(finished_at, asked_at) + INTERVAL 31 DAYS) < now() - INTERVAL 3 DAYS;
