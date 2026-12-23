-- Rentable city page -> homes columns. One row per building, 30 on the first page, so price and beds are
-- ranges: the plain column is the lowest, the _max column the highest. No bathrooms, sqft or
-- coordinates, and a ZIP code only when the page was asked for one. Under a short list the site adds a second, headed
-- "Apartments near 68117": real homes, but not in that ZIP code nor of that size, so nothing of the question is said of them.
-- Data: the cards' own markup. The cards also carry phone numbers; they are never landed.
CREATE OR REPLACE MACRO rentable_homes(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, url, city, state, body, CASE WHEN split_part(parse_uri(url).path, '/', 3) = 'zip-codes' THEN split_part(parse_uri(url).path, '/', 4)
    END AS asked_zip, CASE WHEN contains(parse_uri(url).path, '-bedroom-') THEN split_part(split_part(parse_uri(url).path, '/', 3), '-bedroom-', 1)
    END AS asked_bedrooms
  FROM read_parquet(p_file)
), cards AS (
  SELECT * EXCLUDE (piece, n, asked_for), split_part(piece, 'class="prop-page-link', 1) AS card,  -- the last piece runs on to the end of the page
         n > asked_for AS from_nearby
  FROM (SELECT * EXCLUDE (body), unnest(string_split(body, 'id="serp-item-property-id-')[2:]) AS piece,
    generate_subscripts(string_split(body, 'id="serp-item-property-id-')[2:], 1) AS n,
               len(string_split(string_split_regex(body, '<h2 class="[^"]*search-subheader">\s*[^<]* near ')[1], 'id="serp-item-property-id-')) - 1 AS asked_for
               FROM pages)
), landed AS (  -- step one: everything the card says, with each of its texts, so that a new line on it is kept too
  SELECT fetched_at, url, city AS asked_city, state AS asked_state, CASE WHEN NOT from_nearby THEN asked_zip END AS asked_zip, CASE WHEN NOT from_nearby
    THEN asked_bedrooms END AS asked_bedrooms, without_contacts({
         'listing_id': regexp_extract(card, '^(\d+)', 1), 'from_nearby': from_nearby,
         'link': regexp_extract(card, '(?s)<div class="property-name ">\s*(?:<a href="([^"]+)"[^>]*>)?\s*([^<]*?)\s*<', ['path', 'name']),
         'full_address': plain_text(regexp_extract(card, '(?s)<div class="property-address">\s*([^<]*?)\s*</div>', 1)),
         'rent': regexp_extract(card, '(?s)<div class="rent-range-item">\s*\$([0-9,]+)(?:\s*-\s*\$?([0-9,]+))?', ['low', 'high']),
         'rent_per_room': regexp_matches(card, '(?s)<div class="rent-types">\s*PER'),
         'beds': regexp_extract(card, '(?s)</svg>\s*</span>\s*((?:Studio|\d+)(?: - \d+)?(?: BR)?)\s*<', 1),
         'photo': regexp_extract(card, 'src="(https://images\.rentable\.co/[^"]+)"', 1),
         'keywords': list_transform(regexp_extract_all(card, 'property-tile-keyword">\s*([^<]*?)\s*</div>', 1), lambda k: plain_text(k)),
         'texts': list_transform(regexp_extract_all(card, '>\s*([^<>{}\s][^<>{}]*?)\s*<', 1),
         lambda t: regexp_replace(plain_text(t), '\s+', ' ', 'g'))}::JSON) AS facts
  FROM cards
), parsed AS (  -- step two: the columns read from it
  -- "3111 Parker Ln Austin, TX": nothing marks where the street ends, so split it only where the city asked for follows.
  -- Nearly half the cards say only "Austin, TX", and there the name is the street: "1918 Brickell Ave".
  SELECT * EXCLUDE (n), n.path, plain_text(n.name) AS name, words[-city_words:] AS city_part, words[:-city_words - 1] AS street_part,
         city_key(array_to_string(city_part, ' ')) = city_key(asked_city) AS in_asked_city, in_asked_city AND len(words) = city_words AS no_street,
         no_street AND regexp_matches(name, '^\d+(-\d+)?[A-Za-z]?\s+\S') AS name_is_street,
         rent_per_room OR is_room(name) AS per_room
  FROM (SELECT *, regexp_extract(full_address, ', ([A-Z]{2})$', 1) AS st, string_split(regexp_replace(full_address, ', [A-Z]{2}$', ''), ' ') AS words,
               -- as many last words as make the city, however it is spelled: asked for 'New York City' the card says 'New York', for 'Winston Salem'
               -- 'Winston-Salem'
               coalesce(list_first(list_filter(range(1, 6), lambda n: n <= len(words) AND city_key(array_to_string(words[-n:], ' ')) = city_key(asked_city))),
               len(string_split(asked_city, ' '))) AS city_words
        FROM (SELECT *, facts->>'$.listing_id' AS listing_id, {'path': facts->>'$.link.path', 'name': facts->>'$.link.name'} AS n,
          facts->>'$.full_address' AS full_address,
                     {'low': facts->>'$.rent.low', 'high': facts->>'$.rent.high'} AS p, (facts->>'$.rent_per_room')::BOOLEAN AS rent_per_room,
                     facts->>'$.beds' AS beds, facts->>'$.photo' AS photo,
                     from_json(facts->'$.keywords', '["VARCHAR"]') AS keywords FROM landed))
)
-- Asked for one number of bedrooms, a card gives only the rents of those: another fact about the building, so a row of its own.
SELECT concat('rentable:', listing_id, '#' || asked_bedrooms) AS home_id, 'rentable' AS source, CASE WHEN path <> ''
  THEN concat('https://www.rentable.co', path) ELSE concat(url, '#serp-item-property-id-', listing_id) END AS source_url,
       fetched_at, 'for_rent' AS status, 'building' AS listing_level, CASE WHEN NOT name_is_street THEN name END AS building_name, NULL::VARCHAR AS unit,
       CASE WHEN name_is_street THEN name WHEN no_street THEN NULL WHEN in_asked_city THEN array_to_string(street_part, ' ') ELSE full_address END AS address,
       CASE WHEN in_asked_city THEN asked_city END AS city, nullif(st, '') AS state, asked_zip AS zip_code,
       NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::VARCHAR AS property_type,
       CASE WHEN starts_with(beds, 'Studio') THEN 0 ELSE TRY_CAST(nullif(regexp_extract(beds, '^(\d+)', 1), '') AS DOUBLE) END AS bedrooms,
       coalesce(TRY_CAST(nullif(regexp_extract(beds, '(\d+) BR$', 1), '') AS DOUBLE), bedrooms) AS bedrooms_max,
       NULL::DOUBLE AS bathrooms, NULL::DOUBLE AS bathrooms_max, NULL::INTEGER AS sqft, NULL::INTEGER AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       -- student buildings quote rent per room, and some listings are one room; that is not the price of the home, so leave it out
       CASE WHEN NOT per_room THEN TRY_CAST(replace(p.low, ',', '') AS INTEGER) END AS price_usd,
       CASE WHEN NOT per_room THEN coalesce(TRY_CAST(replace(p.high, ',', '') AS INTEGER), price_usd) END AS price_max_usd,
       'rent_monthly' AS price_kind, NULL::BOOLEAN AS price_includes_fees, nullif(photo, '') AS photo_url,
       nullif(CASE WHEN per_room THEN list_append(keywords, 'Rent quoted per room') ELSE keywords END, []) AS features,
       (facts->>'$.from_nearby')::BOOLEAN AS from_nearby, facts::VARIANT AS facts
