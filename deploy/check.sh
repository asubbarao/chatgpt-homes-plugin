#!/bin/sh
# The last check before a version goes live, on a machine that has DuckDB with its extensions (`npm run extensions` once).
# It runs what a machine without them cannot: the server as a whole over Quack API, and the questions to the map.
# deploy/railway.sh runs it by itself and sends nothing if it fails. With the whole of `npm run verify`: sh deploy/check.sh all
set -eu
cd "$(dirname "$0")/../plugin"
for extension in quackapi spatial webbed; do
  duckdb -no-agent -c "LOAD $extension" > /dev/null 2>&1 || { echo "DuckDB cannot load $extension here: npm run extensions" >&2; exit 1; }
done
[ -d node_modules ] || npm ci
if [ "${1:-}" = all ]; then npm run verify; else node build.mjs && npx vitest run test/server.test.ts && npm run eval:ci; fi
echo "Checked: $(git rev-parse --short=7 HEAD 2> /dev/null || echo "${VERSION:-this folder}")"
