// ChatGPT's own questions to the map: what it may ask, and what it may not. Uses a made-up map in a folder of its own.
import { execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { BadQuery, MOST_ROWS, Places } from "../src/query.js";
import type { Quack } from "../src/quack.js";
import { createServer } from "../src/server.js";
import { database, Homes } from "./database.js";

// A made-up map in a repo folder of its own, served by the same SQL as the real one.
let places: Places, outside: string, root: string;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "map-"));
  const db = resolve("../db"), data = join(root, "db/static/data/ask");
  mkdirSync(data, { recursive: true });
  for (const name of ["serve_map.sql", "log.sql", "asks.sql", "routes", "static/ask.sql"]) symlinkSync(join(db, name), join(root, "db", name));
  symlinkSync(join(db, "static/data/us"), join(root, "db/static/data/us"));
  outside = join(root, "db/static/data/secret.csv");
  writeFileSync(outside, "a\n1\n");
  // Every table with the columns it really has, and nothing in it but these few rows.
  const tables = readdirSync(join(db, "static/data/ask")).map((file) => `CREATE TABLE ${file.replace(".parquet", "")} AS FROM '${db}/static/data/ask/${file}' LIMIT 0;`).join("\n");
  writeFileSync(join(root, "make.sql"), `.bail on\n${tables}
    INSERT INTO areas BY NAME SELECT lpad(n::VARCHAR, 5, '0') AS zip_code, CASE WHEN n < 300 THEN 'TX' ELSE 'OH' END AS state, 1000 + n AS rent FROM range(500) t(n);
    INSERT INTO dictionary BY NAME SELECT * FROM (VALUES ('areas', '*', 'One row per ZIP code.', NULL), ('areas', 'zip_code', 'The ZIP code.', NULL), ('areas', 'state', 'Two-letter state.', NULL),
      ('areas', 'rent', 'Typical rent.', 'dollars a month')) t(table_name, column_name, meaning, unit);
    ${readdirSync(join(db, "static/data/ask")).map((file) => `COPY ${file.replace(".parquet", "")} TO '${data}/${file}';`).join("\n")}`);
  execFileSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", "-c", `.read ${join(root, "make.sql")}`]);
  places = await Places.open(root);
});

afterAll(() => places.close());

test("a SELECT over the map is answered, with its columns, and never more than the most rows", async () => {
  expect(await places.ask("SELECT state, count(*)::INTEGER AS zip_codes, min(rent) AS lowest FROM areas GROUP BY state ORDER BY state;")).toEqual({
    columns: [{ name: "state", type: "VARCHAR" }, { name: "zip_codes", type: "INTEGER" }, { name: "lowest", type: "INTEGER" }],
    rows: [{ state: "OH", zip_codes: 200, lowest: 1300 }, { state: "TX", zip_codes: 300, lowest: 1000 }], more: false,
  });
  const all = await places.ask("WITH cheap AS (SELECT * FROM areas) SELECT zip_code FROM cheap ORDER BY rent LIMIT 100000");
  expect(all.rows).toHaveLength(MOST_ROWS);
  expect(all.more).toBe(true);
});

test("an answer too large to send is refused inside the map, and a question may end in a comment", async () => {
  await expect(places.ask("SELECT repeat('x', 2000000) AS big FROM range(200)")).rejects.toMatchObject({ message: expect.stringMatching(/thousand characters/), why: "answer_too_large" });
  await expect(places.ask("SELECT repeat('x', 500000000) AS huge FROM range(5)")).rejects.toBeInstanceOf(BadQuery);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas -- how many")).rows).toEqual([{ n: 500 }]);
  await expect(places.ask("SELECT 1 AS answer, repeat('x', 3000000) AS big FROM range(20)")).rejects.toThrow(/thousand characters/); // whatever its columns are called
  expect((await places.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
}, 60_000);

test("anything but one SELECT is refused, and so is every file and setting outside the map", async () => {
  for (const sql of ["DROP VIEW areas", "CREATE TABLE t AS SELECT 1", "SELECT 1; SELECT 2", "COPY areas TO '/tmp/out.csv'", "SET enable_external_access = true", "ATTACH '/tmp/other.db' AS o",
    "INSTALL httpfs", "PRAGMA database_list", "SELEC 1", "SELECT 1) UNION ALL (SELECT 2", `SELECT * FROM read_csv('${outside}')`, "SELECT * FROM read_text('/etc/passwd')", "SELECT * FROM glob('/etc/*')",
    "SELECT * FROM read_parquet('https://example.com/x.parquet')", "SELECT * FROM '/etc/hostname'",
    // A SELECT can call what acts: these run any SQL, end the server, or hide either in a text.
    "SELECT quackapi_selfdispatch('CREATE TABLE t AS SELECT 1')", "SELECT * FROM QuackAPI_stop()", "SELECT 'a'.quackapi_selfdispatch()", "SELECT * FROM query('SELECT 1')", "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT * FROM quackapi_servers()'))", "SELECT (SELECT max(url) FROM quackapi_servers())", "SELECT getenv('QUACK_KEY')"])
    await expect(places.ask(sql), sql).rejects.toBeInstanceOf(BadQuery);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]); // and the map is as it was
});

