-- Apartment List city page -> homes columns. One row per priced unit; the page gives up to three units
-- of each building, not all of them. No bathrooms, sqft or coordinates on this page.
-- The units come from the page's data stream, address and amenities from its cards, photos from its JSON-LD.
-- The page also carries phone numbers; they are never landed.
CREATE OR REPLACE MACRO apartmentlist_homes(p_file) AS TABLE
WITH pages AS (
  SELECT url, fetched_at, body,
         next_stream(body) AS stream
  FROM read_parquet(p_file)
), units AS (
  SELECT url, fetched_at, e.key AS rental_id, unnest(from_json(e.value, '["JSON"]')) AS u
  -- a town with no units has no such line
  FROM pages, json_each(nullif(regexp_extract(stream, '\n[0-9a-f]+:(\{"status":"success","data":[^\n]*unit_rental_id[^\n]*)', 1), '')::JSON, '$.data') e
), buildings AS (  -- all the page says of a building, and the words it writes about it
  SELECT DISTINCT ON (rental_id) url, l->>'$.rental_id' AS rental_id, l->>'$.slug' AS path, l AS listing, summary
  FROM (SELECT url, CASE WHEN json_valid(w.whole) THEN w.whole ELSE concat(start, '}') END::JSON AS l, CASE WHEN json_valid(w.summary) THEN w.summary::JSON
    END AS summary
        FROM (SELECT url, regexp_extract(s, '^\{"rental_id":"[^"]+","slug":"[^"]+","display_name":"(?:[^"\\]|\\.)*"', 0) AS start,
                     regexp_extract(s, '^(\{.*?\}),"unitHighlights":.*?"sampleSummary":(\{.*?\}),"trackingMetadata"', ['whole', 'summary']) AS w
              FROM (SELECT url, concat('{"rental_id":', unnest(string_split(stream, '"listing":{"rental_id":')[2:])) AS s FROM pages))
        WHERE start <> '')
  ORDER BY rental_id, length(listing::VARCHAR) DESC
), cards AS (
  SELECT DISTINCT ON (url, path) url, first_text(card, '//h3/a/@href') AS path,
    plain_text(array_to_string(html_extract_text(card, '//h3/a/text()'), '')) AS building_name,
         regexp_extract(plain_text(first_text(card, '//address')), '^(.*), ([^,]+), ([A-Z]{2}) (\d{5})$', ['address', 'city', 'state', 'zip_code']) AS a,
         plain_text(first_text(card, '//div[.="Amenities"]/following-sibling::div[1]')) AS amenities
  FROM (SELECT url, with_parts(unnest(pieces), parts) AS card
        FROM (SELECT url, xml_extract_elements(page, '//*[contains(@class, "group/card")]')::VARCHAR[] AS pieces,
                     -- not those that hold whole cards, which are pieces already
                     list_filter(late_parts(page), lambda p: NOT contains(p, 'group/card')) AS parts
              FROM (SELECT url, parse_html(body) AS page FROM pages)))
  WHERE path <> '' ORDER BY url, path, length(amenities) DESC
), photos AS (
  SELECT DISTINCT ON (path) p->>'$.url' AS path, p->>'$.image.url' AS photo_url
  FROM (SELECT unnest(from_json(j, '["JSON"]')) AS p
        FROM (SELECT unnest(html_extract_text(body, '//script[@type="application/ld+json"][starts-with(., "[")]')) AS j FROM pages))
), landed AS (  -- step one: the unit, its building, its card and its photo, all as the site gives them
  SELECT fetched_at, without_contacts({'unit': u, 'listing': b.listing, 'summary': b.summary, 'photo': ph.photo_url, 'card': {'building_name': c.building_name,
           'address': c.a.address, 'city': c.a.city, 'state': c.a.state, 'zip_code': c.a.zip_code, 'amenities': c.amenities}}::JSON) AS facts
  FROM units JOIN buildings b USING (url, rental_id) LEFT JOIN cards c ON c.url = units.url AND c.path = b.path
    LEFT JOIN photos ph ON ph.path = concat('https://www.apartmentlist.com', b.path)
), parsed AS (  -- step two: the columns read from it
  -- some cards come without an address; the link still says which city: /fl/miami/bezel
  SELECT *, upper(split_part(b.path, '/', 2)) AS path_state,
         array_to_string(list_transform(string_split(split_part(b.path, '/', 3), '-'), lambda w: concat(upper(w[1]), w[2:])), ' ') AS path_city
  FROM (SELECT fetched_at, facts, facts->'$.unit' AS u, facts->>'$.photo' AS photo_url, facts->>'$.card.amenities' AS amenities,
               {'path': facts->>'$.listing.slug', 'name': facts->>'$.listing.display_name'} AS b,
               {'name': facts->>'$.card.building_name', 'address': facts->>'$.card.address', 'city': facts->>'$.card.city', 'state': facts->>'$.card.state',
               'zip_code': facts->>'$.card.zip_code'} AS c
        FROM landed)
)
SELECT concat('apartmentlist:', u->>'$.unit_rental_id') AS home_id, 'apartmentlist' AS source,
       concat('https://www.apartmentlist.com', b.path) AS source_url, fetched_at, 'for_rent' AS status,
       'unit' AS listing_level, coalesce(nullif(c.name, ''), nullif(b.name, '')) AS building_name, u->>'$.unitTitle' AS unit,
       coalesce(nullif(c.address, ''), CASE WHEN regexp_matches(b.name, '^\d+(-\d+)?[A-Za-z]?\s+\S') THEN b.name END) AS address,
       coalesce(nullif(c.city, ''), nullif(path_city, '')) AS city, coalesce(nullif(c.state, ''), nullif(path_state, '')) AS state,
       nullif(c.zip_code, '') AS zip_code,
       NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::VARCHAR AS property_type,
       CASE WHEN u->>'$.unitType' ILIKE 'studio%' THEN 0
            ELSE TRY_CAST(nullif(regexp_extract(u->>'$.unitType', '^(\d+) Bed', 1), '') AS DOUBLE) END AS bedrooms, bedrooms AS bedrooms_max,
       NULL::DOUBLE AS bathrooms, NULL::DOUBLE AS bathrooms_max, NULL::INTEGER AS sqft, NULL::INTEGER AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       nullif((u->>'$.price')::INTEGER, 0) AS price_usd, price_usd AS price_max_usd, 'rent_monthly' AS price_kind,
       (u->>'$.isTotalPrice')::BOOLEAN AS price_includes_fees,
       photo_url,
       -- the card lists six amenities and "+ more": a missing one does not mean the home lacks it
       CASE WHEN amenities <> '' THEN string_split(regexp_replace(amenities, ' \+ more$', ''), ', ') END AS features, facts::VARIANT AS facts
