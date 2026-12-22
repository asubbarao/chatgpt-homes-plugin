-- Xome city page -> homes columns. One row per listing, 48 on the first page.
-- Data: the page's own data stream. It also carries agent names and phones; they are not read.
CREATE OR REPLACE MACRO xome_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at,
         array_to_string(list_transform(
           regexp_extract_all(body, 'self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)', 1), lambda c: c::JSON->>'$[1]'), '') AS stream
  FROM read_parquet(p_file)
), listings AS (
  SELECT fetched_at, unnest(from_json(regexp_extract(stream,
    '(?s)"prefetchedTraditionalListings":\{"data":\{[^\[]*"items":(\[.*?\]),"hasPreviousPage"', 1), '["JSON"]')) AS l
  FROM pages
), parsed AS (
  SELECT fetched_at, l, regexp_extract(l->>'$.bathroomsText', '(\d+) Full', 1) AS full_baths,
         regexp_extract(l->>'$.bathroomsText', '(\d+) Half', 1) AS half_baths,
         is_share(concat_ws(' ', l->>'$.unstructuredAddress', l->>'$.publicRemarks')) AS share  -- long remarks are elsewhere in the page and not read
  FROM listings WHERE l->>'$.mlsStatusName' = 'Active'
    -- The page gives a type only as a number. Compared with Coldwell Banker's words for the same addresses: 1 is any one home,
    -- 2 a business, 3 land, 4 multi-family.
    AND coalesce(l->>'$.listingTypeID', '') NOT IN ('2', '3')
)
SELECT concat('xome:', l->>'$.listingID') AS home_id, 'xome' AS source,
       concat('https://www.xome.com', l->>'$.listingURL') AS source_url, fetched_at, 'for_sale' AS status,
       'unit' AS listing_level, NULL::VARCHAR AS building_name,
       nullif(regexp_extract(l->>'$.unstructuredAddress', '(?i) unit (\S+)$', 1), '') AS unit,
       l->>'$.unstructuredAddress' AS address, l->>'$.city' AS city, l->>'$.stateOrProvinceCode' AS state, l->>'$.zipCode' AS zip_code,
       (l->>'$.latitude')::DOUBLE AS latitude, (l->>'$.longitude')::DOUBLE AS longitude,
       CASE WHEN l->>'$.listingTypeID' = '4' THEN 'multi-family' END AS property_type,
       (l->>'$.numberBedrooms')::DOUBLE AS bedrooms, bedrooms AS bedrooms_max,
       CASE WHEN full_baths <> '' THEN full_baths::DOUBLE + coalesce(TRY_CAST(half_baths AS DOUBLE), 0) / 2 END AS bathrooms, bathrooms AS bathrooms_max,
       nullif((l->>'$.totalAreaLow')::DOUBLE::INTEGER, 0) AS sqft, nullif((l->>'$.totalAreaHigh')::DOUBLE::INTEGER, 0) AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       CASE WHEN NOT share THEN nullif((l->>'$.listPriceHigh')::DOUBLE::INTEGER, 0) END AS price_usd, price_usd AS price_max_usd,
       'list' AS price_kind, NULL::BOOLEAN AS price_includes_fees,
       l->>'$.listingImages[0].filePath' AS photo_url, CASE WHEN share THEN ['Price is for a share of the home'] END AS features
FROM parsed;

CREATE OR REPLACE MACRO xome_pages(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalPages\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
