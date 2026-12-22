-- Apartment List city page -> homes columns. One row per priced unit; the page gives up to three units
-- of each building, not all of them. No bathrooms, sqft or coordinates on this page.
-- The units come from the page's data stream, address and amenities from its cards, photos from its JSON-LD.
-- The page also carries phone numbers; they are not read.
CREATE OR REPLACE MACRO apartmentlist_homes(p_file) AS TABLE
WITH pages AS (
  SELECT url, fetched_at, body,
         array_to_string(list_transform(
           regexp_extract_all(body, 'self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)', 1), lambda c: c::JSON->>'$[1]'), '') AS stream
  FROM read_parquet(p_file)
), units AS (
  SELECT url, fetched_at, e.key AS rental_id, unnest(from_json(e.value, '["JSON"]')) AS u
  FROM pages, json_each(nullif(regexp_extract(stream, '\n[0-9a-f]+:(\{"status":"success","data":[^\n]*unit_rental_id[^\n]*)', 1), '')::JSON, '$.data') e  -- a town with no units has no such line
), buildings AS (
  -- some cards come without an address; the link still says which city: /fl/miami/bezel
  SELECT DISTINCT url, b.rental_id, b.path, b.name, upper(split_part(b.path, '/', 2)) AS path_state,
         array_to_string(list_transform(string_split(split_part(b.path, '/', 3), '-'), lambda w: concat(upper(w[1]), w[2:])), ' ') AS path_city
  FROM (SELECT url, unnest(regexp_extract_all(stream, '"listing":\{"rental_id":"[^"]+","slug":"[^"]+","display_name":"[^"]*"', 0)) AS s FROM pages),
       LATERAL (SELECT regexp_extract(s, '"rental_id":"([^"]+)","slug":"([^"]+)","display_name":"([^"]*)"', ['rental_id', 'path', 'name']) AS b)
), cards AS (
  -- A card starts at its <h3> title. Its amenities may be streamed later, in a hidden <div>, where only
  -- a script could tell whose they are; so stop at the end of the card's own markup and leave those NULL.
  SELECT url, regexp_extract(piece, '^[^>]*><a[^>]*href="([^"]+)"', 1) AS path,
         html_unescape(regexp_replace(regexp_extract(piece, '(?s)<a[^>]*>(.*?)</a>', 1), '(?s)<.*', '')) AS building_name,
         regexp_extract(html_unescape(regexp_extract(piece, '<address[^>]*>([^<]*)</address>', 1)),
           '^(.*), ([^,]+), ([A-Z]{2}) (\d{5})$', ['address', 'city', 'state', 'zip_code']) AS a,
         html_unescape(regexp_extract(regexp_extract(piece, '(?s)^(.*?)(?:<div hidden="" id="S:|<div hidden id="S:|</article>|<article|$)', 1),
           'Amenities</div><div[^>]*>(?:<div[^>]*>)*([^<]*)', 1)) AS amenities
  FROM (SELECT url, unnest(string_split(body, '<h3')[2:]) AS piece FROM pages)
  WHERE path <> ''
  QUALIFY row_number() OVER (PARTITION BY url, path ORDER BY length(amenities) DESC) = 1
), photos AS (
  SELECT DISTINCT ON (path) p->>'$.url' AS path, p->>'$.image.url' AS photo_url
  FROM (SELECT unnest(from_json(j, '["JSON"]')) AS p
        FROM (SELECT unnest(regexp_extract_all(body, '(?s)<script[^>]*application/ld\+json[^>]*>(\[.*?\])</script>', 1)) AS j FROM pages))
)
SELECT concat('apartmentlist:', u->>'$.unit_rental_id') AS home_id, 'apartmentlist' AS source,
       concat('https://www.apartmentlist.com', b.path) AS source_url, fetched_at, 'for_rent' AS status,
       'unit' AS listing_level, coalesce(nullif(c.building_name, ''), nullif(b.name, '')) AS building_name, u->>'$.unitTitle' AS unit,
       coalesce(nullif(c.a.address, ''), CASE WHEN regexp_matches(b.name, '^\d+(-\d+)?[A-Za-z]?\s+\S') THEN b.name END) AS address, coalesce(nullif(c.a.city, ''), nullif(b.path_city, '')) AS city, coalesce(nullif(c.a.state, ''), nullif(b.path_state, '')) AS state, nullif(c.a.zip_code, '') AS zip_code,
       NULL::DOUBLE AS latitude, NULL::DOUBLE AS longitude, NULL::VARCHAR AS property_type,
       CASE WHEN u->>'$.unitType' ILIKE 'studio%' THEN 0
            ELSE TRY_CAST(nullif(regexp_extract(u->>'$.unitType', '^(\d+) Bed', 1), '') AS DOUBLE) END AS bedrooms, bedrooms AS bedrooms_max,
       NULL::DOUBLE AS bathrooms, NULL::DOUBLE AS bathrooms_max, NULL::INTEGER AS sqft, NULL::INTEGER AS sqft_max,
       NULL::INTEGER AS lot_sqft, NULL::INTEGER AS year_built,
       nullif((u->>'$.price')::INTEGER, 0) AS price_usd, price_usd AS price_max_usd, 'rent_monthly' AS price_kind,
       (u->>'$.isTotalPrice')::BOOLEAN AS price_includes_fees,
       ph.photo_url,
       -- the card lists six amenities and "+ more": a missing one does not mean the home lacks it
       CASE WHEN c.amenities <> '' THEN string_split(regexp_replace(c.amenities, ' \+ more$', ''), ', ') END AS features
FROM units JOIN buildings b USING (url, rental_id)
LEFT JOIN cards c USING (url, path)
LEFT JOIN photos ph ON ph.path = concat('https://www.apartmentlist.com', b.path);

-- The page's data gives the number of buildings and how many it shows.
CREATE OR REPLACE MACRO apartmentlist_pages(p_file) AS (
  SELECT ceil(TRY_CAST(c.total AS INTEGER) / TRY_CAST(c.size AS INTEGER))::INTEGER
  FROM (SELECT regexp_extract(body, '\\"pageSize\\":(\d+),\\"totalCount\\":(\d+)', ['size', 'total']) AS c FROM read_parquet(p_file)));
