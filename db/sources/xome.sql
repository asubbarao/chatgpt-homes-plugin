-- Xome city page -> homes columns. One row per listing, 48 on the first page.
-- Data: the page's own data stream. It also carries agent names and phones; they are never landed.
-- Its long remarks are kept only as whether they speak of a share.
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
), landed AS (  -- step one: everything the site says of a listing
  SELECT fetched_at, without_contacts(l) AS facts, is_share(concat_ws(' ', l->>'$.unstructuredAddress', l->>'$.publicRemarks')) AS share
  FROM listings
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, share, facts, facts AS l, regexp_extract(l->>'$.bathroomsText', '(\d+) Full', 1) AS full_baths,
         regexp_extract(l->>'$.bathroomsText', '(\d+) Half', 1) AS half_baths
  FROM landed WHERE l->>'$.mlsStatusName' = 'Active'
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
       l->>'$.listingImages[0].filePath' AS photo_url, CASE WHEN share THEN ['Price is for a share of the home'] END AS features, facts::VARIANT AS facts
FROM parsed;

CREATE OR REPLACE MACRO xome_total(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalItems\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO xome_pages(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalPages\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));

-- What it can be asked for: a ZIP code, price from and to, bedrooms or more, and type. Its own filter panel makes these
-- addresses, and they gave only such homes on 2026-12-21. Condos and townhouses are one type there. Always asked for homes
-- that are for sale now, so its total counts neither land nor homes under contract.
CREATE OR REPLACE MACRO xome_asks(f) AS
  [site_filters(f.zip_code, f.min_price, f.max_price, CASE WHEN f.min_bedrooms > 0 THEN least(f.min_bedrooms, 5) END, NULL,
    CASE WHEN list_has_all(['condo', 'multi-family', 'single-family', 'townhouse'], f.property_types)
      THEN list_sort(list_distinct(list_concat(f.property_types, CASE WHEN list_has_any(f.property_types, ['condo', 'townhouse']) THEN ['condo', 'townhouse'] ELSE [] END))) END)];
CREATE OR REPLACE MACRO xome_url(p_city, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'sale' THEN
  concat('https://www.xome.com/realestate/', state_slug(p_state), '/', city_slug(p_city), '/' || f.zip_code,
    query_string([CASE WHEN f.property_types IS NULL THEN 'homes,multifamily' ELSE array_to_string(list_filter([
        CASE WHEN list_contains(f.property_types, 'single-family') THEN 'house' END, CASE WHEN list_contains(f.property_types, 'condo') THEN 'condo' END,
        CASE WHEN list_contains(f.property_types, 'multi-family') THEN 'multifamily' END], lambda t: t IS NOT NULL), ',') END,
      'status=for-sale', 'price_min=' || f.min_price, 'price_max=' || f.max_price, 'beds=' || f.min_bedrooms, CASE WHEN p_page > 1 THEN concat('page=', p_page) END])) END;
