#!/bin/sh
# How the live server is doing, in one go: sh deploy/status.sh. Needs Railway's command line tool, signed in, and `npm ci` in plugin/.
# It asks /health, which wakes the server: about a cent an hour while it is awake.
set -eu
cd "$(dirname "$0")/.."
HOST=homes-production-4ce59832.up.railway.app SERVICE=f171eb01-10d2-414c-a769-f947433dea6c OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
echo "Health: $(curl -s -m 60 "https://$HOST/health" || echo 'it does not answer')"
cd "$OUT" && railway link --project 64115d3b-8081-4640-a9cc-b088f7446726 --environment production --service "$SERVICE" < /dev/null > /dev/null
part() { echo; echo "$1:"; shift; railway "$@" < /dev/null || echo "Railway did not say."; } # one that fails does not hide the others
part "The last deploys" deployment list --limit 5
part "The last 12 hours" metrics --since 12h # a whole day is more points than Railway gives
part "This month's bill" usage
railway logs --deployment --since 24h --lines 5000 --json < /dev/null > day.jsonl
cd "$OLDPWD/plugin" && FOUND=$(npx tsx evals/health.ts "$OUT/day.jsonl")
echo; echo "The logs of the running version, $(wc -l < "$OUT/day.jsonl" | tr -d ' ') lines in 24 hours:"; echo "${FOUND:-Nothing to act on.}"
