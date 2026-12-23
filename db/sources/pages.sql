-- Every listing site as one: each union has one line per site and nothing else about it. What a site is like is in its own
-- file (README.md says how to add one). Each line gives nothing unless it is asked for its own source.

-- The addresses to ask for one page of one city, p_kind 'rent' or 'sale', with the question's filters (db/sources/filters.sql).
-- `filters` in the answer is what the site is really asked for: it may be able to do only some, or need several addresses.
-- One site asked one thing about one city is a reading, and `reading` is its name whatever the page. leaves_out: homes that
-- could fit but that these addresses do not show.
CREATE OR REPLACE MACRO site_pages(p_city, p_state, p_kind, p_page, p_filters) AS TABLE
-- The filters are worked out once, in a step of their own: handed on as an expression, they were spelled out again at each of the forty
-- places a site's macro names them, and reading that took DuckDB longer than anything a search then did with it.
WITH asked AS (SELECT p_filters AS wanted
), sites AS (
  SELECT 'apartmentlist' AS source, 'Apartment List' AS name, unnest(apartmentlist_asks(wanted)) AS filters, NULL::VARCHAR AS leaves_out FROM asked
  UNION ALL SELECT 'rentable', 'Rentable', unnest(rentable_asks(wanted)), rentable_leaves_out(wanted) FROM asked
  UNION ALL SELECT 'xome', 'Xome', unnest(xome_asks(wanted)), NULL FROM asked
  UNION ALL SELECT 'coldwellbanker', 'Coldwell Banker', unnest(coldwellbanker_asks(wanted)), NULL FROM asked
  UNION ALL SELECT 'fsbo', 'FSBO.com', unnest(fsbo_asks(wanted)), NULL FROM asked
), towns AS (  -- the city asked for, and a made-up one: where both give one address, the site's address does not name the city
  SELECT *, unnest([city_slug(p_city), 'zz']) AS town, state_slug(p_state) AS in_state, unnest([true, false]) AS real FROM sites
), addresses AS (
  SELECT source, name, filters, leaves_out, real, CASE source
      WHEN 'apartmentlist' THEN apartmentlist_url(town, in_state, p_kind, p_page, filters)
        WHEN 'rentable' THEN rentable_url(town, in_state, p_kind, p_page, filters)
      WHEN 'xome' THEN xome_url(town, in_state, p_kind, p_page, filters) WHEN 'coldwellbanker' THEN coldwellbanker_url(town, in_state, p_kind, p_page, filters)
      WHEN 'fsbo' THEN fsbo_url(town, in_state, p_kind, p_page, filters) END AS url
  FROM towns
), pages AS (
  SELECT source, name, filters, leaves_out, max(url) FILTER (real) AS url, min(url) = max(url) AS any_city FROM addresses GROUP BY ALL
)
-- A page is asked for once, whatever city the person put beside its ZIP code: where a site's address for a ZIP code does not
-- name the city (any_city), the ZIP code stands in the area's name in place of the city.
SELECT source, name, filters, url, leaves_out, concat_ws('|', CASE WHEN any_city AND filters.zip_code IS NOT NULL THEN filters.zip_code
  ELSE city_key(p_city) END, upper(p_state), p_kind) AS area, concat_ws('|', area, source, filters::JSON) AS reading
FROM pages WHERE url IS NOT NULL ORDER BY source, url;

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
