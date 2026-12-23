#!/bin/sh
# Puts the last commit live on Railway and checks it. Needs the Railway command line tool, signed in once: npm i -g @railway/cli && railway login
#   sh deploy/railway.sh          the server
#   sh deploy/railway.sh map      first the map in db/static/data, then the server; only after the map was rebuilt, about 10 minutes offline
# The map (386 MB) is on a volume, because Railway takes uploads of about 100 MB: it goes up in parts, each a small container that copies its part.
set -eu
cd "$(dirname "$0")/.."
HOST=homes-production-4ce59832.up.railway.app VERSION=${VERSION:-$(git rev-parse --short=7 HEAD)} REPO=$PWD OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
link() { railway link --project 64115d3b-8081-4640-a9cc-b088f7446726 --environment production --service f171eb01-10d2-414c-a769-f947433dea6c > /dev/null; }
sum() { find ask us -type f | LC_ALL=C sort | xargs "$@" | "$@" | cut -d' ' -f1; }

send() { for _ in 1 2 3; do railway up --ci > up.log 2>&1 && return; echo "Sent again: $(tail -n 1 up.log)"; done; return 1; } # an upload can break off

part() { # what is in $OUT/part goes to the volume
  n=$((n + 1)) && echo "$n" > part/number && echo "Part $n, $(du -sm part | cut -f1) MB"
  send || { tail up.log; exit 1; }
  for _ in $(seq 60); do railway logs --deployment --lines 20 2> /dev/null | grep "^PART $n " > done.log && break; sleep 5; done
  [ -s done.log ] || { echo "Part $n did not arrive"; exit 1; }
  rm -rf part && mkdir -p part/ask part/us
}

if [ "${1:-}" = map ]; then
  WANT=$(cd db/static/data && sum shasum) n=0
  cd "$OUT" && mkdir -p part/ask part/us && link
  printf 'FROM busybox:1.37\nCOPY . /\nCMD ["sh", "/copy.sh"]\n' > Dockerfile
  cat > copy.sh <<'IN'
cd /app/db/static/data && cp -r /part/ask /part/us . && echo "PART $(cat /part/number) $(find ask us -type f | LC_ALL=C sort | xargs sha1sum | sha1sum)"; sleep 100000
IN
  for file in "$REPO"/db/static/data/ask/* "$REPO"/db/static/data/us/*; do
    [ $(($(du -sm part | cut -f1) + $(du -sm "$file" | cut -f1))) -lt 85 ] || part
    cp -R "$file" "part/$(basename "$(dirname "$file")")/"
  done
  part
  grep -q "$WANT" done.log || { echo "The map on the volume is not the one here"; exit 1; }
  cd "$REPO"
fi

git archive HEAD Dockerfile .dockerignore .railwayignore db plugin deploy/install_duckdb.sh ':!db/static/data' | tar x -C "$OUT" # the commit, not what lies in the folder
cd "$OUT" && rm -rf part copy.sh && link
railway variables --set "SERVICE_VERSION=$VERSION" --skip-deploys > /dev/null
send || { tail up.log; exit 1; }
for _ in $(seq 60); do
  curl -sf -m 10 "https://$HOST/health" | grep -q "$VERSION" && echo "Live: $VERSION at https://$HOST/mcp" && exit 0
  sleep 5
done
echo "/health does not name $VERSION"; railway logs --deployment --lines 40; exit 1
