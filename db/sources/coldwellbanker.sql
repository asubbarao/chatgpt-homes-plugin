-- Coldwell Banker city page -> homes columns. One row per listing, 32 on the first page.
-- Data: the page's own __NEXT_DATA__ object. Some coming-soon homes carry no price, on the page either.
-- Every listing links to its own page; brokerage and agent fields are never landed.
CREATE OR REPLACE MACRO coldwellbanker_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, regexp_extract(body, '(?s)<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', 1) AS state
  FROM read_parquet(p_file)
), listings AS (
  SELECT fetched_at, unnest(from_json(json_extract(state, '$.props.pageProps.propertiesData.properties'), '["JSON"]')) AS l
  FROM pages WHERE state <> ''
), landed AS (SELECT fetched_at, without_contacts(l) AS facts FROM listings  -- step one: everything the site says of a listing
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, facts AS l, regexp_extract(l->>'$.propertyAddress', '^(.*), ([^,]+), ([A-Z]{2}) (\d{5})', ['address', 'city', 'state', 'zip_code']) AS a
  FROM landed
)
SELECT concat('coldwellbanker:', l->>'$.listingMasterId') AS home_id, 'coldwellbanker' AS source,
       concat('https://www.coldwellbanker.com', l->>'$.propertyDetailsRoutePath') AS source_url, fetched_at, 'for_sale' AS status,
       'unit' AS listing_level, NULL::VARCHAR AS building_name,
       nullif(regexp_extract(a.address, '#\s*(\S+)$', 1), '') AS unit,  -- only where the site marks it with '#'
       nullif(a.address, '') AS address, nullif(a.city, '') AS city, nullif(a.state, '') AS state, nullif(a.zip_code, '') AS zip_code,
       (l->>'$.gis.latitude')::DOUBLE AS latitude, (l->>'$.gis.longitude')::DOUBLE AS longitude,
       replace(lower(l->>'$.propertyTypeValue'), ' ', '-') AS property_type,  -- single-family, condo, townhouse, multi-family, ...
       (l->>'$.beds')::DOUBLE AS bedrooms, bedrooms AS bedrooms_max,
       (l->>'$.baths')::DOUBLE AS bathrooms, bathrooms AS bathrooms_max,  -- half baths count as one here
       TRY_CAST(replace(l->>'$.squareFeet', ',', '') AS INTEGER) AS sqft, sqft AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       CASE WHEN NOT coalesce((l->>'$.hidePrice')::BOOLEAN, false) AND NOT is_share(a.address)
            THEN nullif(TRY_CAST(regexp_replace(l->>'$.price', '[$,]', '', 'g') AS INTEGER), 0) END AS price_usd,
       price_usd AS price_max_usd, 'list' AS price_kind, NULL::BOOLEAN AS price_includes_fees,
       l->>'$.photos[0].mediaUrl' AS photo_url, NULL::VARCHAR[] AS features, facts::VARIANT AS facts
FROM parsed WHERE l->>'$.propertyTypeValue' IS DISTINCT FROM 'Land';  -- an empty lot is not a home

CREATE OR REPLACE MACRO coldwellbanker_total(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '"propertiesData":\{"total":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO coldwellbanker_pages(p_file) AS (ceil(coldwellbanker_total(p_file) / 32)::INTEGER);  -- 32 to a page

-- What it can be asked for: a ZIP code (instead of the city), price from and to, bedrooms or more, and type. Its own filter
-- panel makes these addresses, the page repeats what it understood, and it gave only such homes on 2026-12-21. Always asked for
-- homes that are for sale now: without a status it adds those under contract, and without a type it adds land.
CREATE OR REPLACE MACRO coldwellbanker_asks(f) AS
  [site_filters(f.zip_code, f.min_price, f.max_price, CASE WHEN f.min_bedrooms > 0 THEN least(f.min_bedrooms, 5) END, NULL,
    CASE WHEN list_has_all(['condo', 'multi-family', 'single-family', 'townhouse'], f.property_types) THEN list_sort(f.property_types) END)];
CREATE OR REPLACE MACRO coldwellbanker_url(p_city, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'sale' THEN
  concat('https://www.coldwellbanker.com/', CASE WHEN f.zip_code IS NULL THEN concat('city/', state_slug(p_state), '/', city_slug(p_city)) ELSE concat('zip/', state_slug(p_state), '/', f.zip_code) END,
    query_string([concat('propertyType=', CASE WHEN f.property_types IS NULL THEN 'SFR,MFR,MFD,TOWNHOUSE,CONDO,COOP,FARM' ELSE array_to_string(list_transform(f.property_types,
        lambda t: CASE t WHEN 'single-family' THEN 'SFR' WHEN 'multi-family' THEN 'MFR' ELSE upper(t) END), ',') END),
      'status=ACTIVE,COMING_SOON', 'minPrice=' || f.min_price, 'maxPrice=' || f.max_price, 'minBedrooms=' || f.min_bedrooms, CASE WHEN p_page > 1 THEN concat('page=', p_page) END])) END;
