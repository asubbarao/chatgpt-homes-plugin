-- The map's own Quack API process: the map's routes, and the one that runs SQL ChatGPT wrote. plugin/src/quack.ts starts it from
-- the repo folder. QUACK_KEY is the key a request must carry, QUACK_PORT where it listens, QUACK_FOLDER the repo folder.
.bail on
-- One thread for each question, as each has a worker of its own. With two, 2 to 5 of 45 questions asked nine at a time ran out of memory, and a count
-- over the whole country took 540 ms in place of 390. Set here and not in quackapi_serve(threads := ...), which ended the process one start in five: it
-- changes the threads from one of them.
SET threads = 1;
LOAD quackapi;
.read db/static/ask.sql
.read db/routes/plugin.sql
.read db/asks.sql
.read db/routes/map.sql
.read db/routes/ask.sql
.read db/routes/server.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET temp_directory = '';  -- nothing is written to disk, however large a question's sort
-- From here on only the map's files can be read: not the rest of db/static, which holds facts that are deliberately not searchable.
SET VARIABLE port = getenv('QUACK_PORT')::INTEGER;
-- What it may keep of the map in memory, and a question may use. There are two of these processes, so a small machine gives each less.
SET VARIABLE memory = coalesce(nullif(getenv('MAP_MEMORY'), ''), '512MB');
SET VARIABLE map_folder = getenv('QUACK_FOLDER') || '/db/static/data/ask';
SET allowed_directories = [getvariable('map_folder')];
SET enable_external_access = false;
-- keep_alive_timeout_sec: a connection that is kept open holds a worker while nobody asks anything. At the 10 seconds it is by itself, as many questions
-- at once as workers made some wait for those: five rounds of 16, over the whole country, took 33 s, and take 4.
-- A question that runs longer than ten seconds, or whose answer is larger than 300 kB, is stopped (504 and 507).
SELECT listen_url FROM quackapi_serve(getvariable('port'), host := '127.0.0.1', memory_limit := getvariable('memory'), worker_threads := 16,
  keep_alive_timeout_sec := 1, query_timeout_ms := 10000, max_response_bytes := 300000, cancel_on_disconnect := true, access_log := 'false',
  http_client := 'httplib');
.read db/log.sql
SET lock_configuration = true;
