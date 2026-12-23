-- FSBO.com city page -> homes columns. One row per listing sold by its owner; the page holds about 30.
-- Data: the cards' own markup, and the listing's number from the page's data stream. No coordinates or property type. The ZIP code comes
-- from the listing's link or its photo caption.
CREATE OR REPLACE MACRO fsbo_homes(p_file) AS TABLE
WITH pages AS (
  SELECT url, fetched_at, body, next_stream(body) AS stream FROM read_parquet(p_file)
), lines AS (  -- each starts with its own number: 4a:["$","li",...
  SELECT url, split_part(line, ':', 1) AS mark, line[len(mark) + 2:] AS said FROM (SELECT url, unnest(string_split(stream, E'\n')) AS line FROM pages)
), items AS (  -- the page shows no listing number; its data has it beside the same link: ["$","li","<number>",{... "href":"/search/..."}]
  SELECT url, item->>'$[2]' AS listing_id, json_extract_string(item, '$..href')[1] AS path, item->>'$[3].children' AS later
  FROM (SELECT url, TRY_CAST(said AS JSON) AS said FROM lines WHERE contains(said, '["$","li","')) l,
    LATERAL (SELECT value AS item FROM json_tree(l.said) WHERE type = 'ARRAY' AND value->>'$[1]' = 'li')
), ids AS (  -- what an item holds may be sent later: "$L4a" in it stands for the line that starts with 4a:
  SELECT i.url, listing_id, coalesce(path, min(json_extract_string(TRY_CAST(l.said AS JSON), '$..href')[1])) AS path
  FROM items i LEFT JOIN lines l ON path IS NULL AND l.url = i.url AND l.mark = later[3:]
  WHERE listing_id IS NOT NULL GROUP BY i.url, listing_id, path
), cards AS (
  SELECT fetched_at, url, with_parts(
    unnest(xml_extract_elements(page, '//a[starts-with(@href, "/search/") and not(starts-with(@href, "/search/list/"))]')::VARCHAR[]), late_parts(page)) AS card
  FROM (SELECT fetched_at, url, parse_html(body) AS page FROM pages)
), landed AS (  -- step one: everything the card says, with each of its texts, so that a new line on it is kept too
  SELECT fetched_at, without_contacts({'listing_id': listing_id, 'path': path, 'address': first_text(card, '//*[contains(@class, "text-offerInk truncate")]'),
         'place': first_text(card, '//*[contains(@class, "text-offerInkMuted truncate")]'),
         'price': ltrim(first_text(card, '//*[contains(@class, "text-fsboGold")]'), '$'),
         'size': first_text(card, '//*[@class="text-xs text-offerInkMuted"]'),
         'photo': first_text(card, '//img/@src'), 'photo_caption': first_text(card, '//img/@alt'),
         'texts': html_extract_text(card, '//*[not(*) and normalize-space()]')}::JSON) AS facts
  FROM (SELECT *, first_text(card, '//a/@href') AS path FROM cards) JOIN ids USING (url, path)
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
