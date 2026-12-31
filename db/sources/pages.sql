-- Every listing site as one: each union has one line per site and nothing else about it. What a site is like is in its own
-- file (README.md says how to add one). Each line gives nothing unless it is asked for its own source.

-- The addresses to ask for some pages, all worked out in one go: a search of twelve ZIP codes is one question here and not twelve.
-- p_asks: a list of {city, state, kind, page, filters, source}. kind: 'rent' or 'sale'. filters: a question's filters as JSON text
-- (db/sources/filters.sql). source: only this site's, or NULL for every site's. n in the answer is the ask's place in the list.
-- `filters` in the answer is what the site is really asked for: it may be able to do only some, or need several addresses.
-- One site asked one thing about one city is a reading, and `reading` is its name whatever the page. leaves_out: homes that
-- could fit but that these addresses do not show.
CREATE OR REPLACE MACRO site_pages(p_asks) AS TABLE
WITH asked AS (  -- each worked out once, in a step of its own: a macro's argument is written out again at every place that names it
  SELECT n, a.city AS city, upper(a.state) AS state, a.kind AS kind, a.page AS page, a.source AS only_source, city_slug(a.city) AS slug,
    state_slug(a.state) AS in_state, filters_from(a.filters::JSON) AS wanted
  FROM unnest(p_asks) WITH ORDINALITY AS asks(a, n)
), sites AS (
  SELECT n, 'apartmentlist' AS source, 'Apartment List' AS name, unnest(apartmentlist_asks(wanted)) AS filters, NULL::VARCHAR AS leaves_out FROM asked
  UNION ALL SELECT n, 'rentable', 'Rentable', unnest(rentable_asks(wanted)), rentable_leaves_out(wanted) FROM asked
  UNION ALL SELECT n, 'xome', 'Xome', unnest(xome_asks(wanted)), NULL FROM asked
  UNION ALL SELECT n, 'coldwellbanker', 'Coldwell Banker', unnest(coldwellbanker_asks(wanted)), NULL FROM asked
  UNION ALL SELECT n, 'fsbo', 'FSBO.com', unnest(fsbo_asks(wanted)), NULL FROM asked
), ours AS (  -- the city asked for, and a made-up one: where both give one address, the site's address does not name the city
  SELECT sites.*, filters.zip_code AS zip_code, city, state, kind, page, in_state, unnest([slug, 'zz']) AS town, unnest([true, false]) AS real
  FROM sites JOIN asked USING (n) WHERE coalesce(source = only_source, only_source IS NULL)
), theirs AS (  -- the town the site itself files a ZIP code under (site_towns): ours if it is one of them, else the first by name
  SELECT ours.source, ours.zip_code, ours.in_state, ours.town, min({'other': listed.town <> ours.town, 'town': listed.town}).town AS filed_under
  FROM site_towns listed JOIN (SELECT DISTINCT source, zip_code, in_state, town FROM ours) ours
    ON listed.source = ours.source AND listed.zip_code = ours.zip_code AND listed.state = ours.in_state
  GROUP BY ALL
), addresses AS (
  SELECT ours.* EXCLUDE (town, in_state), CASE source
      WHEN 'apartmentlist' THEN apartmentlist_url(coalesce(filed_under, town), in_state, kind, page, filters)
      WHEN 'rentable' THEN rentable_url(coalesce(filed_under, town), in_state, kind, page, filters)
      WHEN 'xome' THEN xome_url(coalesce(filed_under, town), in_state, kind, page, filters)
      WHEN 'coldwellbanker' THEN coldwellbanker_url(coalesce(filed_under, town), in_state, kind, page, filters)
      WHEN 'fsbo' THEN fsbo_url(coalesce(filed_under, town), in_state, kind, page, filters) END AS url
  FROM ours LEFT JOIN theirs USING (source, zip_code, in_state, town)
), pages AS (SELECT * EXCLUDE (url, real), max(url) FILTER (real) AS url, min(url) = max(url) AS any_city FROM addresses GROUP BY ALL)
-- A page is asked for once, whatever city the person put beside its ZIP code: where a site's address for a ZIP code does not
-- name the city (any_city), the ZIP code stands in the area's name in place of the city.
SELECT n, source, name, filters, url, leaves_out, page, concat_ws('|', CASE WHEN any_city AND zip_code IS NOT NULL THEN zip_code
  ELSE city_key(city) END, state, kind) AS area, concat_ws('|', area, source, filters::JSON) AS reading
FROM pages WHERE url IS NOT NULL ORDER BY n, source, page, url;

-- The homes on one saved page.
CREATE OR REPLACE MACRO page_homes(p_source, p_file) AS TABLE
  SELECT * FROM apartmentlist_homes(p_file) WHERE p_source = 'apartmentlist'
  UNION ALL BY NAME SELECT * FROM rentable_homes(p_file) WHERE p_source = 'rentable'
  UNION ALL BY NAME SELECT * FROM xome_homes(p_file) WHERE p_source = 'xome'
  UNION ALL BY NAME SELECT * FROM coldwellbanker_homes(p_file) WHERE p_source = 'coldwellbanker'
  UNION ALL BY NAME SELECT * FROM fsbo_homes(p_file) WHERE p_source = 'fsbo';

-- How many pages the site has for what was asked, and how many homes it says that is. NULL: the page does not say.
CREATE OR REPLACE MACRO page_facts(p_source, p_file) AS TABLE
  SELECT apartmentlist_pages(p_file) AS pages, apartmentlist_total(p_file) AS total WHERE p_source = 'apartmentlist'
  UNION ALL SELECT rentable_pages(p_file), rentable_total(p_file) WHERE p_source = 'rentable'
  UNION ALL SELECT xome_pages(p_file), xome_total(p_file) WHERE p_source = 'xome'
  UNION ALL SELECT coldwellbanker_pages(p_file), coldwellbanker_total(p_file) WHERE p_source = 'coldwellbanker'
  UNION ALL SELECT fsbo_pages(p_file), fsbo_total(p_file) WHERE p_source = 'fsbo';

-- A home's own page, for a site whose list leaves out what the page has. Which addresses have one, and what one saved page says:
-- the columns of `details` in ../2_landed.sql. One line per site that has such pages, as above.
CREATE OR REPLACE MACRO has_detail_page(p_source, p_url) AS CASE p_source WHEN 'rentable' THEN rentable_has_details(p_url)
  WHEN 'apartmentlist' THEN apartmentlist_has_details(p_url) WHEN 'xome' THEN xome_has_details(p_url)
  WHEN 'coldwellbanker' THEN coldwellbanker_has_details(p_url) WHEN 'fsbo' THEN fsbo_has_details(p_url) ELSE false END;
CREATE OR REPLACE MACRO page_details(p_source, p_file) AS TABLE
  SELECT * FROM rentable_details(p_file) WHERE p_source = 'rentable'
  UNION ALL BY NAME SELECT * FROM apartmentlist_details(p_file) WHERE p_source = 'apartmentlist'
  UNION ALL BY NAME SELECT * FROM xome_details(p_file) WHERE p_source = 'xome'
  UNION ALL BY NAME SELECT * FROM coldwellbanker_details(p_file) WHERE p_source = 'coldwellbanker'
  UNION ALL BY NAME SELECT * FROM fsbo_details(p_file) WHERE p_source = 'fsbo';
