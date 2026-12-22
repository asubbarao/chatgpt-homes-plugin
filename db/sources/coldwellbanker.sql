-- Coldwell Banker city page -> homes columns. One row per listing, 32 on the first page.
-- Data: the page's own __NEXT_DATA__ object. Some coming-soon homes carry no price, on the page either.
-- Every listing links to its own page; the brokerage and agent fields are not read.
CREATE OR REPLACE MACRO coldwellbanker_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, regexp_extract(body, '(?s)<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', 1) AS state
  FROM read_parquet(p_file)
), listings AS (
  SELECT fetched_at, unnest(from_json(json_extract(state, '$.props.pageProps.propertiesData.properties'), '["JSON"]')) AS l
  FROM pages WHERE state <> ''
), parsed AS (
  SELECT fetched_at, l, regexp_extract(l->>'$.propertyAddress', '^(.*), ([^,]+), ([A-Z]{2}) (\d{5})', ['address', 'city', 'state', 'zip_code']) AS a
  FROM listings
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
       l->>'$.photos[0].mediaUrl' AS photo_url, NULL::VARCHAR[] AS features
FROM parsed WHERE l->>'$.propertyTypeValue' IS DISTINCT FROM 'Land';  -- an empty lot is not a home

-- 32 to a page.
CREATE OR REPLACE MACRO coldwellbanker_pages(p_file) AS (
  SELECT ceil(TRY_CAST(regexp_extract(body, '"propertiesData":\{"total":(\d+)', 1) AS INTEGER) / 32)::INTEGER FROM read_parquet(p_file));
