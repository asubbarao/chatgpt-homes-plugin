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
         rent_per_room OR is_room(concat_ws(' ', name, replace(n.path, '-', ' '))) AS per_room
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

-- A building's own page -> what its card on a list leaves out: where it is, and each floor plan's bathrooms and size. Read only
-- for the homes a search shows (plugin/src/fetch.ts, task detail|<address>). robots.txt allows the page; the file the page itself
-- loads for single units (/properties/<id>/listing-details) is disallowed there and is never asked for. Seen on six pages on
-- 2026-12-23: all gave the street, ZIP code and place on the map, and bathrooms and rent for every plan; 24 of 25 plans a size;
-- two a year built. A plan with nothing free stays on the page with a past rent: `available` says how many are free.
-- The address of a building's page: /<town>-<state>/<name>. A card without one links to its place on the list, which has no more to say.
CREATE OR REPLACE MACRO rentable_has_details(p_url) AS regexp_matches(p_url, '^https://www\.rentable\.co/[a-z0-9-]+-[a-z]{2}/[^/?#]+$');
CREATE OR REPLACE MACRO rentable_details(p_file) AS TABLE
WITH landed AS (  -- step one: everything the page says of the building, with each of its plain lines; never the manager, a phone number or the long description
  SELECT fetched_at, without_contacts({
           -- the page's own summary for search engines; it is not valid JSON where a description holds a line break, so it is read by its field names
           -- (a building is an ApartmentComplex there, a single house a Residence)
           'place': regexp_extract(regexp_extract(body, '(?s)"mainEntity":\s*\[\s*\{\s*"@type": "(?:ApartmentComplex|Residence)".*?"geo":\s*\{.*?\}'),
             '(?s)"streetAddress":\s*"([^"]*)".*?"postalCode":\s*"(\d{5}).*?"latitude":\s*"([-\d.]+)".*?"longitude":\s*"([-\d.]+)"',
             ['street', 'zip_code', 'latitude', 'longitude']),
           'year_built': regexp_extract(body, '(?s)Year Built:\s*</span>\s*(\d{4})', 1),
           'units_in_building': regexp_extract(body, '(?s)Total Unit Count:\s*</span>\s*(\d+)', 1),
           'plans': list_transform(regexp_extract_all(body, '(?s)<section\s+id="floorPlansAccordionSection\d+".*?</section>'), lambda plan: {
             'title': trim(regexp_replace(plain_text(regexp_extract(plan, '(?s)floor-plan-title">(.*?)</div>', 1)), '\s+', ' ', 'g')),
             'rent': regexp_extract(plan, '(?s)floor-plan-title">.*?</div>\s*<div class="floor-plan-info-row">\s*\$([\d,]+)(?:\s*-\s*\$?([\d,]+))?',
             ['low', 'high']),
             'size': regexp_extract(plan, '(?s)([\d,]+)(?:\s*-\s*([\d,]+))?\s*ft<sup>2', ['low', 'high']),
             'available': regexp_extract(plan, '(\d+)\s+Available\s*<', 1)}),
           -- its own gallery, in the page's order: the page also shows the neighbouring listings' photos, but not in this block
           'photos': regexp_extract_all(regexp_extract(body, '(?s)"@type":\s*"ImageGallery".*?</script>'),
             '"embedURL":\s*"(https://images\.rentable\.co/[^"\s]+)"', 1),
           -- amenities, pets, parking, lease and fees: one plain line each, and only from under those headings, as the description, the
           -- manager, the office hours and the questions and answers are rows of the same kind. "Other" and "More Info" are free text and are left out.
           'lines': list_filter(list_transform(html_extract_text(body, concat(
             '//section[header[@data-vars-event-label="Amenities"]]//div[contains(@class,"amenity-row")]',
             ' | //div[contains(@class,"amenity-section")][div[contains(@class,"amenity-title")][normalize-space()="Pets" or normalize-space()="Parking"',
             ' or normalize-space()="Lease & Fees"]]//div[contains(@class,"amenity-row")]')),
             lambda line: trim(regexp_replace(line, '\s+', ' ', 'g'))), lambda line: line <> ''
             AND NOT regexp_matches(line, '^(Other|More Info):'))}::JSON) AS facts
  FROM read_parquet(p_file)
)  -- step two: the columns read from it
SELECT 'rentable' AS source, fetched_at AS read_at,
       -- "Mount Lebanon 790 Shady Dr E": a street that does not begin with its number is not one to file a home under
       CASE WHEN left(facts->>'$.place.street', 1) BETWEEN '0' AND '9' THEN plain_text(facts->>'$.place.street') END AS address,
       nullif(facts->>'$.place.zip_code', '') AS zip_code, TRY_CAST(facts->>'$.place.latitude' AS DOUBLE) AS latitude,
       TRY_CAST(facts->>'$.place.longitude' AS DOUBLE) AS longitude, TRY_CAST(facts->>'$.year_built' AS INTEGER) AS year_built,
       list_transform(from_json(facts->'$.plans',
       '[{"title":"VARCHAR","rent":{"low":"VARCHAR","high":"VARCHAR"},"size":{"low":"VARCHAR","high":"VARCHAR"},"available":"VARCHAR"}]'),
         lambda plan: {
         'bedrooms': CASE WHEN starts_with(lower(plan.title), 'studio') THEN 0 ELSE TRY_CAST(regexp_extract(plan.title, '([\d.]+)\s*Bed', 1) AS DOUBLE) END,
         'bathrooms': TRY_CAST(regexp_extract(plan.title, '([\d.]+)\s*Bath', 1) AS DOUBLE),
         -- "1 ft2" is a manager's way of not giving a size: no home is under 100
         'sqft': CASE WHEN TRY_CAST(replace(plan.size.low, ',', '') AS INTEGER) >= 100 THEN TRY_CAST(replace(plan.size.low, ',', '') AS INTEGER) END,
         'sqft_max': CASE WHEN coalesce(TRY_CAST(replace(plan.size.high, ',', '') AS INTEGER), TRY_CAST(replace(plan.size.low, ',', '') AS INTEGER)) >= 100
           THEN coalesce(TRY_CAST(replace(plan.size.high, ',', '') AS INTEGER), TRY_CAST(replace(plan.size.low, ',', '') AS INTEGER)) END,
         'rent_usd': TRY_CAST(replace(plan.rent.low, ',', '') AS INTEGER),
         'rent_max_usd': coalesce(TRY_CAST(replace(plan.rent.high, ',', '') AS INTEGER), TRY_CAST(replace(plan.rent.low, ',', '') AS INTEGER)),
         'available': coalesce(TRY_CAST(plan.available AS INTEGER), 0)}) AS plans,
       nullif(from_json(facts->'$.lines', '["VARCHAR"]'), []) AS features, facts::VARIANT AS facts
FROM landed;
