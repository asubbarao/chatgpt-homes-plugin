-- Home records: every US home on record, listed or not, with beds, baths, size and year built.
-- Source: RealEstateDataset.com, 140 million homes, CC BY-NC 4.0 (non-commercial, credit required).
-- It is published as one small Parquet file per ZIP code and per county, so a search reads only the
-- area asked about (plugin/src/loader.ts) and lands the rows whole in `landed`. Nothing nationwide is kept.
-- It has no asking price, no rent and no for-sale status: those come from the listing sites.

-- Which counties a city lies in, from the Census Bureau's list of places. Filled on the first city search.
CREATE TABLE IF NOT EXISTS city_counties (state VARCHAR, city VARCHAR, county_fips VARCHAR);

-- Transformation: the fields the plugin understands, from whatever the source sent.
CREATE OR REPLACE VIEW landed_records AS
SELECT fact.id::VARCHAR AS record_id, area, fetched_at,
       fact.street::VARCHAR AS street, fact.unit::VARCHAR AS unit, fact.city::VARCHAR AS city, fact.state::VARCHAR AS state,
       fact.zip::VARCHAR AS zip_code, fact.lat::DOUBLE AS latitude, fact.lng::DOUBLE AS longitude,
       replace(replace(lower(fact.property_type::VARCHAR), '_', '-'), ' ', '-') AS property_type,
       fact.beds::DOUBLE AS bedrooms, fact.baths::DOUBLE AS bathrooms, fact.sqft::INTEGER AS sqft,
       fact.lot_sqft::INTEGER AS lot_sqft, fact.year_built::INTEGER AS year_built,
       -- the source marks what a home has and leaves the rest blank, so a blank is unknown, not "no"
       list_filter([CASE WHEN fact.garage::BOOLEAN THEN 'Garage' END, CASE WHEN fact.pool::BOOLEAN THEN 'Pool' END,
                    CASE WHEN fact.central_air::BOOLEAN THEN 'Central air' END, CASE WHEN fact.fireplace::BOOLEAN THEN 'Fireplace' END,
                    CASE WHEN fact.waterfront::BOOLEAN THEN 'Waterfront' END, CASE WHEN fact.basement::BOOLEAN THEN 'Basement' END],
                   lambda f: f IS NOT NULL) AS features,
       fact.last_sold_price::INTEGER AS last_sold_usd, fact.last_sold_date::DATE AS last_sold_date,
       -- the same spelling of an address that db/3_places.sql gives a listing, so the two can meet
       CASE WHEN street IS NULL OR zip_code IS NULL THEN record_id ELSE concat(street_key(concat_ws(' ', street, unit)), '|', zip_code) END AS address_key
FROM landed WHERE source = 'realestatedataset';

-- The transformed rows, kept so that a search does not redo the work. Filled one area at a time as it lands.
CREATE TABLE IF NOT EXISTS records AS FROM landed_records LIMIT 0;
