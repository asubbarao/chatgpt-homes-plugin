#!/bin/sh
# Puts the last commit live on Railway and checks it. Needs the Railway command line tool, signed in once: npm i -g @railway/cli && railway login
#   sh deploy/railway.sh          the server; before it the map in db/static/data, if that is not the one sent last (about 5 minutes offline)
#   sh deploy/railway.sh map      the map in any case, then the server
#   sh deploy/railway.sh tidy     the server, and files of an earlier map leave the volume; once the version that needed them is not wanted back
#   sh deploy/railway.sh settings  once for a new service: a version is live only once it is healthy, the old one may finish its answers, and it sleeps when idle
#   sh deploy/railway.sh back     the version before the last deploy again, from its image (Railway keeps it for a day)
# Before it sends anything it runs deploy/check.sh: the tests that need DuckDB's extensions, which a cloud session lacks.
# A version that does not start never goes live (Dockerfile). One that goes live and is not healthy is taken back here by itself.
# The map (198 MB) is on a volume of 500 MB, because Railway takes uploads of about 100 MB: it goes up in parts, each a small container that copies its
# part. A file the new map does not have stays until `tidy`, so that the version before can be taken back. db/static/data/build is not sent.
set -eu
cd "$(dirname "$0")/.."
HOST=homes-production-4ce59832.up.railway.app REPO=$PWD SERVICE=f171eb01-10d2-414c-a769-f947433dea6c
VERSION=${VERSION:-$(git rev-parse --short=7 HEAD)}
LOCK=${TMPDIR:-/tmp}/homes-deploy.lock
mkdir "$LOCK" 2> /dev/null || { echo "Another deploy is under way. If none is, remove $LOCK"; exit 1; }
trap 'rm -rf "$LOCK" "${OUT:-}"' EXIT
trap 'exit 1' INT TERM HUP
OUT=$(mktemp -d)

fail() { echo "$1" >&2; exit 1; }
link() { railway link --project 64115d3b-8081-4640-a9cc-b088f7446726 --environment production --service "$SERVICE" < /dev/null > /dev/null; }
sum() { xargs "$@" < "$OUT/files" | "$@" | cut -d' ' -f1; }
health() { curl -s -m 30 "https://$HOST/health"; } # it may be asleep: waking takes about 6 seconds
field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }
newest() { railway deployment list --limit 20 --json < /dev/null | node -e '
  const all = JSON.parse(require("fs").readFileSync(0, "utf8")), one = all.find((d) => d.status === "SUCCESS" || d.status === "SLEEPING"); console.log(one?.id ?? "")'; }

send() { # an upload can break off, and is sent again; an image that cannot be built would fail again
  for _ in 1 2 3; do
    railway up --ci < /dev/null > up.log 2>&1 && return
    if grep -Eqi 'build failed|failed to build|did not complete successfully' up.log; then return 1; fi
    echo "Sent again: $(tail -n 1 up.log)"
  done
  return 1
}

part() { # what is in $OUT/part goes to the volume
  n=$((n + 1)) && echo "$n" > part/number && echo "Part $n, $(du -sm part | cut -f1) MB"
  send || { tail up.log; exit 1; }
  for _ in $(seq 60); do railway logs --deployment --lines 20 < /dev/null 2> /dev/null | grep "^PART $n " > done.log && break; sleep 5; done
  [ -s done.log ] || fail "Part $n did not arrive"
  rm -rf part && mkdir -p part/ask part/us
}

live() { # a start of the server other than $BEFORE is healthy, names $1 if that is given, and lists its tools as ChatGPT asks for them
  for _ in $(seq 60); do
    NOW=$(health || true)
    case $NOW in *'"status":"ok"'*"${1:-}"*)
      if [ -z "$BEFORE" ] || [ "$(echo "$NOW" | field deployment)" != "$BEFORE" ]; then
        curl -s -m 30 "https://$HOST/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
          -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | grep -q '"search_homes"' && return
      fi ;;
    esac
    sleep 5
  done
  return 1
}

back() { # to deployment $1
  [ -n "$1" ] || fail "There is no earlier version to go back to"
  railway api 'mutation($id: String!) { deploymentRollback(id: $id) }' --raw-var "id=$1" < /dev/null
  live || fail "The earlier version is not healthy either. Look at: railway logs --deployment"
  echo "Live again: $(echo "$NOW" | field service.version)"
}

# Everything that can be known before anything is touched.
for tool in railway curl node; do command -v "$tool" > /dev/null || fail "$tool is not installed"; done
railway whoami < /dev/null > /dev/null 2>&1 || fail "Railway's command line is not signed in: railway login"
cd "$OUT" && link
WAS=$(health || true) BEFORE=$(echo "$WAS" | field deployment) SERVED=$(newest)
if [ "${1:-}" = back ]; then
  back "$(railway deployment list --limit 20 --json < /dev/null | node -e '
    const all = JSON.parse(require("fs").readFileSync(0, "utf8")), now = process.argv[1]; console.log(all.find((d) => d.id !== now && d.status === "REMOVED")?.id ?? "")' "$SERVED")"
  exit 0
