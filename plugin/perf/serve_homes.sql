-- The homes' process as the speed tests run it.
.read plugin/perf/load.sql
SELECT subject FROM quackapi_add_api_key('plugin', getenv('QUACK_KEY'), 'plugin');
SET VARIABLE port = getenv('QUACK_PORT')::INTEGER;
SELECT listen_url FROM quackapi_serve(getvariable('port'), host := '127.0.0.1', worker_threads := 64, max_pending_requests := 1024,
  query_timeout_ms := 120000, max_response_bytes := 67108864, access_log := 'false', http_client := 'httplib');
.read db/log.sql
