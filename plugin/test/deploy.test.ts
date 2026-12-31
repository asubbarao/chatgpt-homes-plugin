// What deploy/railway.sh does when a deploy goes well and when it does not, with a stand-in for Railway: no network, and nothing is put live.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../deploy/railway.sh", import.meta.url)), REPO = fileURLToPath(new URL("../..", import.meta.url));
// `up` puts version $VERSION live as deployment "new" in the way $UP says; the version before is deployment "old".
const RAILWAY = `#!/bin/sh
echo "$*" >> "$STATE/asked"
case $1 in
  whoami) [ "$UP" != signed_out ] ;;
  up)
    if [ -f copy.sh ]; then # a part of the map: what its container would do, on a volume in $STATE
      sed -e '/httpd/d' -e "s|/app/db/static/data|$STATE/volume|" -e "s|/part/|$PWD/part/|g" -e "s|/tidy|$PWD/tidy|g" -e "s|/files|$PWD/files|g" copy.sh > "$STATE/copy.sh"
      if [ "$UP" = part_lost ]; then echo "Build failed"; exit 1; fi
      sh "$STATE/copy.sh" > "$STATE/part" 2> /dev/null; exit 0
    fi
    case $UP in
    build_fails) echo "Build failed"; exit 1 ;;
    unhealthy) echo '{"status":"failing","service.version":"'$VERSION'","deployment":"new"}' > "$STATE/health" ;;
    refused) echo '[{"id":"new","status":"FAILED"},{"id":"old","status":"SUCCESS"}]' > "$STATE/list"; exit 0 ;;
    *) echo '{"status":"ok","service.version":"'$VERSION'","deployment":"new"}' > "$STATE/health" ;;
    esac
    echo '[{"id":"new","status":"SUCCESS"},{"id":"old","status":"REMOVED"}]' > "$STATE/list" ;;
  api) echo '{"status":"ok","service.version":"before1","deployment":"again"}' > "$STATE/health" ;;
  deployment) cat "$STATE/list" ;;
  logs) echo '{"event_name":"server.start"}'; if [ -f "$STATE/part" ]; then cat "$STATE/part"; fi ;;
  variables) case "$*" in *--json*) cat "$STATE/variables" ;; *MAP_SENT=*) echo "{\\"MAP_SENT\\":\\"$(echo "$*" | sed 's/.*MAP_SENT=\\([^ ]*\\).*/\\1/')\\"}" > "$STATE/variables" ;; esac ;;
  metrics) exit 1 ;;
  usage) echo "a few cents" ;;
esac`;
const CURL = `#!/bin/sh
case "$*" in */mcp*) echo '{"result":{"tools":[{"name":"search_homes"}]}}' ;; *) cat "$STATE/health" ;; esac`;

// What the script takes the map here for: the sum of its files' sums.
const MAP = spawnSync("sh", ["-c", "find ask us -type f | LC_ALL=C sort | xargs shasum | shasum | cut -d' ' -f1"], { cwd: join(REPO, "db/static/data"), encoding: "utf8" }).stdout.trim();

function deploy(how: string, ...words: string[]) { return run(SCRIPT, how, words); }
function run(script: string, how: string, words: string[] = []) {
  const state = mkdtempSync(join(tmpdir(), "deploy-")), bin = join(state, "bin"), before = new Set(existsSync(join(REPO, "logs")) ? readdirSync(join(REPO, "logs")) : []);
  mkdirSync(bin);
  for (const [name, text] of Object.entries({ railway: RAILWAY, curl: CURL, sleep: "#!/bin/sh" })) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  writeFileSync(join(state, "health"), '{"status":"ok","service.version":"before1","deployment":"old"}');
  writeFileSync(join(state, "list"), '[{"id":"old","status":"SUCCESS"},{"id":"older","status":"REMOVED"}]');
  mkdirSync(join(state, "volume/us/state=TX"), { recursive: true });
  writeFileSync(join(state, "volume/us/state=TX/us0.parquet"), "an earlier map");
  writeFileSync(join(state, "variables"), JSON.stringify({ MAP_SENT: how === "old_map" ? "another" : MAP }));
  if (how === "map_there") for (const folder of ["ask", "us"]) cpSync(join(REPO, "db/static/data", folder), join(state, "volume", folder), { recursive: true });
  if (how === "busy") mkdirSync(join(state, "homes-deploy.lock"));
  const ran = spawnSync("sh", [script, ...words], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STATE: state, TMPDIR: state, UP: how, VERSION: "after22", CHECK: how === "check_fails" ? "false" : "true" } });
  const kept = existsSync(join(REPO, "logs")) ? readdirSync(join(REPO, "logs")).filter((file) => !before.has(file)) : [];
  for (const file of kept) rmSync(join(REPO, "logs", file));
  const asked = existsSync(join(state, "asked")) ? readFileSync(join(state, "asked"), "utf8") : "";
  const volume = readdirSync(join(state, "volume"), { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => file.name).sort();
  rmSync(join(state, "volume"), { recursive: true });
  const known = JSON.parse(readFileSync(join(state, "variables"), "utf8")).MAP_SENT;
  return { known, volume, code: ran.status, said: ran.stdout + ran.stderr, asked, kept: kept.length, locked: existsSync(join(state, "homes-deploy.lock")) };
}

