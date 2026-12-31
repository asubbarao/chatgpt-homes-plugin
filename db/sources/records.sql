-- Home records: every US home on record, listed or not, with beds, baths, size and year built.
-- Source: RealEstateDataset.com, 140 million homes, CC BY-NC 4.0 (non-commercial, credit required).
-- It is published as one small Parquet file per ZIP code, so a search reads only the ZIP codes it asks
-- about (plugin/src/fetch.ts) and keeps those files whole in data/records/. Nothing nationwide is kept.
-- It has no asking price, no rent and no for-sale status: those come from the listing sites.

-- A city's ZIP codes, from the static layer (db/static), in the order worth reading them.
CREATE OR REPLACE MACRO zips_of(p_city, p_state) AS TABLE
SELECT zip_code FROM (FROM static_city_zips WHERE state = upper(p_state) AND city = city_key(p_city) QUALIFY rank = min(rank) OVER ()) ORDER BY turn;

-- The fields the plugin understands. A file that lacks one gives NULL for it; one with more is no trouble.
CREATE OR REPLACE VIEW record_fields AS
SELECT NULL::VARCHAR AS id, NULL::VARCHAR AS street, NULL::VARCHAR AS unit, NULL::VARCHAR AS city, NULL::VARCHAR AS state, NULL::VARCHAR AS zip,
       NULL::DOUBLE AS lat, NULL::DOUBLE AS lng, NULL::VARCHAR AS property_type, NULL::DOUBLE AS beds, NULL::DOUBLE AS baths, NULL::DOUBLE AS sqft,
         NULL::DOUBLE AS lot_sqft,
       NULL::DOUBLE AS year_built, NULL::BOOLEAN AS garage, NULL::BOOLEAN AS pool, NULL::BOOLEAN AS central_air, NULL::BOOLEAN AS fireplace,
       NULL::BOOLEAN AS waterfront, NULL::BOOLEAN AS basement, NULL::DOUBLE AS last_sold_price, NULL::VARCHAR AS last_sold_date
WHERE false;

-- Transformation of one saved file. One row per address, spelled as db/3_homes.sql spells a listing's, so that the two can meet.
-- The homes of a ZIP code stand on few streets (44,000 on 7,200 in 78660), and spelling a street is what costs: so the house number is
-- set aside, each street is spelled once with a 1 in its place, and the number is put back. A house number that is not plain digits
-- before a letter ('41-08', '1 1/2', '007') can change how the rest is read: such an address is spelled whole. The other columns of a home
-- are read last, by its row in the file, and only for the homes that stay.
CREATE OR REPLACE MACRO record_rows(p_file) AS TABLE
WITH facts AS NOT MATERIALIZED (  -- so that each step below reads only the columns it needs
  FROM record_fields UNION ALL BY NAME FROM read_parquet(p_file, hive_partitioning = false, file_row_number = true)
), addressed AS (
  SELECT file_row_number, id, zip, city, street IS NOT NULL AND zip IS NOT NULL AS has_address, concat_ws(' # ', street, unit) AS spelled,
    CASE WHEN regexp_matches(spelled, '^[1-9][0-9]* +[A-Za-z]') THEN split_part(spelled, ' ', 1) ELSE '' END AS house,
    CASE WHEN house <> '' THEN concat('1', spelled[len(house) + 1:]) ELSE spelled END AS road
  FROM facts WHERE property_type IS DISTINCT FROM 'land'  -- an empty lot is not a home
), roads AS (  -- the key without the 1 that stands in for a house number; building_road: the same without its unit
  SELECT road, whole_key[CASE WHEN numbered THEN 2 ELSE 1 END:] AS road_key,
    regexp_replace(road_key, ' [^ ]+$', ' -') AS building_road
  FROM (SELECT road, numbered, street_key(road) AS whole_key FROM (SELECT DISTINCT road, house <> '' AS numbered FROM addressed WHERE has_address))
), cities AS (SELECT city, city_key(city) AS city_key FROM (SELECT DISTINCT city FROM addressed)
), kept AS (  -- of two records at one address the first by id
  SELECT min({'id': id, 'row': file_row_number}).row AS file_row_number,
    CASE WHEN has_address THEN concat(house, road_key, '|', zip) ELSE id END AS address_key,
    concat(CASE WHEN has_address THEN concat(house, building_road) ELSE id END, '|', zip) AS building
  FROM addressed LEFT JOIN roads USING (road) GROUP BY ALL
)
SELECT fact.id::VARCHAR AS record_id, now() AS fetched_at,
       fact.street::VARCHAR AS street, fact.unit::VARCHAR AS unit, fact.city::VARCHAR AS city, fact.state::VARCHAR AS state,
       fact.zip::VARCHAR AS zip_code, fact.lat::DOUBLE AS latitude, fact.lng::DOUBLE AS longitude,
       -- single-family, condo, townhouse, multi-family, apartment, manufactured, other
       replace(replace(lower(fact.property_type::VARCHAR), '_', '-'), ' ', '-') AS property_type,
       fact.beds::DOUBLE AS bedrooms, nullif(fact.baths::DOUBLE, 0) AS bathrooms, TRY_CAST(fact.sqft AS INTEGER) AS sqft,
       TRY_CAST(fact.lot_sqft AS INTEGER) AS lot_sqft, TRY_CAST(fact.year_built AS INTEGER) AS year_built,
       -- the source marks what a home has and leaves the rest blank, so a blank is unknown, not "no"
       list_filter([CASE WHEN fact.garage::BOOLEAN THEN 'Garage' END, CASE WHEN fact.pool::BOOLEAN THEN 'Pool' END,
                    CASE WHEN fact.central_air::BOOLEAN THEN 'Central air' END, CASE WHEN fact.fireplace::BOOLEAN THEN 'Fireplace' END,
                    CASE WHEN fact.waterfront::BOOLEAN THEN 'Waterfront' END, CASE WHEN fact.basement::BOOLEAN THEN 'Basement' END],
                   lambda f: f IS NOT NULL) AS features,
       TRY_CAST(fact.last_sold_price AS INTEGER) AS last_sold_usd, TRY_CAST(fact.last_sold_date AS DATE) AS last_sold_date,
       kept.address_key, kept.building, cities.city_key
FROM facts fact JOIN kept USING (file_row_number) LEFT JOIN cities ON cities.city IS NOT DISTINCT FROM fact.city;

-- Records landed before the address key was written in parts: the same key as today's, so that they still meet their listings.
UPDATE records SET address_key = concat(street_key(concat_ws(' # ', street, unit)), '|', zip_code), building = concat(building_key(street), '|', zip_code)
WHERE street IS NOT NULL AND zip_code IS NOT NULL AND key_unit(address_key) = '';
-- And before a hyphen in a city's name became a space ('winston salem').
UPDATE records SET city_key = city_key(city) WHERE city_key IS DISTINCT FROM city_key(city);

-- Which ZIP codes' records are here, a row for each city in one: what every page that lands asks, without reading the records for it.
-- The land_records route (db/routes/fetch.sql) keeps it in step.
CREATE OR REPLACE MACRO zips_recorded(p_zip) AS TABLE
SELECT zip_code, state, city_key, count(address_key) AS homes, max(fetched_at) AS fetched_at FROM records WHERE zip_code = p_zip GROUP BY ALL;
CREATE OR REPLACE TABLE record_zips AS SELECT zip_code, state, city_key, count(address_key) AS homes, max(fetched_at) AS fetched_at FROM records GROUP BY ALL;
