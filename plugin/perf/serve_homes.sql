-- The homes' process as the speed tests run it: every table, macro and route the plugin has, over the made-up homes of homes.sql and the
-- real map. Nothing goes online: what would is answered here, so the times are the database's own.
.bail on
SET threads = 2;  -- as many as the smallest machine that runs these tests has, so that a plan is the same everywhere
LOAD quackapi;
CREATE MACRO html_unescape(s) AS replace(replace(replace(replace(replace(s, '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&');
CREATE MACRO html_extract_text(html, xpath) AS []::VARCHAR[];
CREATE MACRO xml_extract_elements(html, xpath) AS []::VARCHAR[];
CREATE MACRO parse_html(html) AS html;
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
.read db/4_map.sql
.read db/3_homes.sql
.read db/5_coverage.sql
.read db/6_areas.sql
.read db/7_criteria.sql
-- In place of the network: a page somebody made up, and a Census Bureau that knows every address.
CREATE TABLE made_up_pages (url VARCHAR, status INTEGER, headers VARCHAR, body VARCHAR);
CREATE MACRO is_challenge(body) AS coalesce(contains(body, 'Just a moment'), false);
CREATE MACRO page_answer(p_url, p_city, p_state, p_kind) AS TABLE
SELECT p_url AS url, p_city AS city, p_state AS state, p_kind AS kind, now() AS fetched_at, status, url AS final_url, 'text/html' AS content_type, headers, body FROM made_up_pages WHERE url = p_url;
CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE SELECT 30.2672 AS latitude, -97.7431 AS longitude, p_address AS matched;
CREATE OR REPLACE MACRO placed_addresses(p_file) AS TABLE
SELECT asked, 30.3 AS latitude, -97.7 AS longitude, zip_code, now() AS looked_up_at, 'census' AS placed_by FROM read_csv(p_file, header = false, all_varchar = true, names = ['asked', 'street', 'city', 'state', 'zip_code']);
.read plugin/perf/homes.sql
.read db/routes/plugin.sql
.read db/routes/homes.sql
.read db/routes/places.sql
.read db/routes/fetch.sql
.read plugin/perf/plan.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET VARIABLE port = getenv('QUACK_PORT')::INTEGER;
SELECT listen_url FROM quackapi_serve(getvariable('port'), host := '127.0.0.1', worker_threads := 64, max_pending_requests := 1024,
  query_timeout_ms := 120000, max_response_bytes := 67108864, access_log := 'false', http_client := 'httplib');
