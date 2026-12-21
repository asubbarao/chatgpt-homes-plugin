-- Rentable city page -> homes columns. One row per building, 30 on the first page, so price and beds are
-- ranges: the plain column is the lowest, the _max column the highest. No bathrooms, sqft, ZIP or coordinates.
-- Data: the cards' own markup. The cards also carry phone numbers; they are not read.
CREATE OR REPLACE MACRO rentable_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, city, state, body FROM read_parquet(p_file)
), cards AS (
  SELECT fetched_at, city AS asked_city, state AS asked_state, card,
         regexp_extract(card, '^(\d+)', 1) AS listing_id,
         regexp_extract(card, '(?s)<div class="property-name ">\s*<a href="([^"]+)"[^>]*>\s*([^<]*?)\s*</a>', ['path', 'name']) AS n,
         html_unescape(regexp_extract(card, '(?s)<div class="property-address">\s*([^<]*?)\s*</div>', 1)) AS full_address,
         regexp_extract(card, '(?s)<div class="rent-range-item">\s*\$([0-9,]+)(?:\s*-\s*\$?([0-9,]+))?', ['low', 'high']) AS p,
         regexp_matches(card, '(?s)<div class="rent-types">\s*PER') AS per_room,
         regexp_extract(card, '(?s)</svg>\s*</span>\s*((?:Studio|\d+)(?: - \d+)?(?: BR)?)\s*<', 1) AS beds,
         regexp_extract(card, 'src="(https://images\.rentable\.co/[^"]+)"', 1) AS photo,
         list_transform(regexp_extract_all(card, 'property-tile-keyword">\s*([^<]*?)\s*</div>', 1), lambda k: html_unescape(k)) AS keywords
  FROM (SELECT fetched_at, city, state, unnest(string_split(body, 'id="serp-item-property-id-')[2:]) AS card FROM pages)
), parsed AS (
  -- "3111 Parker Ln Austin, TX": nothing marks where the street ends, so split it only where the city asked for follows
  SELECT *, regexp_extract(full_address, ', ([A-Z]{2})$', 1) AS st,
         ends_with(lower(full_address), lower(concat(' ', asked_city, ', ', asked_state))) AS in_asked_city
  FROM cards
)
SELECT concat('rentable:', listing_id) AS home_id, 'rentable' AS source, concat('https://www.rentable.co', n.path) AS source_url,
       fetched_at, 'for_rent' AS status, 'building' AS listing_level, html_unescape(n.name) AS building_name, NULL::VARCHAR AS unit,
       CASE WHEN in_asked_city THEN left(full_address, length(full_address) - length(concat(' ', asked_city, ', ', asked_state))) ELSE full_address END AS address,
       CASE WHEN in_asked_city THEN asked_city END AS city, nullif(st, '') AS state, NULL::VARCHAR AS zip_code,
       NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::VARCHAR AS property_type,
       CASE WHEN beds LIKE 'Studio%' THEN 0 ELSE TRY_CAST(nullif(regexp_extract(beds, '^(\d+)', 1), '') AS DOUBLE) END AS bedrooms,
       coalesce(TRY_CAST(nullif(regexp_extract(beds, '(\d+) BR$', 1), '') AS DOUBLE), bedrooms) AS bedrooms_max,
       NULL::DOUBLE AS bathrooms, NULL::DOUBLE AS bathrooms_max, NULL::INTEGER AS sqft, NULL::INTEGER AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       -- student buildings quote rent per room; that is not the price of the home, so leave it out
       CASE WHEN NOT per_room THEN TRY_CAST(replace(p.low, ',', '') AS INTEGER) END AS price_usd,
       CASE WHEN NOT per_room THEN coalesce(TRY_CAST(replace(p.high, ',', '') AS INTEGER), price_usd) END AS price_max_usd,
       'rent_monthly' AS price_kind, NULL::BOOLEAN AS price_includes_fees, nullif(photo, '') AS photo_url,
       nullif(CASE WHEN per_room THEN list_append(keywords, 'Rent quoted per room') ELSE keywords END, []) AS features
FROM parsed;

-- The page only links to the next one, so later pages are found one after the other.
CREATE OR REPLACE MACRO rentable_pages(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, 'rel="next" href="[^"]*[?]page=(\d+)"', 1) AS INTEGER) FROM read_parquet(p_file));