FROM parsed;

-- The page's data gives the number of buildings and how many it shows.
CREATE OR REPLACE MACRO apartmentlist_total(p_file) AS (
  SELECT TRY_CAST(regexp_extract(body, '\\"totalCount\\":(\d+)', 1) AS INTEGER) FROM read_parquet(p_file));
CREATE OR REPLACE MACRO apartmentlist_pages(p_file) AS (
  SELECT ceil(TRY_CAST(c.total AS INTEGER) / TRY_CAST(c.size AS INTEGER))::INTEGER
  FROM (SELECT regexp_extract(body, '\\"pageSize\\":(\d+),\\"totalCount\\":(\d+)', ['size', 'total']) AS c FROM read_parquet(p_file)));

-- What it can be asked for: rent from and to, and bedrooms as a list where 3 is three or more. Its own filter panel makes these
-- addresses, and they answered with a smaller total on 2026-12-21. No ZIP code and no property type.
CREATE OR REPLACE MACRO apartmentlist_asks(f) AS
  [site_filters(NULL, f.min_price, f.max_price, CASE WHEN f.min_bedrooms > 0 THEN least(f.min_bedrooms, 3) END, NULL, NULL)];
CREATE OR REPLACE MACRO apartmentlist_url(p_city, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'rent' THEN
  concat('https://www.apartmentlist.com/', state_slug(p_state), '/', city_slug(p_city), CASE WHEN p_page > 1 THEN concat('/page-', p_page) ELSE '' END,
    query_string(['beds=' || array_to_string(range(f.min_bedrooms, 4), ','), 'price_min=' || f.min_price, 'price_max=' || f.max_price])) END;
