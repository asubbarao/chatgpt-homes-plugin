-- The homes' process as the tests run it: every table, macro and route that needs neither the network nor an extension but quackapi,
-- in memory, and one route more, /test/run, which runs whatever SQL a test makes its homes with. Only tests ever start it.
.bail on
SET threads = 1;
LOAD quackapi;
.shell mkdir -p data/addresses data/asked
-- html_unescape comes with DuckDB's inet extension, which is not installed everywhere: a stand-in for the few entities the made-up pages have.
CREATE MACRO html_unescape(s) AS replace(replace(replace(replace(replace(s, '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&');
.read db/addresses.sql
.read db/static/read.sql
.read db/0_control.sql
.read db/2_landed.sql
.read db/sources/filters.sql
.read db/sources/facts.sql
.read db/sources/apartmentlist.sql
.read db/sources/rentable.sql
.read db/sources/xome.sql
.read db/sources/coldwellbanker.sql
.read db/sources/fsbo.sql
.read db/sources/pages.sql
.read db/sources/records.sql
.read db/sitemap.sql
.read db/asks.sql
.read db/4_map.sql
.read db/3_homes.sql
.read db/5_coverage.sql
.read db/6_areas.sql
.read db/7_criteria.sql
SET GLOBAL parquet_metadata_cache = true;  -- as db/load.sql ends
-- Tests place their own made-up school; the real map of the country is asked only where a test says so.
CREATE TABLE real_map AS SELECT getenv('REAL_MAP') = 'yes' AS asked; -- a table, as a variable is only seen by the connection that set it
ALTER VIEW static_points RENAME TO every_point;
CREATE VIEW static_points AS FROM every_point WHERE (SELECT asked FROM real_map);
-- In place of db/1_raw.sql: the pages a test made up, as the sites would answer.
CREATE TABLE made_up_pages (url VARCHAR, status INTEGER, headers VARCHAR, body VARCHAR);
-- In place of curl saving a sitemap file: a test writes the file itself and makes up how the site answered.
CREATE OR REPLACE MACRO sitemap_saved(p_url, p_file) AS TABLE SELECT status, headers->>'$.retry-after[0]' AS retry_after FROM made_up_pages WHERE url = p_url;
CREATE MACRO is_challenge(body) AS coalesce(contains(body, 'Just a moment'), false);
CREATE MACRO page_answer(p_url, p_city, p_state, p_kind) AS TABLE
SELECT p_url AS url, p_city AS city, p_state AS state, p_kind AS kind, now() AS fetched_at, status, url AS final_url, 'text/html' AS content_type, headers, body
  FROM made_up_pages WHERE url = p_url;
.read db/routes/plugin.sql
.read db/routes/homes.sql
.read db/routes/on_map.sql
.read db/routes/saved.sql
.read db/static/ask.sql
.read db/routes/map.sql
.read db/routes/places.sql
.read db/routes/fetch.sql
.read db/routes/sitemap.sql
CREATE GROUP test WITH (prefix='/test', auth=plugin);
CREATE ROUTE test_run POST '/run' GROUP test BODY TYPE '{"sql":"VARCHAR"}' AS SELECT answered(quackapi_selfdispatch($body.sql)) AS rows;
.read db/routes/server.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET VARIABLE port = getenv('QUACK_PORT')::INTEGER;
SELECT listen_url FROM quackapi_serve(getvariable('port'), host := '127.0.0.1', worker_threads := 64, max_pending_requests := 1024, keep_alive_timeout_sec := 1,
  query_timeout_ms := 120000, max_response_bytes := 67108864, access_log := 'false', http_client := 'httplib');
.read db/log.sql
