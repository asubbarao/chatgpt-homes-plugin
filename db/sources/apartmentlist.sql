-- Apartment List city page -> homes columns. One row per priced unit; the page gives up to three units
-- of each building, not all of them. No bathrooms, sqft or coordinates on this page.
-- The units come from the page's data stream, address and amenities from its cards, photos from its JSON-LD.
-- The page also carries phone numbers; they are never landed.
-- The line of the page's data stream that holds the units, as a map from a building's id to its units. A town with no units has no such
-- line, and a line of another shape (not an object, or one id twice) is NULL: the page then brings no homes, never a wrong one.
-- A macro of its own so that a test can read it: the rest of the page needs webbed.
CREATE OR REPLACE MACRO apartmentlist_units(stream) AS
  TRY_CAST(nullif(regexp_extract(stream, '\n[0-9a-f]+:(\{"status":"success","data":[^\n]*unit_rental_id[^\n]*)', 1), '')::JSON->'data' AS MAP(VARCHAR, JSON));
CREATE OR REPLACE MACRO apartmentlist_homes(p_file) AS TABLE
WITH pages AS (
  SELECT url, fetched_at, body,
         next_stream(body) AS stream
  FROM read_parquet(p_file)
), unit_lines AS (
  SELECT url, fetched_at, apartmentlist_units(stream) AS units_by_rental FROM pages
), units AS (
  SELECT url, fetched_at, of_rental.key AS rental_id, unnest(from_json(of_rental.value, '["JSON"]')) AS u
  FROM unit_lines CROSS JOIN UNNEST(map_entries(units_by_rental)) AS opened(of_rental)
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
       CASE WHEN starts_with(lower(u->>'$.unitType'), 'studio') THEN 0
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
CREATE OR REPLACE MACRO apartmentlist_url(p_town, p_state, p_kind, p_page, f) AS CASE WHEN p_kind = 'rent' THEN
  concat('https://www.apartmentlist.com/', p_state, '/', p_town, CASE WHEN p_page > 1 THEN concat('/page-', p_page) ELSE '' END,
    query_string(['beds=' || array_to_string(range(f.min_bedrooms, 4), ','), 'price_min=' || f.min_price, 'price_max=' || f.max_price])) END;

-- A building's own page -> what the city page leaves out: where it is, when it was built, and the bathrooms and size of each floor plan and of
-- each single unit that is free. robots.txt allows the page. Seen on six pages on 2026-12-23: all gave the street, ZIP code and place on the
-- map, and bathrooms for every plan; two of six a year built. A unit has the unit_rental_id of the city page, and the rent there is its
-- total_price, or its price where there is none. Free now or from a date the page gives: both count as available.
-- The page's data holds the building twice; the second time its lists are only references ("$49:props:..."), so the line is chosen by a real list.
-- It need not start its line: after a long text the site starts the next piece of data with no line break, as on 18 of 68 pages read.
CREATE OR REPLACE MACRO apartmentlist_has_details(p_url) AS regexp_matches(p_url, '^https://www\.apartmentlist\.com/[a-z]{2}/[a-z0-9-]+/[^/?#]+$')
  AND NOT starts_with(split_part(p_url, '/', -1), 'page-');
CREATE OR REPLACE MACRO apartmentlist_details(p_file) AS TABLE
WITH pages AS (
  SELECT fetched_at, TRY_CAST(nullif(regexp_extract(next_stream(body), '(?m)(\["\$",[^\n]*"available_units":\[[^\n]*)$', 1),
    '') AS JSON)->'$[3].listing' AS b
  FROM read_parquet(p_file)
), landed AS (  -- step one: the facts of the building by name, never the manager, a phone number or the long description
  SELECT fetched_at, without_contacts({
           'rental_id': b->>'$.rental_id', 'name': b->>'$.display_name', 'rental_type': b->>'$.rental_type',
           'place': {'street': b->>'$.street', 'zip_code': b->>'$.zip', 'latitude': b->>'$.lat', 'longitude': b->>'$.lon'},
           'year_built': b->>'$.year_built', 'units_in_building': b->>'$.total_units_count',
           'plans': list_transform(from_json(b->'$.available_units', '["JSON"]'), lambda plan: {
             'name': plan->>'$.name', 'bed': plan->>'$.bed', 'bath': plan->>'$.bath', 'sqft': plan->>'$.sqft', 'sqft_max': plan->>'$.sqft_max',
             'units': list_transform(from_json(plan->'$.units', '["JSON"]'), lambda u: {
               'unit_rental_id': u->>'$.unit_rental_id', 'display_name': u->>'$.display_name', 'sqft': u->>'$.sqft', 'price': u->>'$.price',
               'total_price': u->>'$.total_price', 'availability': u->>'$.availability', 'available_on': u->>'$.available_on'})}),
           -- its own gallery, in the page's order, at the address and size the page itself uses for them
           'photos': list_transform(coalesce(from_json(b->'$.all_photos[*].id', '["VARCHAR"]'), []), lambda id:
             concat('https://cdn.apartmentlist.com/image/upload/c_fill,dpr_auto,f_auto,g_center,h_415,q_auto,w_640/', id, '.jpg')),
           'amenities': list_sort(list_distinct(list_concat(coalesce(from_json(b->'$.unit_amenities[*].display_name', '["VARCHAR"]'), []),
             coalesce(from_json(b->'$.community_amenities[*].display_name', '["VARCHAR"]'), [])))),
           -- the site writes "$$50 per applicant" for "$50 per applicant", and some managers only "300.00"
           'terms': list_transform(list_filter([
             {'what': 'Lease Length', 'said': b->>'$.lease_terms_text'}, {'what': 'Security Deposit', 'said': b->>'$.deposit_fee_text'},
             {'what': 'Application Fee', 'said': b->>'$.application_fee_text'}, {'what': 'Move-in Fee', 'said': b->>'$.move_in_fees_text'},
             {'what': 'Utilities Included', 'said': b->>'$.utilities_included_text'}, {'what': 'Pet Rent', 'said': b->>'$.pet_policies.general.rent'},
             {'what': 'Pet Fee', 'said': b->>'$.pet_policies.general.fee'}, {'what': 'Pet Deposit', 'said': b->>'$.pet_policies.general.deposit'},
             {'what': 'Pet Limit', 'said': b->>'$.pet_policies.general.limit'},
             {'what': 'Pet Restrictions', 'said': b->>'$.pet_policies.general.restrictions'}],
             lambda t: coalesce(t.said, '') <> ''),
             lambda t: concat(t.what, ': ', CASE WHEN t.what <> 'Pet Limit' AND regexp_matches(t.said, '^\d+(\.\d+)?$') THEN '$' ELSE '' END,
               replace(t.said, '$$', '$')))}::JSON) AS facts
  FROM pages
), parsed AS (  -- step two: the columns read from it
  SELECT fetched_at, facts, from_json(facts->'$.plans', '[{"name":"VARCHAR","bed":"DOUBLE","bath":"DOUBLE","sqft":"DOUBLE","sqft_max":"DOUBLE",
    "units":[{"unit_rental_id":"VARCHAR","display_name":"VARCHAR","sqft":"DOUBLE","price":"DOUBLE","total_price":"DOUBLE","availability":"VARCHAR"}]}]') AS p
  FROM landed
), sized AS (  -- no home is under 100 square feet, and 0 dollars is no rent
  SELECT fetched_at, facts, list_transform(p, lambda plan: {'bedrooms': plan.bed, 'bathrooms': nullif(plan.bath, 0),
    'sqft': CASE WHEN plan.sqft >= 100 THEN plan.sqft WHEN plan.sqft_max >= 100 THEN plan.sqft_max END::INTEGER,
    'sqft_max': CASE WHEN plan.sqft_max >= 100 THEN plan.sqft_max WHEN plan.sqft >= 100 THEN plan.sqft END::INTEGER,
    'free': list_transform(list_filter(plan.units, lambda u: u.availability = 'available'), lambda u: {'unit_id': u.unit_rental_id,
      'title': concat('Unit ', u.display_name), 'sqft': CASE WHEN u.sqft >= 100 THEN u.sqft END::INTEGER,
      'rent_usd': round(coalesce(nullif(u.total_price, 0), nullif(u.price, 0)))::INTEGER})}) AS p
  FROM parsed
)
SELECT 'apartmentlist' AS source, fetched_at AS read_at,
       CASE WHEN left(facts->>'$.place.street', 1) BETWEEN '0' AND '9' THEN plain_text(facts->>'$.place.street') END AS address,
       zip5(facts->>'$.place.zip_code') AS zip_code, nullif(TRY_CAST(facts->>'$.place.latitude' AS DOUBLE), 0) AS latitude,
       nullif(TRY_CAST(facts->>'$.place.longitude' AS DOUBLE), 0) AS longitude, TRY_CAST(facts->>'$.year_built' AS INTEGER) AS year_built,
       list_transform(p, lambda plan: {'bedrooms': plan.bedrooms, 'bathrooms': plan.bathrooms, 'sqft': plan.sqft, 'sqft_max': plan.sqft_max,
         'rent_usd': list_min([u.rent_usd FOR u IN plan.free]), 'rent_max_usd': list_max([u.rent_usd FOR u IN plan.free]),
         'available': len(plan.free)::INTEGER}) AS plans,
       -- a unit without a size of its own has its plan's, where the plan has only one
       flatten(list_transform(p, lambda plan: list_transform(plan.free, lambda u: {'unit_id': u.unit_id, 'title': u.title, 'bedrooms': plan.bedrooms,
         'bathrooms': plan.bathrooms, 'sqft': coalesce(u.sqft, CASE WHEN plan.sqft = plan.sqft_max THEN plan.sqft END), 'rent_usd': u.rent_usd}))) AS units,
       nullif(list_concat(coalesce(from_json(facts->'$.amenities', '["VARCHAR"]'), []), coalesce(from_json(facts->'$.terms', '["VARCHAR"]'), [])),
       []) AS features,
       facts::VARIANT AS facts
FROM sized;
