-- Home records: every US home on record, listed or not, with beds, baths, size and year built.
-- Source: RealEstateDataset.com, 140 million homes, CC BY-NC 4.0 (non-commercial, credit required).
-- It is published as one small Parquet file per ZIP code and per county, so a search reads only the
-- area asked about (plugin/src/loader.ts) and lands the rows whole in `landed`. Nothing nationwide is kept.
-- It has no asking price, no rent and no for-sale status: those come from the listing sites.

-- Which counties a city lies in, from the Census Bureau's list of places. Filled on the first city search.
-- rank 1: cities and other places; rank 2: towns, townships and New York's boroughs, asked only when no place has the name.
CREATE TABLE IF NOT EXISTS city_counties (state VARCHAR, city VARCHAR, county_fips VARCHAR, rank INTEGER);

-- 'St. Louis' and 'Saint Louis' are both 'st louis'.
CREATE OR REPLACE MACRO city_key(name) AS trim(regexp_replace(regexp_replace(lower(name), '[.'']', '', 'g'), '^saint ', 'st '));
-- The everyday names of a Census place: 'Boise City city' is 'boise city' and 'boise', 'Nashville-Davidson
-- metropolitan government (balance)' is 'nashville-davidson' and 'nashville'.
CREATE OR REPLACE MACRO census_names(name) AS list_distinct(list_transform([
    regexp_replace(regexp_replace(name, ' \(balance\)$', ''), ' (city and borough|(metropolitan|metro|consolidated|unified) government|urban county|[a-z]+|CDP|County)$', ''),
    regexp_replace(name, ' City city$', ''),
    CASE WHEN regexp_matches(name, ' government| urban county') THEN regexp_extract(name, '^[^-/]+') ELSE name END,
    regexp_replace(name, '^Urban (.*) CDP$', '\1'),
    regexp_replace(name, '^.*\((.*)\) city$', '\1')], lambda n: city_key(n)));

-- Transformation: the fields the plugin understands, from whatever the source sent.
CREATE OR REPLACE VIEW landed_records AS
SELECT fact.id::VARCHAR AS record_id, area, fetched_at,
       fact.street::VARCHAR AS street, fact.unit::VARCHAR AS unit, fact.city::VARCHAR AS city, fact.state::VARCHAR AS state,
       fact.zip::VARCHAR AS zip_code, fact.lat::DOUBLE AS latitude, fact.lng::DOUBLE AS longitude,
       replace(replace(lower(fact.property_type::VARCHAR), '_', '-'), ' ', '-') AS property_type,  -- single-family, condo, townhouse, multi-family, apartment, manufactured, other
       fact.beds::DOUBLE AS bedrooms, fact.baths::DOUBLE AS bathrooms, TRY_CAST(fact.sqft::VARCHAR AS INTEGER) AS sqft,
       TRY_CAST(fact.lot_sqft::VARCHAR AS INTEGER) AS lot_sqft, fact.year_built::INTEGER AS year_built,
       -- the source marks what a home has and leaves the rest blank, so a blank is unknown, not "no"
       list_filter([CASE WHEN fact.garage::BOOLEAN THEN 'Garage' END, CASE WHEN fact.pool::BOOLEAN THEN 'Pool' END,
                    CASE WHEN fact.central_air::BOOLEAN THEN 'Central air' END, CASE WHEN fact.fireplace::BOOLEAN THEN 'Fireplace' END,
                    CASE WHEN fact.waterfront::BOOLEAN THEN 'Waterfront' END, CASE WHEN fact.basement::BOOLEAN THEN 'Basement' END],
                   lambda f: f IS NOT NULL) AS features,
       TRY_CAST(fact.last_sold_price::VARCHAR AS INTEGER) AS last_sold_usd, TRY_CAST(fact.last_sold_date::VARCHAR AS DATE) AS last_sold_date,
       -- the same spelling of an address that db/3_places.sql gives a listing, so the two can meet
       CASE WHEN street IS NULL OR zip_code IS NULL THEN record_id ELSE concat(street_key(concat_ws(' ', street, unit)), '|', zip_code) END AS address_key
FROM landed WHERE source = 'realestatedataset' AND fact.property_type::VARCHAR IS DISTINCT FROM 'land';  -- an empty lot is not a home

-- The transformed rows, kept so that a search does not redo the work. Filled one area at a time as it lands.
CREATE TABLE IF NOT EXISTS records AS FROM landed_records LIMIT 0;
