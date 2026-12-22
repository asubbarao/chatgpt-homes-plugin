-- FSBO.com city page -> homes columns. One row per listing sold by its owner; the page holds about 30.
-- Data: the page's own data stream. The page shows no coordinates or property type. The ZIP code comes
-- from the listing's link or its photo caption.
CREATE OR REPLACE MACRO fsbo_homes(p_file) AS TABLE
WITH pages AS (
  SELECT url, fetched_at,
         array_to_string(list_transform(
           regexp_extract_all(body, 'self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)', 1), lambda c: c::JSON->>'$[1]'), '') AS stream
  FROM read_parquet(p_file)
), chunks AS (
  -- a card's parts may be streamed later: "$L4a" in the card stands for the line that starts with 4a:
  SELECT url, regexp_extract(line, '^([0-9a-f]+):', 1) AS chunk_id, line
  FROM (SELECT url, unnest(string_split(stream, E'\n')) AS line FROM pages)
), items AS (
  SELECT url, fetched_at, regexp_extract(piece, '^(c[a-z0-9]{20,})"', 1) AS listing_id, regexp_extract(piece, '"href":"(/search/[^"]+)"', 1) AS path,
         regexp_extract(piece, '^(.*?)(?:\n|$)', 1) AS own
  FROM (SELECT url, fetched_at, unnest(string_split(stream, '["$","li","')[2:]) AS piece FROM pages)
  WHERE listing_id <> '' AND path <> ''
), cards AS (
  SELECT listing_id, path, fetched_at, concat(any_value(own), string_agg(line, '' ORDER BY chunk_id)) AS card
  FROM (SELECT *, regexp_extract(own, 'transition-all[^"]*","children":\["\$L([0-9a-f]+)","\$L([0-9a-f]+)"\]', ['photo', 'text']) AS ref FROM items) i
  LEFT JOIN chunks c ON c.url = i.url AND c.chunk_id IN (i.ref.photo, i.ref."text")
  GROUP BY listing_id, path, fetched_at
), landed AS (  -- step one: everything the card says, with each of its texts, so that a new line on it is kept too
  SELECT fetched_at, without_contacts({'listing_id': listing_id, 'path': path, 'address': regexp_extract(card, 'text-offerInk truncate","children":"([^"]*)"', 1),
         'place': regexp_extract(card, 'text-offerInkMuted truncate","children":"([^"]*)"', 1),
         'price': regexp_extract(card, 'text-fsboGold","children":"\$*([0-9,]+)"', 1),
         'size': regexp_extract(card, 'text-xs text-offerInkMuted","children":"([^"]*)"', 1),
         'photo': regexp_extract(card, '"src":"([^"]+)"', 1), 'photo_caption': regexp_extract(card, '"alt":"([^"]*)"', 1), 'texts': regexp_extract_all(card, '"children":"([^"$][^"]*)"', 1)}::JSON) AS facts
  FROM cards
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, facts->>'$.listing_id' AS listing_id, facts->>'$.path' AS path, facts->>'$.address' AS address, facts->>'$.place' AS place,
         facts->>'$.price' AS price, facts->>'$.size' AS size, facts->>'$.photo' AS photo,
         coalesce(nullif(regexp_extract(path, '-[a-z]{2}-(\d{5})-\d+$', 1), ''), nullif(regexp_extract(facts->>'$.photo_caption', ', (\d{5})$', 1), '')) AS zip
  FROM landed
)
SELECT concat('fsbo:', listing_id) AS home_id, 'fsbo' AS source, concat('https://fsbo.com', path) AS source_url, fetched_at,
       'for_sale' AS status, 'unit' AS listing_level, NULL::VARCHAR AS building_name, NULL::VARCHAR AS unit,
       nullif(address, '') AS address, nullif(regexp_extract(place, '^(.*), [A-Z]{2}$', 1), '') AS city,
       nullif(regexp_extract(place, ', ([A-Z]{2})$', 1), '') AS state, zip AS zip_code,
       NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::VARCHAR AS property_type,
       TRY_CAST(nullif(regexp_extract(size, '([0-9.]+) BD', 1), '') AS DOUBLE) AS bedrooms, bedrooms AS bedrooms_max,
       TRY_CAST(nullif(regexp_extract(size, '([0-9.]+) BA', 1), '') AS DOUBLE) AS bathrooms, bathrooms AS bathrooms_max,
       TRY_CAST(nullif(replace(regexp_extract(size, '([0-9,]+) sqft', 1), ',', ''), '') AS INTEGER) AS sqft, sqft AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       TRY_CAST(nullif(replace(price, ',', ''), '') AS INTEGER) AS price_usd, price_usd AS price_max_usd, 'list' AS price_kind,
       NULL::BOOLEAN AS price_includes_fees, nullif(photo, '') AS photo_url, NULL::VARCHAR[] AS features, facts::VARIANT AS facts
FROM parsed;

-- The page says "There are currently 15 for-sale-by-owner homes listed".
CREATE OR REPLACE MACRO fsbo_total(p_file) AS (
  SELECT TRY_CAST(replace(regexp_extract(body, 'There are currently ([0-9,]+) for-sale-by-owner', 1), ',', '') AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO fsbo_pages(p_file) AS (SELECT 1);  -- no later pages seen on the site

-- Asked for nothing but the city. It has pages per type, but the whole city is one page, so they would save nothing and say no
-- total. It has no ZIP code page, and ignores a price in the address.
CREATE OR REPLACE MACRO fsbo_asks(f) AS [no_filters()];
CREATE OR REPLACE MACRO fsbo_url(p_city, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'sale' THEN
  concat('https://fsbo.com/search/list/', city_slug(p_city), '-', state_slug(p_state)) END;
