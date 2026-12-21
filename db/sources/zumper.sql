-- Zumper city rental page -> homes columns. One row per building, so price, beds, baths and sqft are
-- ranges: the plain column is the lowest, the _max column the highest. The page does not say which
-- price goes with which bed count.
-- Data: the page's own state object. The page also carries phones and agent names; they are not read.
CREATE OR REPLACE VIEW zumper_homes AS
WITH pages AS (
  SELECT fetched_at, regexp_extract(body, '(?s)window\.__PRELOADED_STATE__ = (\{.*?\});\s*window\.__GIT_SHA__', 1) AS state
  FROM raw_pages WHERE source = 'zumper' AND kind = 'rent' AND status = 200
  QUALIFY row_number() OVER (PARTITION BY url ORDER BY fetched_at DESC) = 1
), listings AS (
  SELECT fetched_at, unnest(from_json(json_extract(state, '$.currentSearch.listables.listables'), '["JSON"]')) AS l
  FROM pages WHERE state <> ''
)
SELECT concat('zumper:', l->>'$.listing_id') AS home_id, 'zumper' AS source,
       concat('https://www.zumper.com', l->>'$.url') AS source_url, fetched_at, 'for_rent' AS status,
       'building' AS listing_level, l->>'$.building_name' AS building_name, NULL::VARCHAR AS unit,
       l->>'$.address' AS address, l->>'$.city' AS city, l->>'$.state' AS state, l->>'$.zipcode' AS zip_code,
       (l->>'$.lat')::DOUBLE AS latitude, (l->>'$.lng')::DOUBLE AS longitude,
       NULL::VARCHAR AS property_type,  -- only a numeric code, whose meaning the page does not give
       (l->>'$.min_bedrooms')::DOUBLE AS bedrooms, (l->>'$.max_bedrooms')::DOUBLE AS bedrooms_max,
       (l->>'$.min_bathrooms')::DOUBLE AS bathrooms, (l->>'$.max_bathrooms')::DOUBLE AS bathrooms_max,
       -- unknown sizes come as 9223372036854776000 and -1
       CASE WHEN (l->>'$.min_square_feet')::DOUBLE BETWEEN 1 AND 100000 THEN (l->>'$.min_square_feet')::DOUBLE::INTEGER END AS sqft,
       CASE WHEN (l->>'$.max_square_feet')::DOUBLE BETWEEN 1 AND 100000 THEN (l->>'$.max_square_feet')::DOUBLE::INTEGER END AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       CASE WHEN (l->>'$.min_price')::DOUBLE BETWEEN 1 AND 10000000 THEN (l->>'$.min_price')::DOUBLE::INTEGER END AS price_usd,
       CASE WHEN (l->>'$.max_price')::DOUBLE BETWEEN 1 AND 10000000 THEN (l->>'$.max_price')::DOUBLE::INTEGER END AS price_max_usd,
       'rent_monthly' AS price_kind,
       NULL::BOOLEAN AS price_includes_fees,  -- shown per building on the page as text; not read yet
       CASE WHEN l->>'$.image_ids[0]' IS NOT NULL THEN concat('https://img.zumpercdn.com/', l->>'$.image_ids[0]', '/1280x960') END AS photo_url,
       nullif(list_sort(list_distinct(list_concat(from_json(l->'$.amenity_tags', '["VARCHAR"]'),
                                                  from_json(l->'$.building_amenity_tags', '["VARCHAR"]')))), []) AS features
FROM listings;