test("a wrong name comes back with the nearest names in the dictionary, and the tools say the same to ChatGPT", async () => {
  await expect(places.ask("SELECT rent_usd FROM areas")).rejects.toThrow(/areas\.rent/);
  await expect(places.ask("SELECT * FROM zips")).rejects.toThrow(/Tables: areas/);
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "test", version: "0" });
  await createServer(new Homes(await database()), undefined, places).connect(far);
  await client.connect(near);
  const tools = (await client.listTools()).tools;
  expect(tools.find((t) => t.name === "query_places")!.description).toContain("areas: One row per ZIP code.");
  const described = await client.callTool({ name: "describe_places", arguments: { tables: ["areas"] } });
  const some = await client.callTool({ name: "describe_places", arguments: { tables: ["areas", "weather"] } });
  expect(some.content).toMatchObject([{ text: expect.stringContaining("No such table: weather.") }]);
  expect((described.structuredContent as { columns: { column_name: string; unit: string | null }[] }).columns).toContainEqual(expect.objectContaining({ column_name: "rent", unit: "dollars a month" }));
  const answer = await client.callTool({ name: "query_places", arguments: { sql: "SELECT zip_code FROM areas WHERE state = 'OH' ORDER BY rent LIMIT 2" } });
  expect(answer.structuredContent).toMatchObject({ rows: [{ zip_code: "00300" }, { zip_code: "00301" }], more: false });
  const refused = await client.callTool({ name: "query_places", arguments: { sql: "DELETE FROM areas" } });
  expect(refused).toMatchObject({ isError: true, content: [{ text: "Only a SELECT is allowed here." }] });
  await client.close();
});

test("the real map opens, its dictionary names every table, and the data it was made from cannot be read", async () => {
  const real = await Places.open(".."), tables = [...new Set(real.dictionary.map((c) => c.table_name))];
  for (const table of tables) expect((await real.ask(`SELECT count(*)::INTEGER AS n FROM ${table}`)).rows[0]!.n, table).toBeGreaterThan(0);
  expect(real.dictionary.filter((c) => c.column_name === "*").map((c) => c.table_name).sort()).toEqual([...tables].sort());
  expect(real.dictionary.filter((c) => /^(household_income|college_share)$/.test(c.column_name))).toEqual([]);
  for (const sql of ["SELECT * FROM read_parquet('../db/static/data/us/state=TX/us0.parquet') LIMIT 1", "SELECT * FROM '../db/static/data/us/*/*.parquet' LIMIT 1", "SELECT * FROM glob('../db/static/data/us/*')"])
    await expect(real.ask(sql), sql).rejects.toThrow(/Permission Error/);
  const cheap = await real.ask("SELECT zip_code FROM areas WHERE state = 'OH' AND zip_code IS NOT NULL LIMIT 3");
  expect(cheap.rows).toHaveLength(3);
});

test("a question that asks for more memory than there is, or runs too long, fails alone: the map goes on answering", async () => {
  await expect(places.ask("SELECT len(range(1000000000)) AS n")).rejects.toThrow(/more memory/); // 8 GB; DuckDB's own limit does not see it
  // slow questions do not hold up another, on the same opening of the map or on its own
  const other = await Places.open(root), slow = Array.from({ length: 4 }, () => places.ask("SELECT count(*) FROM range(100000000000) a, range(1000) b").then(() => "answered", (error: Error) => error.message));
  const began = performance.now();
  for (const map of [places, other]) expect((await map.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
  expect(performance.now() - began).toBeLessThan(2000);
  other.close();
  for (const said of await Promise.all(slow)) expect(said).toMatch(/more than 10 seconds/);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
}, 60_000);

// Found on 2026-12-30: a connection kept open held a worker for ten seconds, so with more questions at once than there are workers the rest waited for those.
test("more questions at once than the map has workers are all answered at once, time after time", async () => {
  const map = await Places.open(root), began = performance.now();
  for (let round = 0; round < 3; round++) await Promise.all(Array.from({ length: 40 }, () => map.ask("SELECT 1 AS answer")));
  expect(performance.now() - began).toBeLessThan(4000); // half a minute or more before
  map.close();
  // The homes' own process has more workers, and more is asked of it at once.
  expect(readFileSync("../db/serve_homes.sql", "utf8")).toContain("keep_alive_timeout_sec := 1,");
}, 60_000);

// Each question already has a worker of its own. With two threads for each, the largest of these ran out of memory in most runs. (Two as large as
// the first at once are still too much.)
test("nine questions at once over the whole country fit in the memory the live server gives the map", async () => {
  process.env.MAP_MEMORY = "180MB";
  const real = await Places.open("..").finally(() => { delete process.env.MAP_MEMORY; });
  const asked = ["SELECT name, count(kind) AS n FROM places GROUP BY name ORDER BY n DESC LIMIT 20", "SELECT state, median(rent) AS r FROM areas WHERE kind = 'zip' GROUP BY state ORDER BY r",
    "SELECT a.state, avg(n.miles) AS m FROM nearby n JOIN areas a USING (zip_code) WHERE a.kind = 'zip' GROUP BY a.state ORDER BY m", "SELECT * FROM ranks LIMIT 50", "SELECT * FROM alike LIMIT 50"];
  expect((await real.ask("SELECT current_setting('threads')::INTEGER AS threads")).rows).toEqual([{ threads: 1 }]);
  for (let burst = 0; burst < 4; burst++) {
    const answers = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => real.ask(asked[i < 5 ? i : 1 + i % 4]!)));
    expect(answers.flatMap((a) => (a.status === "rejected" ? [String(a.reason)] : []))).toEqual([]);
  }
  real.close();
}, 60_000);

