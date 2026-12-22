// ChatGPT's own questions to the map: what it may ask, and what it may not. Uses a made-up map in a folder of its own.
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { DuckDBInstance } from "@duckdb/node-api";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Homes } from "../src/homes.js";
import { BadQuery, MOST_ROWS, Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { database } from "./database.js";

let places: Places, outside: string, folder: string;
beforeAll(async () => {
  process.env.PLACES_PROCESS_MB = "800"; // a smaller limit than the server's, so that the test leaves room for the others
  folder = mkdtempSync(join(tmpdir(), "map-"));
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  outside = join(mkdtempSync(join(tmpdir(), "secret-")), "secret.csv");
  writeFileSync(outside, "a\n1\n");
  await db.run(`COPY (SELECT lpad(n::VARCHAR, 5, '0') AS zip_code, CASE WHEN n < 300 THEN 'TX' ELSE 'OH' END AS state, 1000 + n AS rent FROM range(500) t(n)) TO '${folder}/areas.parquet' (FORMAT parquet)`);
  await db.run(`COPY (SELECT * FROM (VALUES ('areas', '*', 'One row per ZIP code.', NULL), ('areas', 'zip_code', 'The ZIP code.', NULL), ('areas', 'state', 'Two-letter state.', NULL),
    ('areas', 'rent', 'Typical rent.', 'dollars a month')) t(table_name, column_name, meaning, unit)) TO '${folder}/dictionary.parquet' (FORMAT parquet)`);
  writeFileSync(join(folder, "ask.sql"), `CREATE VIEW areas AS FROM read_parquet('${folder}/areas.parquet');\nCREATE VIEW dictionary AS FROM read_parquet('${folder}/dictionary.parquet');\n`);
  places = await Places.open(join(folder, "ask.sql"), folder, "/");
});

afterAll(() => places.close());

test("a SELECT over the map is answered, with its columns, and never more than the most rows", async () => {
  expect(await places.ask("SELECT state, count(*)::INTEGER AS zip_codes, min(rent) AS lowest FROM areas GROUP BY state ORDER BY state;")).toEqual({
    columns: [{ name: "state", type: "VARCHAR" }, { name: "zip_codes", type: "INTEGER" }, { name: "lowest", type: "BIGINT" }],
    rows: [{ state: "OH", zip_codes: 200, lowest: "1300" }, { state: "TX", zip_codes: 300, lowest: "1000" }], more: false,
  });
  const all = await places.ask("WITH cheap AS (SELECT * FROM areas) SELECT zip_code FROM cheap ORDER BY rent LIMIT 100000");
  expect(all.rows).toHaveLength(MOST_ROWS);
  expect(all.more).toBe(true);
});

test("an answer too large to send is refused inside the map, and a question may end in a comment", async () => {
  await expect(places.ask("SELECT repeat('x', 2000000) AS big FROM range(200)")).rejects.toThrow(/thousand characters/);
  await expect(places.ask("SELECT repeat('x', 500000000) AS huge FROM range(5)")).rejects.toBeInstanceOf(BadQuery);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas -- how many")).rows).toEqual([{ n: 500 }]);
  await expect(places.ask("SELECT 1 AS answer, repeat('x', 3000000) AS big FROM range(20)")).rejects.toThrow(/thousand characters/); // whatever its columns are called
  expect((await places.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
}, 60_000);

test("anything but one SELECT is refused, and so is every file and setting outside the map", async () => {
  for (const sql of ["DROP VIEW areas", "CREATE TABLE t AS SELECT 1", "SELECT 1; SELECT 2", "COPY areas TO '/tmp/out.csv'", "SET enable_external_access = true", "ATTACH '/tmp/other.db' AS o",
    "INSTALL httpfs", "PRAGMA database_list", "SELEC 1", "SELECT 1) UNION ALL (SELECT 2", `SELECT * FROM read_csv('${outside}')`, "SELECT * FROM read_text('/etc/passwd')", "SELECT * FROM glob('/etc/*')",
    "SELECT * FROM read_parquet('https://example.com/x.parquet')", "SELECT * FROM '/etc/hostname'"])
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
  const real = await Places.open(undefined, undefined, ".."), tables = [...new Set(real.dictionary.map((c) => c.table_name))];
  for (const table of tables) expect((await real.ask(`SELECT count(*)::INTEGER AS n FROM ${table}`)).rows[0]!.n, table).toBeGreaterThan(0);
  expect(real.dictionary.filter((c) => c.column_name === "*").map((c) => c.table_name).sort()).toEqual([...tables].sort());
  expect(real.dictionary.filter((c) => /^(household_income|college_share)$/.test(c.column_name))).toEqual([]);
  for (const sql of ["SELECT * FROM read_parquet('../db/static/data/us/state=TX/us0.parquet') LIMIT 1", "SELECT * FROM '../db/static/data/us/*/*.parquet' LIMIT 1", "SELECT * FROM glob('../db/static/data/us/*')"])
    await expect(real.ask(sql), sql).rejects.toThrow(/Permission Error/);
  const cheap = await real.ask("SELECT zip_code FROM areas WHERE state = 'OH' AND zip_code IS NOT NULL LIMIT 3");
  expect(cheap.rows).toHaveLength(3);
});

test("a question that takes more memory than DuckDB's limit holds back ends the map's process, not the server, and the map answers again", async () => {
  const before = process.memoryUsage.rss();
  await expect(places.ask("SELECT len(range(100000000)) AS n")).rejects.toThrow(/stopped and started again/);
  expect(process.memoryUsage.rss() - before).toBeLessThan(200e6);
  if (existsSync("/proc/self/statm")) expect(places.peak).toBeGreaterThan(0); // a Mac has no /proc to read it from; the worker itself was measured, and was ended close to its limit
  expect(places.peak).toBeLessThan(1.1e9);
  await expect(places.ask("SELECT len(range(1000000000)) AS n")).rejects.toThrow(/stopped and started again/);
  expect(places.peak).toBeLessThan(1.1e9);
  // four slow questions to one opening of the map do not hold up another
  const other = await Places.open(join(folder, "ask.sql"), folder, "/");
  const slow = Array.from({ length: 4 }, () => places.ask("SELECT count(*) FROM range(100000000000) a, range(1000) b").catch(() => null));
  const began = performance.now();
  expect((await other.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
  expect(performance.now() - began).toBeLessThan(2000);
  other.close();
  places.close(); // ends the four
  await Promise.all(slow);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
}, 60_000);

test("a question asked as the map's process ends is answered with words, and the next one by a new process", async () => {
  const map = await Places.open(join(folder, "ask.sql"), folder, "/");
  map.close();
  await expect(map.ask("SELECT count(*)::INTEGER AS n FROM areas")).rejects.toThrow(/stopped and started again/);
  await expect.poll(() => map.ask("SELECT count(*)::INTEGER AS n FROM areas").then((a) => a.rows, () => null), { timeout: 15_000 }).toEqual([{ n: 500 }]);
  map.close();
});
