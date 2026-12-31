-- How much of what there is was read: what each site says it has against what we hold, and the homes the Census Bureau
-- counts against the home records. Nothing here is stored. Goes online for nothing.

-- Each reading as it stands. Only the pages its first page speaks of count: an older, longer reading may have left more. And of its
-- later pages only those still fresh: what was read days ago is no longer shown, and is there to be read again.
CREATE OR REPLACE MACRO readings_as(p_readings) AS TABLE
WITH pages AS (
  SELECT t.*, detail->>'$.kind' AS kind, detail->>'$.leaves_out' AS leaves_out, s.reported, coalesce(s.pages, 1) AS page_count, s.filters
  FROM fetch_tasks t LEFT JOIN site_totals s ON s.reading = t.area
  WHERE list_contains(p_readings, t.area) AND starts_with(t.task, 'page|') AND t.place <= coalesce(s.pages, 1)
    AND CASE WHEN t.place > 1 AND t.state IN ('done', 'failed') THEN t.due_again > now() ELSE true END
), held AS (  -- a building is one listing to a site, however many units we read from it
  SELECT p.area AS reading, count(DISTINCT l.source_url)::INTEGER AS read,
         -- whether every one of them says its ZIP code, or had it looked up: only then can the reading answer for one ZIP code
         bool_and(CASE WHEN l.zip_code IS NULL THEN geocode_key(l.address, l.city, l.state, l.zip_code)
         IN (SELECT asked FROM geocodes WHERE zip_code IS NOT NULL) ELSE true END) AS zip_codes_known
  FROM pages p JOIN listings l ON p.task = concat('page|', l.page)
  WHERE NOT coalesce(l.from_nearby, false) GROUP BY ALL  -- what a site adds from elsewhere is not in its total
)
SELECT p.area AS reading, p.source, first(p.label) AS name, first(p.kind) AS kind, first(p.leaves_out) AS leaves_out, first(p.filters) AS filters,
       first(p.reported) AS reported, first(p.page_count) AS pages, coalesce(first(h.read), 0) AS read,
       coalesce(first(h.zip_codes_known), true) AS zip_codes_known,
       count(p.task) FILTER (state = 'done')::INTEGER AS pages_read, count(p.task) FILTER (state = 'failed')::INTEGER AS pages_failed,
       count(p.task) FILTER (state IN ('due', 'running'))::INTEGER AS pages_loading, pages_read + pages_failed + pages_loading AS pages_asked,
       coalesce(bool_or(contains(p.error, 'refused')), false) AS refused,
       -- a page that gave neither a count nor a home is a town with none, or a site that changed its page: nobody can tell which
       pages_read > 0 AND first(p.reported) IS NULL AND coalesce(first(h.read), 0) = 0 AS said_nothing,
       pages_read >= first(p.page_count) AND NOT said_nothing AS complete, bool_and(p.due_again > now()) AS fresh
FROM pages p LEFT JOIN held h ON h.reading = p.area GROUP BY p.area, p.source;

-- The first pages a question needs, for all its areas in one go (p_asks: see site_pages). A site read whole and lately for this or something broader is not
-- asked again: `covered_by`
-- is that reading, and everything that fits the question is already among its homes.
CREATE OR REPLACE MACRO first_pages(p_asks) AS TABLE
WITH asked AS (FROM site_pages(p_asks)),
whole AS (
  SELECT s.area, r.source, reading, zip_codes_known, filters_from(r.filters) AS broad
  FROM readings_as((SELECT list(s.reading ORDER BY s.reading) FROM site_totals s WHERE s.area IN (SELECT area FROM asked))) r JOIN site_totals s USING (reading)
  WHERE complete AND fresh AND coalesce(read >= r.reported / 2, true)
)
SELECT a.n, a.source, a.name, a.url, a.leaves_out, a.filters::JSON::VARCHAR AS filters, a.area, a.reading,
       c.covered_by
FROM asked a LEFT JOIN (  -- its own reading before another
  SELECT a.n, a.reading, arg_min(w.reading, {'another': w.reading <> a.reading, 'reading': w.reading}) AS covered_by
  -- of the areas this ask names, and no other's: a site may name one by its ZIP code where another names the city
  FROM asked a JOIN (SELECT DISTINCT n, area FROM asked) named USING (n) JOIN whole w ON w.source = a.source AND w.area = named.area
  WHERE filters_cover(w.broad, a.filters)
    -- a reading of the whole city stands in for one ZIP code only if its homes can be told apart by ZIP code
    AND CASE WHEN a.filters.zip_code IS NOT NULL AND w.broad.zip_code IS NULL THEN w.zip_codes_known ELSE true END
  GROUP BY a.n, a.reading
) c USING (n, reading) ORDER BY a.n, a.source, a.reading;

-- One line per site for a set of readings. Complete: every page was read, and gave about as many homes as the site says. A
-- site may show one home on two pages and so another on none, or list lots and rooms, which are left out.
CREATE OR REPLACE MACRO site_coverage(p_readings) AS TABLE
SELECT * EXCLUDE (every_page) RENAME (whole AS complete) FROM (
SELECT r.source, first(name) AS name, kind, sum(reported)::INTEGER AS reported, sum(read)::INTEGER AS read, bool_and(r.complete) AS every_page, every_page
  AND coalesce(sum(r.read) >= 0.9 * sum(r.reported) - 3, true) AS whole,
       -- pages there are that we could still read
       sum(CASE WHEN s.closed_until > now() THEN 0 ELSE greatest(least(r.pages, s.pages) - pages_asked, 0) END)::INTEGER AS unread,
       CASE WHEN whole THEN NULL WHEN every_page THEN 'every page was read, but some of what it lists came twice or is not a home' WHEN sum(pages_loading) > 0
         THEN 'still loading' WHEN bool_or(refused) THEN 'the site refused'
            WHEN bool_or(r.said_nothing) THEN 'its page gave neither a count nor a home: it has none here, or its page has changed'
            WHEN sum(pages_failed) > 0 AND unread = 0 THEN concat(sum(pages_failed), ' of its pages could not be read')
            WHEN unread = 0 THEN concat('we stop at ', first(s.pages), ' pages of one list')
              ELSE concat(sum(pages_read), ' of its ', sum(r.pages), ' pages were read', CASE WHEN sum(pages_failed) > 0
                THEN concat(', and ', sum(pages_failed), ' could not be') ELSE '' END) END AS why_not,
       max(leaves_out) AS leaves_out, bool_and(filters = no_filters()::JSON) AS whole_city,
       -- set so in db/carry_on.sql: we do not ask it, and it has not failed
       coalesce(first(s.closed_because) = 'not read from this host', false) AS closed_here
FROM readings_as(p_readings) r JOIN fetch_sources s USING (source) GROUP BY r.source, kind) ORDER BY kind, source;

-- The homes the Census Bureau counts in some ZIP codes (zip_middles, as expected_homes gives for one), and the home
-- records read for them. expected NULL: ZIP codes it has no count for.
CREATE OR REPLACE MACRO record_coverage(p_zips) AS TABLE
SELECT (SELECT nullif(sum(homes), 0) FROM zip_middles WHERE list_contains(p_zips, zip_code))::INTEGER AS expected,
       (SELECT coalesce(sum(homes), 0) FROM record_zips WHERE list_contains(p_zips, zip_code))::INTEGER AS read,
       (SELECT count(task) FROM fetch_tasks WHERE task IN (SELECT concat('zip|', unnest(p_zips))) AND state <> 'done') = 0 AS complete;
