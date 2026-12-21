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
         regexp_extract(l->>'$.bathroomsText', '(\d+) Half', 1) AS half_baths
  FROM listings WHERE l->>'$.mlsStatusName' = 'Active'
)
SELECT concat('xome:', l->>'$.listingID') AS home_id, 'xome' AS source,
       concat('https://www.xome.com', l->>'$.listingURL') AS source_url, fetched_at, 'for_sale' AS status,
       'unit' AS listing_level, NULL::VARCHAR AS building_name,
       nullif(regexp_extract(l->>'$.unstructuredAddress', '(?i) unit (\S+)$', 1), '') AS unit,
       l->>'$.unstructuredAddress' AS address, l->>'$.city' AS city, l->>'$.stateOrProvinceCode' AS state, l->>'$.zipCode' AS zip_code,
       (l->>'$.latitude')::DOUBLE AS latitude, (l->>'$.longitude')::DOUBLE AS longitude,
       NULL::VARCHAR AS property_type,  -- only a numeric code, whose meaning the page does not give
       (l->>'$.numberBedrooms')::DOUBLE AS bedrooms, bedrooms AS bedrooms_max,
       CASE WHEN full_baths <> '' THEN full_baths::DOUBLE + coalesce(TRY_CAST(half_baths AS DOUBLE), 0) / 2 END AS bathrooms, bathrooms AS bathrooms_max,
       nullif((l->>'$.totalAreaLow')::DOUBLE::INTEGER, 0) AS sqft, nullif((l->>'$.totalAreaHigh')::DOUBLE::INTEGER, 0) AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       nullif((l->>'$.listPriceHigh')::DOUBLE::INTEGER, 0) AS price_usd, price_usd AS price_max_usd,
       'list' AS price_kind, NULL::BOOLEAN AS price_includes_fees,
       l->>'$.listingImages[0].filePath' AS photo_url, NULL::VARCHAR[] AS features
FROM parsed;

CREATE OR REPLACE MACRO xome_pages(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalPages\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