test("a healthy version goes live, and the logs of the one before are kept first", () => {
  const ran = deploy("ok");
  expect(ran, ran.said).toMatchObject({ code: 0, kept: 1, locked: false });
  expect(ran.said).toContain("Live: after22");
  expect(ran.asked).not.toContain("Rollback");
});

test("a version that fails the check on this machine is not sent at all", () => {
  for (const words of [[], ["map"]]) { // the map goes up before the server does, and takes the server's place while it does
    const ran = deploy("check_fails", ...words);
    expect(ran, ran.said).toMatchObject({ code: 1, locked: false });
    expect(ran.said).toContain("is not sent");
    expect(ran.asked).not.toMatch(/^up/m);
  }
});

test("a new map goes up beside the files of the one before, which leave when they are not wanted back", () => {
  const files = ["ask", "us"].flatMap((folder) => readdirSync(join(REPO, "db/static/data", folder))).sort(), sent = deploy("ok", "map");
  expect(sent, sent.said).toMatchObject({ code: 0, volume: [...files, "us0.parquet"].sort() });
  expect(sent.said).toContain("Live: after22");
  const older = deploy("old_map"); // nobody said that the map changed: the script sees it
  expect(older, older.said).toMatchObject({ code: 0, volume: [...files, "us0.parquet"].sort() });
  expect(older.asked).toContain(`variables --set MAP_SENT=${MAP} --skip-deploys`);
  expect(deploy("ok").volume).toEqual(["us0.parquet"]); // the same map as last time stays where it is
  const tidied = deploy("map_there", "tidy");
  expect(tidied, tidied.said).toMatchObject({ code: 0, volume: files, known: MAP });
}, 60_000);

test("old files of the map leave only when the whole new map is on the volume", () => {
  const early = deploy("old_map", "tidy"); // the new map was never sent: refused before the server is touched
  expect(early, early.said).toMatchObject({ code: 1, volume: ["us0.parquet"], known: "another" });
  expect(early.asked).not.toMatch(/^up/m);
  const broken = deploy("ok", "tidy"); // it was sent, and the volume lost it: nothing is deleted, and the server comes back
  expect(broken, broken.said).toMatchObject({ code: 1, volume: ["us0.parquet"], known: "unknown" });
  expect(broken.said).toContain("Live again: before1");
}, 60_000);

test("a map that broke off on its way up is sent again by the next deploy", () => {
  const ran = deploy("part_lost", "map");
  expect(ran, ran.said).toMatchObject({ code: 1, known: "unknown" });
}, 60_000);

test("a version that is live and not healthy is taken back, and the deploy counts as failed", () => {
  const ran = deploy("unhealthy");
  expect(ran, ran.said).toMatchObject({ code: 1, locked: false });
  expect(ran.asked).toMatch(/deploymentRollback.*id=old/);
  expect(ran.said).toContain("Live again: before1");
});

test("a version that cannot be built, or that Railway finds unhealthy, leaves the one before alone", () => {
  for (const how of ["build_fails", "refused"]) {
    const ran = deploy(how);
    expect(ran, ran.said).toMatchObject({ code: 1, locked: false });
    expect(ran.said).toContain("The version before still answers");
    expect(ran.asked).not.toContain("Rollback");
    expect(ran.asked.match(/^up /gm)).toHaveLength(1); // the same image would fail again
  }
});

test("nothing is sent when Railway is not signed in or another deploy is under way", () => {
  expect(deploy("signed_out")).toMatchObject({ code: 1, said: expect.stringContaining("not signed in"), asked: "whoami\n", locked: false });
  expect(deploy("busy")).toMatchObject({ code: 1, said: expect.stringContaining("Another deploy"), asked: "", locked: true });
});

test("the version before the last deploy can be asked for by hand", () => {
  const ran = deploy("ok", "back");
  expect(ran, ran.said).toMatchObject({ code: 0 });
  expect(ran.asked).toMatch(/deploymentRollback.*id=older/);
});

