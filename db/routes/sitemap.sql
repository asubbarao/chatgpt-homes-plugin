-- Reading the sites' sitemaps over Quack API: what plugin/src/fetch.ts asks for a task 'sitemap|<address>'. Each file is one small task
-- of the control table, as a page is. Needs db/routes/fetch.sql (its group), db/sitemap.sql and webbed.

-- The files to start from, one per site.
CREATE OR REPLACE ROUTE fetch_town_sitemaps POST '/town_sitemaps' GROUP fetch AS FROM town_sitemaps;

-- Saves one file under data/sitemaps/<site>/ and says how the site answered. The file's name is worked out in the call itself and again
-- beside it: read_blob, which runs curl, takes no column of another table.
CREATE OR REPLACE MACRO sitemap_file(p_source, p_url) AS
  concat('data/sitemaps/', regexp_replace(p_source, '[^a-z]', '', 'g'), '/', md5(p_url), CASE WHEN ends_with(p_url, '.gz') THEN '.xml.gz' ELSE '.xml' END);
CREATE OR REPLACE ROUTE fetch_sitemap POST '/sitemap' GROUP fetch BODY TYPE '{"source":"VARCHAR","url":"VARCHAR"}' AS
SELECT sitemap_file($body.source, $body.url) AS file, status, retry_after FROM sitemap_saved($body.url, sitemap_file($body.source, $body.url));

-- The files a saved index names that are worth reading.
CREATE OR REPLACE ROUTE fetch_sitemap_names POST '/sitemap_names' GROUP fetch BODY TYPE '{"source":"VARCHAR","file":"VARCHAR"}' AS
  FROM town_files($body.source, $body.file);

-- The towns of a saved file in place of what was read from that address before. Both steps or neither.
CREATE OR REPLACE ROUTE fetch_land_towns POST '/land_towns' GROUP fetch BODY TYPE '{"source":"VARCHAR","url":"VARCHAR","file":"VARCHAR"}' AS
SELECT unnest(from_json(answered(quackapi_selfdispatch(concat('BEGIN; DELETE FROM site_towns WHERE listed_in = ', quoted($body.url),
  '; INSERT INTO site_towns BY NAME SELECT *, ', quoted($body.url),
  ' AS listed_in, now() AS read_at FROM towns_listed(', quoted($body.source), ', ', quoted($body.file),
  '); COMMIT; SELECT count(zip_code) AS towns FROM site_towns WHERE listed_in = ', quoted($body.url)))), '[{"towns":"INTEGER"}]'), recursive := true);