FROM parsed;

-- The page says "1 - 30 of 766 Results".
CREATE OR REPLACE MACRO rentable_total(p_file) AS (
  SELECT TRY_CAST(replace(regexp_extract(body, '1 - \d+ of ([0-9,]+)\s+Result', 1), ',', '') AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO rentable_pages(p_file) AS (ceil(rentable_total(p_file) / 30)::INTEGER);

-- What it can be asked for: a ZIP code, or one exact number of bedrooms up to four, never both. The city page links to these
-- addresses, and they gave only such homes on 2026-12-21. So "2 or more" is three addresses, which leaves out homes with five
-- or more; db/5_coverage.sql says so. A rent in the address is ignored by the site, and its lists of houses or condos
-- cannot be joined with bedrooms, so neither is used.
CREATE OR REPLACE MACRO rentable_asks(f) AS CASE
  WHEN f.zip_code IS NOT NULL THEN [site_filters(f.zip_code, NULL, NULL, NULL, NULL, NULL)]
  WHEN f.min_bedrooms BETWEEN 2 AND 4 THEN list_transform(range(f.min_bedrooms, least(coalesce(f.max_bedrooms, 4), 4) + 1),
    lambda n: site_filters(NULL, NULL, NULL, n, n, NULL))
  ELSE [no_filters()] END;
-- Only where the lists by bedrooms are what is asked for: a ZIP code's page, or the whole city's, has every size.
CREATE OR REPLACE MACRO rentable_leaves_out(f) AS CASE WHEN f.zip_code IS NULL AND f.min_bedrooms BETWEEN 2 AND 4 AND coalesce(f.max_bedrooms, 5) > 4
  THEN 'homes with 5 or more bedrooms' END;
CREATE OR REPLACE MACRO rentable_url(p_city, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'rent' THEN
  concat('https://www.rentable.co/', site_town('rentable', f.zip_code, p_state, city_slug(p_city)), '-', state_slug(p_state),
    CASE WHEN f.zip_code IS NOT NULL THEN concat('/zip-codes/', f.zip_code) WHEN f.min_bedrooms IS NOT NULL
      THEN concat('/', f.min_bedrooms, '-bedroom-apartments-for-rent') ELSE '' END,
    CASE WHEN p_page > 1 THEN concat('?page=', p_page) ELSE '' END) END;
