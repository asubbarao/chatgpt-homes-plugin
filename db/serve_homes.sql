-- The plugin's own Quack API process: searching, places, the map and fetching as routes over the database that holds what was read.
-- plugin/src/quack.ts starts it from the repo folder, on the database file it is given. QUACK_KEY is the key a request must carry
-- and QUACK_PORT where it listens. It listens to this machine only, and none of its routes runs SQL somebody sends.
.bail on
-- On a shared host DuckDB may count processors that are not ours. Here and not in quackapi_serve(threads := ...): see db/serve_sql.sql.
SET VARIABLE threads = coalesce(nullif(getenv('HOMES_THREADS'), '')::INTEGER, current_setting('threads'));
SET threads = getvariable('threads');
-- A question gone wrong fails when it has filled this much of the disk, not when it has filled the disk.
SET VARIABLE memory = coalesce(nullif(getenv('HOMES_MEMORY'), ''), '3GB');
SET memory_limit = getvariable('memory');
-- A saved page is read a few times as it lands and never again, and DuckDB kept every one in memory: 4 MB with each city searched. Without
-- that a search is no slower (14 cities on GitHub's machine, 8 to 11 s each against 10 to 14).
SET GLOBAL enable_external_file_cache = false;
.shell rm -rf data/addresses data/asked; mkdir -p data/raw data/records data/addresses data/asked
SET temp_directory = 'data/landed.duckdb.tmp';
SET max_temp_directory_size = '2GB';
SET VARIABLE closed = list_filter(list_transform(string_split(coalesce(getenv('HOMES_CLOSED_SOURCES'), ''), ','), lambda s: trim(s)), lambda s: s <> '');
SET VARIABLE records_at_once = nullif(getenv('HOMES_RECORDS_AT_ONCE'), '')::INTEGER;
.read db/load.sql
.read db/carry_on.sql
.read db/static/ask.sql
LOAD quackapi;
.read db/routes/plugin.sql
.read db/routes/homes.sql
.read db/routes/on_map.sql
.read db/routes/saved.sql
.read db/routes/map.sql
.read db/routes/places.sql
.read db/routes/fetch.sql
.read db/routes/sitemap.sql
.read db/routes/server.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET VARIABLE port = getenv('QUACK_PORT')::INTEGER;
-- worker_threads: every request under way holds one, and a fetch is a request for as long as its site takes. So as many as all sources that are read
-- from here may have open (db/0_control.sql), and 16 for questions. No more than that: each keeps a little of the memory it was given back, and
-- after eight cities 128 of them held 40 MB more than 40 did, and were no faster.
-- keep_alive_timeout_sec: as in db/serve_sql.sql, a connection kept open holds one of them for nothing.
-- A site and the Census Bureau are given 30 seconds, so nothing honest takes two minutes.
SET VARIABLE workers = (SELECT sum(at_once)::INTEGER + 16 FROM fetch_sources WHERE closed_because IS DISTINCT FROM 'not read from this host');
SELECT listen_url FROM quackapi_serve(getvariable('port'), host := '127.0.0.1', worker_threads := getvariable('workers'),
  max_pending_requests := 1024, keep_alive_timeout_sec := 1, query_timeout_ms := 120000, max_response_bytes := 67108864, access_log := 'false',
  http_client := 'httplib');
.read db/log.sql
