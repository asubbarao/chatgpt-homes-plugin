// The flight recorder: after a process died its last lines say what was running and what held the memory, and none quotes a value.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import { afterEach, expect, test, vi } from "vitest";
import { asking, endedForMemory, endNotes, keepNotes, lastWords, memoryOf, shape, Statements, tellQuick } from "../src/recorder.js";
import { Data, database, webbed } from "./database.js";

afterEach(() => { vi.restoreAllMocks(); });
const written = () => { const out = vi.spyOn(console, "log").mockImplementation(() => undefined); return () => out.mock.calls.map(([line]) => JSON.parse(line as string)); };
const own = () => new Data(`plugin/test/${webbed ? "with" : "without"}_webbed.sql`, { root: fileURLToPath(new URL("../..", import.meta.url)),
  env: { REAL_MAP: "no" }, database: join(mkdtempSync(join(tmpdir(), "recorder-")), "homes.duckdb") });

test("a database that is killed leaves behind what was running, for how long and with how much memory", async () => {
  const data = own(), lines = written();
  try {
    await data.start();
    const asked = data.query("SELECT count(DISTINCT hash(range::VARCHAR || '9 Secret Street')) FROM range(300000000) -- near my mother").then(() => "it answered", (error: Error) => error.message);
    await expect.poll(() => lines().filter((l) => l.event_name === "memory.high").length, { timeout: 15_000 }).toBeGreaterThan(process.platform === "linux" ? 1 : -1);
    (data.answering as ChildProcess).kill("SIGKILL");
    expect(await asked).toMatch(/ended while answering/);
    const [ended] = lines().filter((l) => l.event_name === "data.ended");
    expect(ended).toMatchObject({ signal: "SIGKILL", severity_text: "ERROR", under_way: [expect.stringMatching(/^homes \/test\/run \d+ ms$/)] });
    expect(ended.statements.join()).toContain("SELECT count(DISTINCT hash(range::VARCHAR || ?)) FROM range(?)");
    if (process.platform === "linux") {
      expect(ended.memory_most_mb).toBeGreaterThan(50);
      const [memory] = lines().filter((l) => l.event_name === "data.memory" && l.used_for).toReversed();
      expect(memory.used_for.join()).toMatch(/HASH_TABLE \d+ MB/);
      expect(memory.statements.join()).toMatch(/\d+ MB: SELECT count\(DISTINCT/);
    }
    expect(JSON.stringify(lines())).not.toMatch(/secret|mother/i);
  } finally { data.close(); }
}, 60_000);

test("a question that runs out of memory says what the memory was used for, and the process goes on", async () => {
  const data = own(), lines = written();
  try {
    await data.start();
    await data.query("SET max_temp_directory_size = '0MB'");
    await data.query("SET memory_limit = '60MB'");
    await expect(data.query("SELECT count(DISTINCT hash(range::VARCHAR)) FROM range(60000000)")).rejects.toThrow(/Out of Memory/);
    await expect.poll(() => lines().filter((l) => l.event_name === "data.out_of_memory")).toHaveLength(1);
    const [short] = lines().filter((l) => l.event_name === "data.out_of_memory");
    expect(short).toMatchObject({ part: "homes", under_way: [expect.stringContaining("/test/run")], used_for: expect.any(Array), kept_rows: 0 });
    expect(lines()).toContainEqual(expect.objectContaining({ event_name: "data.question", route: "/test/run", outcome: "error", "error.type": "Out of Memory Error" }));
    expect(await data.query("SELECT 1 AS n")).toEqual([{ n: 1 }]);
  } finally { data.close(); }
}, 60_000);

test("a start names the versions and the settings", async () => {
  const lines = written();
  await database();
  await expect.poll(() => lines().find((l) => l.event_name === "data.start")).toMatchObject({ duration_ms: expect.any(Number), duckdb: expect.stringMatching(/^v\d/), quackapi: expect.any(String),
    settings: expect.arrayContaining(["threads 2"]) });
});

test("quick questions are told together, a slow or a failed one by itself", () => {
  const lines = written(), nobody = () => undefined;
  for (let n = 0; n < 3; n++) asking("homes", "/homes/stamps", nobody)();
  const first = asking("homes", "/homes/merge", nobody);
  asking("homes", "/homes/merge", nobody)(new Error("Invalid Input Error: Conversion Error: Could not convert string '9 Secret Street'"), 422);
  first();
  tellQuick();
  expect(lines()).toMatchObject([
    { event_name: "data.question", route: "/homes/merge", outcome: "error", status: 422, "error.type": "Invalid Input Error", beside: 1, same_beside: 1 },
    { event_name: "data.questions", routes: expect.arrayContaining([expect.stringMatching(/^homes \/homes\/stamps: 3 in /), expect.stringMatching(/^homes \/homes\/merge: 1 in /)]) }]);
  expect(JSON.stringify(lines())).not.toContain("Secret");
});

test("the shape of a statement holds nothing that could be a value", () => {
  expect(shape("SELECT  a FROM t -- my mother\nWHERE b = 'It''s 9 Elm' AND c > 78701 /* x */ AND d = $$Elm$$ AND \"Elm St\" = $tag$Elm$tag$ AND e = $body.name"))
    .toBe("SELECT a FROM t WHERE b = ? AND c > ? AND d = ? AND ? = ? AND e = $body.name");
  expect(shape("SELECT 'cut off in Elm Stre")).toBe("SELECT ?");
});

test("DuckDB's own lines are read whole however they are cut up, and the shell's are passed over", () => {
  const lines = written(), short = vi.fn(), statements = new Statements("homes", true, short);
  const head = (n: number, type: string) => `${n}\tCONNECTION\t7\t1\t${n}\t\t2026-12-30 22:00:47.85216+00\t${type}\tINFO\t`;
  const text = `Success\n${head(1, "QueryLog")}"SELECT ""x"",\n 'Elm\n9\tCONNECTION' FROM t;"\n${head(2, "QueryLog")}SELECT 2;\n`
    + `${head(1, "Metrics")}"{'metric': statement.total_time, 'value': 1.5, 'start_time': NULL}"\n${head(1, "Metrics")}"{'metric': statement.success, 'value': false}"\n`
    + `${head(1, "Metrics")}"{'metric': statement.error, 'value': 'Out of Memory Error: Elm ""x""\n'}"\n`;
  for (const letter of text) statements.read(letter);
  expect(lines()).toMatchObject([{ event_name: "data.statement", statement: "SELECT ?, ? FROM t;", duration_ms: 1500, outcome: "error", "error.type": "Out of Memory Error" }]);
  expect(short).toHaveBeenCalledOnce();
  expect(statements.underWay()).toEqual([expect.stringMatching(/^\d+ ms: SELECT \?;$/)]);
  // of SQL that is not ours not even the shape
  const hidden = new Statements("map", false, short);
  hidden.read(`${head(3, "QueryLog")}SELECT moms_house;\n`);
  expect(hidden.underWay().join()).not.toContain("moms");
});

test("a server that vanished is told of at the next start, one that ended in order is not", () => {
  const file = join(mkdtempSync(join(tmpdir(), "notes-")), "new", "homes.running.json"), lines = written();
  keepNotes(file);
  expect(lines()).toEqual([]);
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ last_seen: expect.any(String) });
  writeFileSync(file, JSON.stringify({ version: "abc1234", last_seen: "2026-12-29T21:01:00Z", memory_mb: 990, under_way: ["homes /homes/merge 900 ms"] }));
  keepNotes(file);
  expect(lines()).toMatchObject([{ event_name: "server.vanished", severity_text: "ERROR", died_version: "abc1234", memory_mb: 990, under_way: ["homes /homes/merge 900 ms"] }]);
  endNotes();
  expect(existsSync(file)).toBe(false);
  // another server that runs on the same homes has not vanished, and its note stays its own
  writeFileSync(file, JSON.stringify({ version: "abc1234", pid: process.ppid }));
  keepNotes(file);
  endNotes();
  expect(lines()).toHaveLength(1);
  expect(existsSync(file)).toBe(true);
});

