-- What the homes' process holds in the speed tests, and in the data checks: every table, macro and route the plugin has, over the made-up homes of homes.sql and the
-- real map. Nothing goes online: what would is answered here, so the times are the database's own.
.bail on
.shell mkdir -p data/asked
SET threads = 2;  -- as many as the smallest machine that runs these tests has, so that a plan is the same everywhere
LOAD quackapi;
CREATE MACRO html_unescape(s) AS replace(replace(replace(replace(replace(s, '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&');
CREATE MACRO html_extract_text(html, xpath) AS CASE  -- the two scripts that the own pages of homes for sale are read from
  WHEN contains(xpath, '__NEXT_DATA__') THEN list_transform([split_part(html, '<script id="__NEXT_DATA__"', 2)],
    lambda s: split_part(s[strpos(s, '>') + 1:], '</script>', 1))
  WHEN contains(xpath, '__next_f') THEN list_transform(list_filter(string_split(html, '<script>'), lambda s: starts_with(s, 'self.__next_f.push([1,')),
    lambda s: split_part(s, '</script>', 1)) ELSE []::VARCHAR[] END;
CREATE MACRO xml_extract_elements(html, xpath) AS []::VARCHAR[];
CREATE MACRO parse_html(html) AS html;
CREATE MACRO parse_uri(address) AS {'path': concat('/', array_to_string(string_split(string_split(address, '?')[1], '/')[4:], '/'))};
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
.read db/asks.sql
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
CREATE OR REPLACE MACRO census_asked(p_file) AS TABLE SELECT 200 AS response_code;
CREATE OR REPLACE MACRO placed_addresses(p_answer) AS TABLE
SELECT asked, 30.3 AS latitude, -97.7 AS longitude, zip_code, now() AS looked_up_at, 'census' AS placed_by FROM read_csv(replace(p_answer, '.answer', ''), header = false, all_varchar = true, names = ['asked', 'street', 'city', 'state', 'zip_code']);
.read plugin/perf/homes.sql
.read db/routes/plugin.sql
.read db/routes/server.sql
.read db/routes/homes.sql
.read db/routes/on_map.sql
.read db/routes/saved.sql
.read db/static/ask.sql
.read db/routes/map.sql
.read db/routes/places.sql
.read db/routes/fetch.sql
.read plugin/perf/plan.sql
