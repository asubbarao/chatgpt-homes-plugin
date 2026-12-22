#!/bin/bash
# Each step prints what it got; none stops the ones after it.
cd "$(dirname "$0")/../.."
D="$(command -v duckdb)"; $D --version
q() { echo "--- $1"; shift; "$@" 2>&1 | tail -${LINES_MAX:-12}; }
q "quackapi from community" $D -c "INSTALL quackapi FROM community; LOAD quackapi; SELECT extension_name, extension_version, installed_from, install_mode FROM duckdb_extensions() WHERE extension_name IN ('quackapi','quack');"
q "quack from core" $D -c "INSTALL quack; LOAD quack; SELECT extension_name, extension_version, installed_from FROM duckdb_extensions() WHERE extension_name = 'quack';"
q "plugin extensions" $D -c ".read db/setup.sql" -c "SELECT extension_name, extension_version FROM duckdb_extensions() WHERE loaded;"
$D -c "LOAD quackapi" >/dev/null 2>&1 || { echo "quackapi does not load on this DuckDB"; exit 0; }
cat > /tmp/serve.sql <<'S'
LOAD quackapi;
CREATE TABLE t AS SELECT i AS id, i * 1.5 AS price, i::BIGINT * 10000000000 AS big, DATE '2026-12-22' AS d, [i, i+1] AS l, {'a': i, 'b': NULL} AS s, 1.25::DECIMAL(9,2) AS dec FROM range(5) r(i);
CREATE TABLE land(page VARCHAR, id INTEGER);
INSERT INTO land VALUES ('p', 1), ('p', 2), ('q', 9);
ATTACH ':memory:' AS merged;
CREATE TABLE merged.a AS SELECT 7 AS seven;
CREATE AUTH app AS API_KEY;
SELECT * FROM quackapi_add_api_key('app', 'k', 'node');
CREATE ROUTE types GET '/types' REQUIRE app AS SELECT * FROM t LIMIT 2;
CREATE ROUTE named GET '/named' PARAM name VARCHAR AS FROM query_table($name::VARCHAR);
CREATE ROUTE jsonp POST '/jsonp' PARAM asks VARCHAR AS SELECT unnest($asks::VARCHAR::JSON::STRUCT(kind VARCHAR, n INTEGER)[], recursive := true);
CREATE ROUTE jsonv POST '/jsonv' PARAM asks VARIANT AS SELECT unnest($asks::JSON::STRUCT(kind VARCHAR, n INTEGER)[], recursive := true);
CREATE ROUTE merges POST '/merges' PARAM page VARCHAR PARAM n INTEGER AS
MERGE INTO land USING (SELECT $page::VARCHAR AS page, unnest(range($n::INTEGER))::INTEGER AS id) s ON land.page = s.page AND land.id = s.id
WHEN NOT MATCHED THEN INSERT VALUES (s.page, s.id) WHEN NOT MATCHED BY SOURCE AND land.page = $page::VARCHAR THEN DELETE RETURNING merge_action, land.*;
CREATE ROUTE multi POST '/multi' PARAM page VARCHAR AS SELECT r.status, r.body FROM (SELECT quackapi_selfdispatch(format('BEGIN; DELETE FROM land WHERE page = ''{}''; INSERT INTO land VALUES (''{}'', 42); COMMIT; SELECT count(*) AS n FROM land', replace($page::VARCHAR, '''', ''''''), replace($page::VARCHAR, '''', ''''''))) AS r);
CREATE ROUTE ctas POST '/ctas' PARAM name VARCHAR AS SELECT r.status, r.body FROM (SELECT quackapi_selfdispatch(format('CREATE TABLE merged.{} AS SELECT 1 AS one', $name::VARCHAR)) AS r);
CREATE ROUTE sql POST '/sql' REQUIRE app PARAM sql VARCHAR AS $sql;
CREATE ROUTE slow GET '/slow' TIMEOUT 60 AS SELECT count(*) AS n FROM range(100000000000) a, range(1000) b;
CREATE ROUTE sleepy GET '/sleepy' AS SELECT sleep_ms(1000);
SELECT * FROM quackapi_serve(8099, worker_threads := 128, query_timeout_ms := 5000, max_response_bytes := 1000000, cancel_on_disconnect := true, block := true);
S
$D /tmp/x.duckdb < /tmp/serve.sql > /tmp/serve.log 2>&1 &
P=$!
for i in $(seq 50); do curl -sf http://127.0.0.1:8099/health >/dev/null && break; sleep 0.2; done
c() { echo "--- $*"; curl -sS -m 20 -w '\n%{http_code} %{time_total}s\n' "$@" | cut -c1-900; }
U=http://127.0.0.1:8099; J='Content-Type: application/json'
c $U/types; c -H 'X-API-Key: k' $U/types
c "$U/named?name=merged.a"; c "$U/named?name=t"; c "$U/named?name=nope"
c -H "$J" -d '{"asks":"[{\"kind\":\"park\",\"n\":1}]"}' $U/jsonp; c -H "$J" -d '{"asks":[{"kind":"park","n":1}]}' $U/jsonv
c -H "$J" -d '{"page":"p","n":4}' $U/merges; c -H "$J" -d '{"page":"p"}' $U/multi; c -H "$J" -d '{"name":"b"}' $U/ctas; c "$U/named?name=merged.b"
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"BEGIN; INSERT INTO land VALUES ('"'z'"', 1); SELECT count(*) AS n FROM land; COMMIT"}' $U/sql
c $U/slow
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"SELECT repeat('"'x'"', 5000000) AS x"}' $U/sql
echo "--- rss before / after len(range(1e8))"; grep VmRSS /proc/$P/status
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"SELECT len(range(100000000)) AS n"}' $U/sql; grep -E 'VmRSS|VmHWM' /proc/$P/status
echo "--- 200 at once"; time (seq 200 | xargs -P 64 -I{} curl -s -o /dev/null -w '%{http_code}\n' -H 'X-API-Key: k' $U/types | sort | uniq -c)
echo "--- one kept connection, 500 calls"; time (for i in $(seq 500); do echo "url=$U/named?name=t"; echo 'output=/dev/null'; done | curl -s -K - )
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"SET GLOBAL enable_external_access = false; SET GLOBAL lock_configuration = true"}' $U/sql
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"SELECT * FROM read_text('"'/etc/hostname'"')"}' $U/sql; c "$U/named?name=t"
c -H 'X-API-Key: k' -H "$J" -d '{"sql":"CREATE ROUTE evil GET '"'/evil'"' AS SELECT 1; SELECT * FROM quackapi_routes()"}' $U/sql
echo "--- log"; tail -5 /tmp/serve.log | cut -c1-600; kill $P