fi
if [ "${1:-}" = settings ]; then
  echo "{\"services\":{\"$SERVICE\":{\"deploy\":{\"healthcheckPath\":\"/health\",\"healthcheckTimeout\":180,\"drainingSeconds\":15,\"restartPolicyType\":\"ON_FAILURE\",\"restartPolicyMaxRetries\":10,\"sleepApplication\":true}}}}" |
    railway environment edit -m "How a deploy is checked" --json
  exit 0
fi
echo "Live now: ${WAS:-nothing answers}"
# Railway shows the logs of the running version only, so they are kept before it goes.
mkdir -p "$REPO/logs" && railway logs --deployment --since 7d --lines 5000 --json < /dev/null > "$REPO/logs/$(date -u +%Y%m%dT%H%M%SZ).jsonl" 2> /dev/null || echo "The logs of the running version could not be kept"

# What a cloud session cannot run is run here, before anything is sent. UNCHECKED=1 goes without, for a server that is down.
[ -n "${UNCHECKED:-}" ] || ${CHECK:-sh "$REPO/deploy/check.sh"} || fail "$VERSION is not sent: deploy/check.sh failed"

# A server whose map has other files than it was written for does not start, so what was sent last is kept in a variable of the service.
WHAT=${1:-server} WANT=
if [ -f "$REPO/db/static/data/ask/places.parquet" ]; then
  cd "$REPO/db/static/data" && find ask us -type f | LC_ALL=C sort > "$OUT/files" && WANT=$(sum shasum) && cd "$OUT"
  SENT=$(railway variables --json < /dev/null | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).MAP_SENT ?? ""')
  if [ "$WHAT" = server ] && [ "$WANT" != "$SENT" ]; then echo "The map here is not the one sent last: it goes up first"; WHAT=map; fi
fi
if [ "$WHAT" = map ] || [ "$WHAT" = tidy ]; then
  [ -n "$WANT" ] || fail "There is no map in db/static/data"
  if [ "$WHAT" = tidy ] && [ "$WANT" != "$SENT" ]; then fail "The map here is not the one sent last, so nothing is removed. Deploy it first: sh deploy/railway.sh"; fi
  # Until all of it is up nobody knows what the volume holds: a deploy that breaks off here makes the next one send the map again.
  railway variables --set "MAP_SENT=unknown" --skip-deploys < /dev/null > /dev/null
  n=0 && mkdir -p part/ask part/us
  printf 'FROM busybox:1.37\nCOPY . /\nCMD ["sh", "/copy.sh"]\n' > Dockerfile
  cat > copy.sh <<'IN'
cd /app/db/static/data && cp -r /part/ask /part/us .
HAVE=$(xargs sha1sum < /files | sha1sum)
# Nothing is deleted unless the whole map is here.
if [ -f /tidy ] && [ "${HAVE%% *}" = "$(cat /tidy)" ]; then find ask us -type f | grep -vxFf /files | xargs -r rm; find ask us -mindepth 1 -type d -empty -delete; fi
echo "PART $(cat /part/number) $HAVE"
mkdir -p /www && echo ok > /www/health && exec httpd -f -p "${PORT:-8000}" -h /www # Railway asks this too whether it is healthy
IN
  if [ "$WHAT" = tidy ]; then echo "$WANT" > tidy; else while read -r file; do
    [ $(($(du -sm part | cut -f1) + $(du -sm "$REPO/db/static/data/$file" | cut -f1))) -lt 85 ] || part
    cp "$REPO/db/static/data/$file" "part/$file"
  done < files; fi
  part
  if ! grep -q "$WANT" done.log; then
    echo "The map on the volume is not the one here: going back"
    back "$SERVED"
    railway variables --set "MAP_SENT=unknown" --skip-deploys < /dev/null > /dev/null # going back brings the variables of that version too
    exit 1
  fi
  railway variables --set "MAP_SENT=$WANT" --skip-deploys < /dev/null > /dev/null
  rm -rf part copy.sh Dockerfile tidy
fi

cd "$REPO"
rm -f "$OUT/files"
git archive HEAD Dockerfile .dockerignore .railwayignore db plugin deploy/install_duckdb.sh ':!db/static/data' | tar x -C "$OUT" # the commit, not what lies in the folder
cd "$OUT"
railway variables --set "SERVICE_VERSION=$VERSION" --skip-deploys < /dev/null > /dev/null
if send && live "$VERSION"; then echo "Live: $VERSION at https://$HOST/mcp"; exit 0; fi
tail -n 40 up.log; railway logs --deployment --lines 40 < /dev/null || true
if health | grep -q '"status":"ok"' && [ "$(newest)" = "$SERVED" ]; then fail "$VERSION did not go live. The version before still answers."; fi
echo "$VERSION is not healthy: going back"
back "$SERVED"
exit 1
