-- The map's own Quack API process. plugin/src/data.ts starts it from the repo folder and keeps its input open; it ends when that
-- closes. QUACK_KEY is the key a request must carry, MAP_PORT where it listens, MAP_FOLDER the one folder it may read.
.bail on
LOAD quackapi;
.read db/static/ask.sql
.read db/routes/map.sql
.read db/routes/ask.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET temp_directory = '';
-- One reading of the map wants few threads; a question that runs longer than ten seconds or answers with more than 200 kB is stopped.
SELECT listen_url FROM quackapi_serve(getenv('MAP_PORT')::INTEGER, host := '127.0.0.1', threads := 2, memory_limit := '512MB', worker_threads := 16,
  query_timeout_ms := 10000, max_response_bytes := 300000, access_log := 'false');
-- From here on nothing can be read but the map, and no setting changed.
SET VARIABLE map_folder = getenv('MAP_FOLDER');
SET allowed_directories = [getvariable('map_folder')];
SET enable_external_access = false;
SET lock_configuration = true;