test("the note names what is under way now, also while the memory stays as it is", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "notes-")), "homes.running.json");
  written();
  keepNotes(file);
  const first = asking("homes", "/homes/stamps", () => undefined);
  await new Promise((go) => setTimeout(go, 400));
  const second = asking("homes", "/homes/rank", () => undefined);
  first();
  await expect.poll(() => (JSON.parse(readFileSync(file, "utf8")) as { under_way?: string[] }).under_way?.join(), { timeout: 3000 }).toMatch(/^homes \/homes\/rank \d+ ms$/);
  second();
  endNotes();
});

test("what the system says of memory, and a process's last words without what they quote", () => {
  const file = join(mkdtempSync(join(tmpdir(), "events-")), "memory.events");
  writeFileSync(file, "low 0\nhigh 0\nmax 31\noom 2\noom_kill 1\noom_group_kill 0\n");
  expect(endedForMemory(file)).toBe(1);
  expect(endedForMemory("/nowhere")).toBeUndefined();
  expect(memoryOf(1, () => "RssAnon:\t  100000 kB\n")).toBe(102);
  expect(memoryOf(undefined)).toBeUndefined();
  expect(lastWords("terminate called after throwing\n what(): Out of Memory Error: '9 Elm Street'")).toEqual(["terminate called", "Out of Memory Error"]);
});
