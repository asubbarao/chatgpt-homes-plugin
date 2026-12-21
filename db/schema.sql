-- The one table every route reads. Ingestion (db/ingest/*.sql, not written yet) fills it from each source;
-- a source that does not know a fact leaves it NULL, never 0 or ''.
CREATE TABLE IF NOT EXISTS homes (
    home_id        VARCHAR PRIMARY KEY,      -- '<source>:<source id>', stable across refreshes
    source         VARCHAR NOT NULL,         -- 'opa' | 'usa_structures' | 'rentcast' ...
    source_url     VARCHAR,                  -- the public record or listing this row came from
    fetched_at     TIMESTAMPTZ NOT NULL,
    status         VARCHAR,                  -- 'for_sale' | 'for_rent' | 'record' (off market)
    address        VARCHAR, city VARCHAR, state VARCHAR, zip_code VARCHAR,
    latitude       DOUBLE,  longitude DOUBLE,
    property_type  VARCHAR,                  -- 'single-family' | 'condo' | 'townhouse' | 'multi-family' | 'apartment'
    bedrooms       DOUBLE,  bathrooms DOUBLE,
    sqft           INTEGER, lot_sqft INTEGER, year_built INTEGER,
    price_usd      BIGINT,                   -- list price, monthly rent or assessed value...
    price_kind     VARCHAR,                  -- ...and which one: 'list' | 'rent_monthly' | 'assessed'
    features       VARCHAR[]                 -- 'garage', 'central air', 'fireplace', ...
);
