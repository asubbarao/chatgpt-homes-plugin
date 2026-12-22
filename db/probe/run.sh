#!/bin/bash
cd "$(dirname "$0")/../.."
D="$(python3 -c 'import duckdb_cli,os;print(os.path.join(os.path.dirname(duckdb_cli.__file__),"duckdb"))')"; $D --version
$D -c "INSTALL quackapi FROM community" 
export QUACK_KEY=k MAP_PORT=8099 MAP_FOLDER=$PWD/db/static/data/ask
start() { mkfifo /tmp/in$1; (ulimit -v $2; exec $D :memory: < /tmp/in$1 > /tmp/log$1 2>&1) & exec 9>/tmp/in$1; echo ".read db/serve_map.sql" >&9
  for i in $(seq 100); do curl -sf http://127.0.0.1:8099/health >/dev/null && break; sleep 0.1; done; P=$(pgrep -n -f duckdb_cli/duckdb); cat /tmp/log$1; grep -E 'VmPeak|VmRSS' /proc/$P/status; }
U=http://127.0.0.1:8099; c() { echo "--- $*"; curl -sS -m 20 -w '\n%{http_code} %{time_total}s\n' -H 'X-API-Key: k' -H 'Content-Type: application/json' "$@" | cut -c1-700; }
ask() { python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1" > /tmp/b; echo "--- $1"; curl -sS -m 25 -w '\n%{http_code} %{time_total}s\n' -H 'X-API-Key: k' -H 'Content-Type: application/json' -d @/tmp/b $U/map/ask | cut -c1-500; }
start 1 unlimited
curl -s -w '%{http_code}\n' $U/map/tags; c $U/map/tags; c $U/map/dictionary
c -d '{"areas":["78704","Austin, TX","nope"]}' $U/map/areas; c -d '{"areas":7}' $U/map/areas; c -d '{}' $U/map/areas
c -d '{"doors":[{"latitude":30.2672,"longitude":-97.7431},{"latitude":40.75,"longitude":-73.99}],"kinds":["park","grocery"]}' $U/map/walks
ask "SELECT state, count(*) AS n, sum(people) AS p, avg(rent) AS r FROM areas WHERE kind='zip' GROUP BY 1 ORDER BY n DESC LIMIT 2; "
for q in "SELECT 1 -- c" "DROP VIEW areas" "SELECT 1; SELECT 2" "SELEC 1" "SELECT quackapi_selfdispatch('CREATE TABLE x AS SELECT 1')" "SELECT * FROM QuackAPI_stop()" "SELECT * FROM query('SELECT 1')" "SELECT 'a'.quackapi_selfdispatch()" \
 "SELECT * FROM read_text('/etc/passwd')" "SELECT * FROM quackapi_routes()" "SELECT rent_usd FROM areas" "SELECT 1) UNION ALL (SELECT 2" "SELECT repeat('x', 2000000) AS big FROM range(20)" "SELECT getenv('QUACK_KEY')" "SELECT * FROM duckdb_settings() WHERE name ILIKE '%quack%'" "SELECT count(*) FROM range(100000000000) a, range(1000) b"; do ask "$q"; done
grep -E 'VmPeak|VmRSS' /proc/$P/status
ask "SELECT len(range(100000000)) AS n"; grep -E 'VmPeak|VmHWM|VmRSS' /proc/$P/status; ask "SELECT 1 AS alive"
echo "=== with a limit on address space"; exec 9>&-; sleep 1; pkill -9 -f duckdb_cli/duckdb; sleep 1
for kb in 2500000 4000000; do echo "== $kb"; rm -f /tmp/in2; start 2 $kb; ask "SELECT len(range(100000000)) AS n"; ask "SELECT len(range(1000000000)) AS n"; ask "SELECT 1 AS alive"; grep -E 'VmPeak|VmHWM' /proc/$P/status; tail -3 /tmp/log2; exec 9>&-; sleep 1; pgrep -f duckdb_cli/duckdb && echo "still there after its input closed"; pkill -9 -f duckdb_cli/duckdb; sleep 1; done
