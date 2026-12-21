-- The pages to read for one city, set by the variables city, state and kind ('rent' or 'sale').
-- Only sites that answered a plain request and whose robots.txt allows these paths (checked 2026-12-21).
-- No site we tried so far gives us homes for sale, so kind = 'sale' lists nothing.
CREATE OR REPLACE VIEW city_pages AS
WITH place AS (
  SELECT getvariable('city') AS city, upper(getvariable('state')) AS state, getvariable('kind') AS kind,
         trim(regexp_replace(lower(replace(city, '.', '')), '[^a-z0-9]+', '-', 'g'), '-') AS city_slug, regexp_replace(lower(state), '[^a-z]', '', 'g') AS state_slug
), pages AS (SELECT unnest(range(1, 4))::INTEGER AS page)
SELECT 'zumper' AS source, page, concat('https://www.zumper.com/apartments-for-rent/', city_slug, '-', state_slug, CASE WHEN page > 1 THEN concat('?page=', page) END) AS url, city, state, kind
FROM place, pages WHERE kind = 'rent'
UNION ALL
SELECT 'apartmentlist', page, concat('https://www.apartmentlist.com/', state_slug, '/', city_slug, CASE WHEN page > 1 THEN concat('/page-', page) END), city, state, kind
FROM place, pages WHERE kind = 'rent';

-- A page asked for in the last 24 hours is not asked for again, whatever the site answered.
CREATE OR REPLACE VIEW due_pages AS
FROM city_pages c WHERE NOT EXISTS (FROM raw_pages r WHERE r.url = c.url AND r.fetched_at > now() - INTERVAL 24 HOURS);