test("the status report goes on when Railway does not answer one of its questions", () => {
  const ran = run(join(REPO, "deploy/status.sh"), "ok");
  expect(ran, ran.said).toMatchObject({ code: 0 });
  for (const said of ["before1", "Railway did not say.", "a few cents", "1 lines in 24 hours"]) expect(ran.said).toContain(said);
}, 30_000);

// deploy/mac.sh, with stand-ins for everything it changes on a Mac. Each fault below was found on the first one it was put on.
test("the backup on a Mac sees the homes and the map, and nothing else of its owner's", () => {
  const home = mkdtempSync(join(tmpdir(), "mac-")), app = join(home, "homes-server"), bin = join(home, "bin");
  for (const folder of [bin, join(app, "deploy"), join(app, "plugin"), join(app, "db/static/data/ask")]) mkdirSync(folder, { recursive: true });
  for (const file of ["deploy/mac.sh", "Dockerfile"]) writeFileSync(join(app, file), readFileSync(join(REPO, file)));
  for (const file of ["plugin/build.mjs", "db/static/data/ask/places.parquet"]) writeFileSync(join(app, file), "");
  const say = (what: string) => `#!/bin/sh\necho "${what} $*" >> "${home}/asked"\n`;
  const programs = { npm: say("npm"), duckdb: say("duckdb"), plutil: say("plutil"), launchctl: say("launchctl"), sleep: "#!/bin/sh",
    tailscale: `${say("tailscale")}[ "$1" != status ] || echo '{"Self":{"DNSName":"mac.example.ts.net."}}'`, curl: `#!/bin/sh\necho '{"status":"ok","service.version":"after22"}'` };
  for (const [name, text] of Object.entries(programs)) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  const mac = (...words: string[]) => spawnSync("sh", [join(app, "deploy/mac.sh"), ...words], { encoding: "utf8", env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, VERSION: "after22", CHECK: process.env.MAC_CHECK ?? "true" } });
  const ran = mac(), agent = join(home, "Library/LaunchAgents/homes.server.plist"), folder = realpathSync(app);
  expect(ran.stdout, ran.stderr).toContain("Live: after22 at https://mac.example.ts.net/mcp");
  const sandbox = readFileSync(join(app, "logs/sandbox.sb"), "utf8"), settings = readFileSync(agent, "utf8");
  // The last rule that names a file decides, and only for the kinds of reading it names itself: file-read* does not undo file-read-data.
  expect(sandbox).toContain(`(deny file-read-data file-write* (subpath "${home}") (subpath "/Volumes"))`);
  expect(sandbox.trim().split("\n").at(-1)).toBe(`(allow file-read-data file-read* file-write* (subpath "${folder}"))`);
  // The owner's ~/.duckdbrc is not read: it may attach databases of their own.
  expect(settings).toContain(`<key>DUCKDB</key><string>${folder}/logs/duckdb</string>`);
  expect(readFileSync(join(app, "logs/duckdb"), "utf8")).toContain("-no-init");
  // The memory and the closed sources of the image, and no way to run without the map.
  for (const [name, value] of [["HOMES_MEMORY", "400MB"], ["HOMES_CLOSED_SOURCES", "apartmentlist"], ["PUBLIC_HOST", "mac.example.ts.net"]]) expect(settings).toContain(`<key>${name}</key><string>${value}</string>`);
  expect(readFileSync(join(home, "asked"), "utf8")).toContain("tailscale funnel --bg 8712");
  // A version that fails the check is not started in place of the one that runs.
  process.env.MAC_CHECK = "false";
  try { expect(mac().stderr).toContain("is not started"); } finally { delete process.env.MAC_CHECK; }
  expect(mac("off").stdout).toContain("Off");
  expect(existsSync(agent)).toBe(false);
});

// jemalloc only warns of a word it does not know and goes on without it, so the health check of the image would not notice a wrong one.
test("the image sets one thread for each question of the homes, and an allocator line that every word of is understood", () => {
  const image = readFileSync(join(REPO, "Dockerfile"), "utf8"), line = /DUCKDB_JE_MALLOC_CONF=(\S+)/.exec(image)?.[1] ?? "";
  expect(image).toMatch(/ HOMES_THREADS=1 /);
  const words = Object.fromEntries(line.split(",").map((word) => word.split(":")));
  expect(words).toMatchObject({ dirty_decay_ms: "0", muzzy_decay_ms: "0", retain: "false" });
  const said = spawnSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", "-c", "SELECT 1"], { encoding: "utf8", env: { ...process.env, DUCKDB_JE_MALLOC_CONF: line } });
  expect(said.status).toBe(0);
  expect(said.stderr).not.toMatch(/Invalid conf|Malformed conf|jemalloc/i);
});