test("a question asked as the map's process ends is answered with words, and the next one by a new process", async () => {
  const map = await Places.open(root), asked = map.ask("SELECT count(*) FROM range(100000000000) a, range(1000) b");
  setTimeout(() => map.close(), 300);
  await expect(asked).rejects.toMatchObject({ message: expect.stringMatching(/stopped and started again/), why: "map_stopped" });
  expect((await map.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
  map.close();
});

// What a fresh process can answer it can still answer after many heavy questions at once: the memory they used is given back.
// (Only Linux has the limit.)
test("after bursts of heavy questions the map has its room back, and answers as a new one does", async () => {
  const real = await Places.open(".."), large = "SELECT len(range(150000000))::INTEGER AS n";
  const heavy = ["SELECT len(list(name)) FROM places", "SELECT count(DISTINCT concat(name, latitude, longitude)) FROM places", "SELECT a.zip_code, list(p.name) AS x FROM areas a JOIN places p USING (zip_code) GROUP BY ALL ORDER BY len(x) DESC LIMIT 5",
    "SELECT * FROM areas ORDER BY zip_code DESC LIMIT 5", "SELECT len(range(60000000))", "SELECT len(string_agg(name, ',')) FROM places", "SELECT len(list(a)) FROM areas a"];
  expect((await real.ask(large)).rows).toEqual([{ n: 150000000 }]);
  const of = (file: string) => readFileSync(`/proc/${((real as unknown as { quack: Quack }).quack.answering as ChildProcess).pid}/${file}`, "utf8");
  const room = () => Number(/VmSize:\s+(\d+)/.exec(of("status"))![1]) / 1000; // MB of addresses
  const before = process.platform === "linux" ? room() : 0;
  // Without these the C library now and then keeps what a burst used, too seldom for the bursts below to show it every time.
  if (before) for (const name of ["TRIM", "MMAP"]) expect(of("environ")).toContain(`MALLOC_${name}_THRESHOLD_=131072`);
  for (let burst = 0; burst < 3; burst++) await Promise.allSettled(Array.from({ length: 16 }, (_, i) => real.ask(heavy[i % heavy.length]!)));
  expect((await real.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
  if (before) expect(room() - before, `MB more than before; the C library's main heap: ${/.*\[heap\]/.exec(of("maps"))?.[0]}`).toBeLessThan(200);
  await vi.waitFor(async () => expect((await real.ask(large)).rows).toEqual([{ n: 150000000 }]), { timeout: 15_000, interval: 1000 });
  real.close();
}, 90_000);

test("a map that no longer answers fails its check; one that cannot answer SELECT 1 after running out of memory is started again", async () => {
  const map = await Places.open(root), quack = (map as unknown as { quack: Quack }).quack, first = quack.answering as ChildProcess;
  await map.check();
  first.kill("SIGSTOP");
  await expect(map.check(500)).rejects.toThrow(/did not answer/);
  first.kill("SIGCONT");
  await map.check();
  const full = vi.spyOn(quack, "rows").mockResolvedValue([{ problem: null, status: 500, body: '{"detail": "Out of Memory Error: Allocation failure"}', columns: [] }]);
  await expect(map.check()).rejects.toThrow(/cannot answer SELECT 1/);
  await expect(map.ask("SELECT 1 AS answer")).rejects.toThrow(/more memory/);
  full.mockRestore();
  await vi.waitFor(() => expect(quack.answering).not.toBe(first));
  expect((await map.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
  map.close();
}, 30_000);
