#!/bin/sh
# The same server on a Mac of one's own, free, for when no host is left. Its address stays the same: https://<the Mac's name in Tailscale>/mcp.
#   sh deploy/mac.sh       from a folder with the map in db/static/data: installs, starts and checks it; from then on it starts by itself
#   sh deploy/mac.sh off   stops it and closes the address
# Needs Node 22, DuckDB (brew install node duckdb), and Tailscale signed in with Funnel allowed. The Mac has to be plugged in, open and logged in.
# Strangers ask this server, so it runs in a sandbox: of the home folder it can read and write this folder only, and of other drives nothing.
set -eu
cd "$(dirname "$0")/.."
APP=$(pwd -P) NAME=homes.server PORT=8712
AGENT=$HOME/Library/LaunchAgents/$NAME.plist
fail() { echo "$1" >&2; exit 1; }
tailscale() { if command -v tailscale > /dev/null; then command tailscale "$@"; else TAILSCALE_BE_CLI=1 /Applications/Tailscale.app/Contents/MacOS/Tailscale "$@"; fi; }
stop() { launchctl bootout "gui/$(id -u)/$NAME" 2> /dev/null || true; }

if [ "${1:-}" = off ]; then
  stop; rm -f "$AGENT"; tailscale funnel --https=443 off
  echo "Off"; exit 0
fi

for tool in node duckdb; do command -v "$tool" > /dev/null || fail "$tool is not installed: brew install $tool"; done
[ -f db/static/data/ask/places.parquet ] || fail "The map is not in db/static/data"
NODE=$(command -v node) DUCKDB=$(command -v duckdb)
VERSION=${VERSION:-$(git rev-parse --short=7 HEAD)}
PUBLIC=$(tailscale status --json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).Self.DNSName.replace(/\.$/, "")')
[ -n "$PUBLIC" ] || fail "Tailscale is not signed in"
mkdir -p logs "$HOME/Library/LaunchAgents"
# Without the owner's ~/.duckdbrc: it may attach databases of their own, which this server must not see and the sandbox refuses.
printf '#!/bin/sh\nexec "%s" -no-init "$@"\n' "$DUCKDB" > logs/duckdb
chmod +x logs/duckdb
(cd plugin && npm ci --no-audit --no-fund && node build.mjs && DUCKDB="$APP/logs/duckdb" npm run --silent extensions)
# As on the host: the server as a whole and the questions to the map pass here, or nothing is started. UNCHECKED=1 goes without.
[ -n "${UNCHECKED:-}" ] || ${CHECK:-sh deploy/check.sh} || fail "$VERSION is not started: deploy/check.sh failed"

cat > logs/sandbox.sb <<IN
(version 1)
(allow default)
(deny file-read-data file-write* (subpath "$HOME") (subpath "/Volumes"))
(allow file-read-data (subpath "$HOME/.duckdb") (literal "$(realpath "$NODE")") (literal "$(realpath "$DUCKDB")"))
(allow file-read-data file-read* file-write* (subpath "$APP"))
IN
# The memory and the sources are those of the image (Dockerfile), so that both servers answer alike.
SET=$(sed -n 's/^ENV HOST=[^ ]* PORT=[^ ]* //p' Dockerfile | tr ' ' '\n' | sed 's|\(.*\)=\(.*\)|<key>\1</key><string>\2</string>|')
[ -n "$SET" ] || fail "The Dockerfile no longer sets HOST and PORT first"
cat > "$AGENT" <<IN
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$NAME</string>
<key>ProgramArguments</key><array>
<string>/usr/bin/caffeinate</string><string>-s</string>
<string>/usr/bin/sandbox-exec</string><string>-f</string><string>$APP/logs/sandbox.sb</string>
<string>$NODE</string><string>--import</string><string>tsx</string><string>src/index.ts</string>
</array>
<key>WorkingDirectory</key><string>$APP/plugin</string>
<key>EnvironmentVariables</key><dict>
<key>PATH</key><string>$(dirname "$DUCKDB"):/usr/bin:/bin</string>
<key>HOST</key><string>127.0.0.1</string><key>PORT</key><string>$PORT</string>
<key>PUBLIC_HOST</key><string>$PUBLIC</string><key>SERVICE_VERSION</key><string>$VERSION</string>
<key>MAP</key><string>required</string>
<key>DUCKDB</key><string>$APP/logs/duckdb</string>
$SET
</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$APP/logs/server.log</string><key>StandardErrorPath</key><string>$APP/logs/server.log</string>
</dict></plist>
IN
plutil -lint -s "$AGENT"
stop
for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$AGENT" 2> /dev/null && break; sleep 2; done # the one before may still be ending
tailscale funnel --bg "$PORT" > /dev/null
for _ in $(seq 24); do
  curl -s -m 10 "https://$PUBLIC/health" | grep -q "\"service.version\":\"$VERSION\"" && echo "Live: $VERSION at https://$PUBLIC/mcp" && exit 0
  sleep 5
done
tail -n 20 logs/server.log; fail "https://$PUBLIC/health does not name $VERSION"
