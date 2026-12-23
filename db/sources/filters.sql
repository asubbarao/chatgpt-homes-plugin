-- What a question requires and a site may be asked for, so that a site sends only homes that can fit. Read before the sites.
-- NULL is no requirement. Everything is checked again on our side, so a site that cannot do one is simply asked for more.
CREATE OR REPLACE MACRO site_filters(p_zip_code, p_min_price, p_max_price, p_min_bedrooms, p_max_bedrooms, p_property_types) AS {
  'zip_code': p_zip_code::VARCHAR, 'min_price': p_min_price::INTEGER, 'max_price': p_max_price::INTEGER,
  'min_bedrooms': p_min_bedrooms::INTEGER, 'max_bedrooms': p_max_bedrooms::INTEGER, 'property_types': p_property_types::VARCHAR[]};
CREATE OR REPLACE MACRO no_filters() AS site_filters(NULL, NULL, NULL, NULL, NULL, NULL);
-- The same from JSON, where what is missing is no requirement. Types are put in one order, so that one question has one address.
CREATE OR REPLACE MACRO filters_from(p_json) AS site_filters(json_extract_string(p_json, '$.zip_code'), json_extract_string(p_json, '$.min_price'), json_extract_string(p_json, '$.max_price'),
  json_extract_string(p_json, '$.min_bedrooms'), json_extract_string(p_json, '$.max_bedrooms'), list_sort(from_json(json_extract(p_json, '$.property_types'), '["VARCHAR"]')));

-- Whether every home that fits `narrow` was among what was asked with `broad`.
CREATE OR REPLACE MACRO filters_cover(broad, narrow) AS
  (broad.zip_code IS NULL OR coalesce(broad.zip_code = narrow.zip_code, false))
  AND (broad.min_price IS NULL OR coalesce(broad.min_price <= narrow.min_price, false)) AND (broad.max_price IS NULL OR coalesce(broad.max_price >= narrow.max_price, false))
  AND (broad.min_bedrooms IS NULL OR coalesce(broad.min_bedrooms <= narrow.min_bedrooms, false)) AND (broad.max_bedrooms IS NULL OR coalesce(broad.max_bedrooms >= narrow.max_bedrooms, false))
  AND (broad.property_types IS NULL OR coalesce(list_has_all(broad.property_types, narrow.property_types), false));

-- '?a=1&b=2' from the parts that are not NULL, or nothing.
CREATE OR REPLACE MACRO query_string(parts) AS coalesce('?' || nullif(array_to_string(list_filter(parts, lambda p: p IS NOT NULL), '&'), ''), '');

-- The town each site files a ZIP code under, as its own sitemap says (db/sitemap.sql reads it, db/routes/sitemap.sql lands it, once a
-- day). A site has one page for a ZIP code, under a town of its choosing: Rentable has 15228 under pittsburgh-pa and nothing under
-- bethel-park-pa, where the post office has it. town is the part of the address as the site writes it.
CREATE TABLE IF NOT EXISTS site_towns (source VARCHAR, zip_code VARCHAR, state VARCHAR, town VARCHAR, listed_in VARCHAR, read_at TIMESTAMPTZ);
-- The town to ask a site for a ZIP code under. ours: our own town for it, as the site would write it, which stands when the site
-- lists it, when the site lists the ZIP code nowhere, and before its sitemap has been read. Of several other towns, the first by
-- name: Xome has 4,536 ZIP codes under more than one, with nothing to choose by. A row in another state is the site's slip.
CREATE OR REPLACE MACRO site_town(p_source, p_zip, p_state, ours) AS coalesce((
  SELECT coalesce(min(town) FILTER (town = ours), min(town)) FROM site_towns WHERE source = p_source AND zip_code = p_zip AND state = state_slug(p_state)), ours);
