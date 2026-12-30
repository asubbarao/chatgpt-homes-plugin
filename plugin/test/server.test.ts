// The running server as its host sees it: whether it is healthy, and how it ends.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";

const PORT = 3177, started: ReturnType<typeof start>[] = [];
function start(env: Record<string, string> = {}): { child: ChildProcess; ended: Promise<number | null> } {
  const child = spawn("node", ["--import", "tsx", "src/index.ts"], { env: { ...process.env, PORT: String(PORT), READ_SITES: "no", SERVICE_VERSION: "abc1234", HOMES_DB: join(mkdtempSync(join(tmpdir(), "homes-")), "h.duckdb"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const one = { child, ended: new Promise<number | null>((resolve) => child.once("exit", resolve)) };
  started.push(one);
  return one;
}
const health = () => fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.json(), () => null);
const childrenOf = (pid: number): string[] => readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => { try { return readFileSync(`/proc/${p}/stat`, "utf8").split(") ").at(-1)!.split(" ")[1] === String(pid); } catch { return false; } }).flatMap((p) => [p, ...childrenOf(Number(p))]);
// One that has ended but was never collected, as in a container without an init, still has an entry.
const alive = (pid: string) => { try { return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
// Asked to stop, not killed: a killed server cannot end its databases, and what is left holds the port for the next run.
afterEach(async () => { for (const { child, ended } of started.splice(0)) { child.kill("SIGTERM"); await ended; } }, 30_000);

test("health asks the databases and names the version; a taken port ends the second server; a stop leaves no process behind", async () => {
  const first = start();
  await expect.poll(health, { timeout: 30_000 }).toEqual({ status: "ok", "service.version": "abc1234" });
  expect(await start().ended).toBe(1);
  expect(await health()).toEqual({ status: "ok", "service.version": "abc1234" }); // the first is untouched
  for (const [path, says] of [["/", "Doorstep Homes"], ["/privacy", "What reaches us"], ["/terms", "as it is"]] as const) expect(await fetch(`http://127.0.0.1:${PORT}${path}`).then((r) => r.text())).toContain(says);
  expect((await fetch(`http://127.0.0.1:${PORT}/icon.png`)).headers.get("content-type")).toBe("image/png");
  const maps = existsSync("/proc") ? childrenOf(first.child.pid!) : [];
  // One database for the plugin's own work, one for SQL that ChatGPT writes, and no third.
  if (existsSync("/proc")) expect(maps.filter((pid) => readFileSync(`/proc/${pid}/comm`, "utf8").trim() === "duckdb")).toHaveLength(2);
  first.child.kill("SIGTERM");
  expect(await first.ended).toBe(0);
  await expect.poll(() => maps.filter(alive)).toEqual([]);
}, 60_000);

test("homes that were saved and cannot be read are put aside, and the server starts without them", async () => {
  const kept = join(mkdtempSync(join(tmpdir(), "homes-")), "h.duckdb");
  writeFileSync(kept, "not a database".repeat(1000));
  start({ HOMES_DB: kept });
  await expect.poll(health, { timeout: 30_000 }).toMatchObject({ status: "ok" });
  expect(readFileSync(`${kept}.broken`, "utf8")).toContain("not a database");
}, 60_000);
