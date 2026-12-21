-- The pages to read for one city; p_kind is 'rent' or 'sale'.
-- Only sites that answered a plain request and whose robots.txt allows these paths (checked 2026-12-21).
-- No site here gives homes for sale yet, so 'sale' lists nothing.
CREATE OR REPLACE MACRO city_pages(p_city, p_state, p_kind) AS TABLE
WITH place AS (
  SELECT p_city AS city, upper(p_state) AS state, p_kind AS kind,
         trim(regexp_replace(lower(replace(p_city, '.', '')), '[^a-z0-9]+', '-', 'g'), '-') AS city_slug, regexp_replace(lower(p_state), '[^a-z]', '', 'g') AS state_slug
), pages AS (SELECT unnest(range(1, 4))::INTEGER AS page)
SELECT 'zumper' AS source, page, concat('https://www.zumper.com/apartments-for-rent/', city_slug, '-', state_slug, CASE WHEN page > 1 THEN concat('?page=', page) END) AS url, city, state, kind
FROM place, pages WHERE kind = 'rent'
UNION ALL
SELECT 'apartmentlist', page, concat('https://www.apartmentlist.com/', state_slug, '/', city_slug, CASE WHEN page > 1 THEN concat('/page-', page) END), city, state, kind
FROM place, pages WHERE kind = 'rent';

-- A page asked for in the last 24 hours is not asked for again, whatever the site answered.
CREATE OR REPLACE MACRO due_pages(p_city, p_state, p_kind) AS TABLE
FROM city_pages(p_city, p_state, p_kind) c WHERE NOT EXISTS (FROM raw_pages r WHERE r.url = c.url AND r.fetched_at > now() - INTERVAL 24 HOURS);
