// What deploy/railway.sh does when a deploy goes well and when it does not, with a stand-in for Railway: no network, and nothing is put live.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  up) case $UP in
    build_fails) echo "Build failed"; exit 1 ;;
    unhealthy) echo '{"status":"failing","service.version":"'$VERSION'","deployment":"new"}' > "$STATE/health" ;;
    refused) echo '[{"id":"new","status":"FAILED"},{"id":"old","status":"SUCCESS"}]' > "$STATE/list"; exit 0 ;;
    *) echo '{"status":"ok","service.version":"'$VERSION'","deployment":"new"}' > "$STATE/health" ;;
    esac
    echo '[{"id":"new","status":"SUCCESS"},{"id":"old","status":"REMOVED"}]' > "$STATE/list" ;;
  api) echo '{"status":"ok","service.version":"before1","deployment":"again"}' > "$STATE/health" ;;
  deployment) cat "$STATE/list" ;;
  logs) echo '{"event_name":"server.start"}' ;;
  metrics) exit 1 ;;
  usage) echo "a few cents" ;;
esac`;
const CURL = `#!/bin/sh
case "$*" in */mcp*) echo '{"result":{"tools":[{"name":"search_homes"}]}}' ;; *) cat "$STATE/health" ;; esac`;

function deploy(how: string, ...words: string[]) { return run(SCRIPT, how, words); }
function run(script: string, how: string, words: string[] = []) {
  const state = mkdtempSync(join(tmpdir(), "deploy-")), bin = join(state, "bin"), before = new Set(existsSync(join(REPO, "logs")) ? readdirSync(join(REPO, "logs")) : []);
  mkdirSync(bin);
  for (const [name, text] of Object.entries({ railway: RAILWAY, curl: CURL, sleep: "#!/bin/sh" })) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  writeFileSync(join(state, "health"), '{"status":"ok","service.version":"before1","deployment":"old"}');
  writeFileSync(join(state, "list"), '[{"id":"old","status":"SUCCESS"},{"id":"older","status":"REMOVED"}]');
  if (how === "busy") mkdirSync(join(state, "homes-deploy.lock"));
  const ran = spawnSync("sh", [script, ...words], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STATE: state, TMPDIR: state, UP: how, VERSION: "after22", CHECK: how === "check_fails" ? "false" : "true" } });
  const kept = existsSync(join(REPO, "logs")) ? readdirSync(join(REPO, "logs")).filter((file) => !before.has(file)) : [];
  for (const file of kept) rmSync(join(REPO, "logs", file));
  const asked = existsSync(join(state, "asked")) ? readFileSync(join(state, "asked"), "utf8") : "";
  return { code: ran.status, said: ran.stdout + ran.stderr, asked, kept: kept.length, locked: existsSync(join(state, "homes-deploy.lock")) };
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
