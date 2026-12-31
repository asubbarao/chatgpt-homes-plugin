// ChatGPT's own questions to the map: what it may ask, and what it may not. Uses a made-up map in a folder of its own.
import { execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { BadQuery, HOMES_COLUMNS, MOST_ROWS, Places } from "../src/query.js";
import { Quack } from "../src/quack.js";
import { createServer } from "../src/server.js";
import { database, Homes, type Data } from "./database.js";

// A made-up map in a repo folder of its own, served by the same SQL as the real one.
let places: Places, own: Data, outside: string, root: string;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "map-"));
  const db = resolve("../db"), data = join(root, "db/static/data/ask");
  mkdirSync(data, { recursive: true });
  for (const name of ["serve_sql.sql", "log.sql", "asks.sql", "routes", "static/ask.sql"]) symlinkSync(join(db, name), join(root, "db", name));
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
  own = await database(); // the plugin's own process, one for all of these tests
  places = await Places.open(own, root);
});

afterAll(() => { places.close(); own.close(); });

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
  await expect(places.ask("SELECT repeat('x', 2000000) AS big FROM range(80)")).rejects.toMatchObject({ message: expect.stringMatching(/thousand characters/), why: "answer_too_large" });
  // so large that there is no room to write it: said in our words, not in DuckDB's
  await expect(places.ask("SELECT repeat('x', 2000000) AS big FROM range(200)")).rejects.toMatchObject({ message: expect.stringMatching(/more memory/), why: "out_of_memory" });
  await expect(places.ask("SELECT repeat('x', 500000000) AS huge FROM range(5)")).rejects.toBeInstanceOf(BadQuery);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas -- how many")).rows).toEqual([{ n: 500 }]);
  await expect(places.ask("SELECT 1 AS answer, repeat('x', 3000000) AS big FROM range(20)")).rejects.toThrow(/thousand characters/); // whatever its columns are called
  expect((await places.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
}, 60_000);

test("anything but one SELECT is refused, and so is every file and setting outside the map", async () => {
  for (const sql of ["DROP VIEW areas", "CREATE TABLE t AS SELECT 1", "SELECT 1; SELECT 2", "COPY areas TO '/tmp/out.csv'", "SET enable_external_access = true", "ATTACH '/tmp/other.db' AS o",
    "INSTALL httpfs", "SELECT * FROM read_parquet('data/asked/*.parquet')", "SELECT * FROM 'data/asked/*.parquet'", "SELECT * FROM parquet_scan('db/static/data/ask/areas.parquet')", "SELECT * FROM parquet_metadata('data/asked/*')", "SELECT * FROM homes", "PRAGMA database_list", "SELEC 1", "SELECT 1) UNION ALL (SELECT 2", `SELECT * FROM read_csv('${outside}')`, "SELECT * FROM read_text('/etc/passwd')", "SELECT * FROM glob('/etc/*')",
    // a name cut up over catalog, schema and table, and functions that open what they are given
    `SELECT * FROM "data/asked/*"."parquet"`, `SELECT * FROM "data/asked/*"."x"."parquet"`, `FROM (DESCRIBE "data/asked/*".parquet)`, `FROM (SUMMARIZE "data/asked/*".parquet)`, "FROM histogram('data/asked/*.parquet', home_id)",
    "FROM histogram_values('data/asked/*.parquet', home_id)", "FROM query_table(['areas'])", "FROM duckdb_logs()", "SELECT write_log('x')",
    "SELECT * FROM read_parquet('https://example.com/x.parquet')", "SELECT * FROM '/etc/hostname'",
    // A SELECT can call what acts: these run any SQL, end the server, or hide either in a text.
    "SELECT quackapi_selfdispatch('CREATE TABLE t AS SELECT 1')", "SELECT * FROM QuackAPI_stop()", "SELECT 'a'.quackapi_selfdispatch()", "SELECT * FROM query('SELECT 1')", "SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT * FROM quackapi_servers()'))", "SELECT (SELECT max(url) FROM quackapi_servers())", "SELECT getenv('QUACK_KEY')"])
    await expect(places.ask(sql), sql).rejects.toBeInstanceOf(BadQuery);
  for (const sql of ["SELECT 1 / 2 AS half", "SELECT unnest([1, 2]) AS n", "SELECT x FROM range(3) t(x), unnest([1]) u(y)", "SELECT cardinality(histogram(rent)) AS n FROM areas", "FROM (SUMMARIZE areas)", "SELECT rent FROM main.areas LIMIT 1"])
    expect((await places.ask(sql)).rows.length, sql).toBeGreaterThan(0);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]); // and the map is as it was
});

// DuckDB's parser calls a SELECT over a WITH step that writes one SELECT. DuckDB itself refuses such a step only because the route runs the question inside
// another SELECT, so the check has to say no by itself.
test("a WITH step that writes is refused by the check itself, wherever it stands, and one that reads is answered", async () => {
  const writes = ["INSERT INTO quackapi_loaded VALUES ('x') RETURNING *", "INSERT INTO quackapi_loaded VALUES ('x')", "UPDATE quackapi_loaded SET extension_version = 'x' RETURNING *",
    "DELETE FROM quackapi_loaded RETURNING *", "COPY areas TO '/tmp/out.csv'", "COPY (SELECT 1 AS a) TO 'data/asked/x.parquet'"];
  for (const write of writes) for (const sql of [`WITH x AS (${write}) SELECT * FROM x`, `WITH x AS MATERIALIZED (${write}) SELECT 1`, `WITH a AS (SELECT 1), x AS (${write}) SELECT * FROM a`,
    `SELECT * FROM (WITH x AS (${write}) SELECT * FROM x)`, `SELECT (WITH x AS (${write}) SELECT 1) AS n`, `WITH a AS (WITH x AS (${write}) SELECT * FROM x) SELECT * FROM a`,
    `SELECT 1 AS n UNION ALL (WITH x AS (${write}) SELECT 1)`])
    await expect(places.ask(sql), sql).rejects.toThrow("Only a SELECT is allowed here.");
  // what DuckDB lets nobody write there, and other ways to act or to look elsewhere
  for (const sql of ["WITH x AS (MERGE INTO quackapi_loaded t USING areas s ON t.extension_version = s.state WHEN MATCHED THEN DELETE RETURNING *) SELECT * FROM x", "WITH x AS (CREATE TABLE t AS SELECT 1) SELECT 1",
    "WITH x AS (ATTACH '/tmp/o.db') SELECT 1", "WITH x AS (SET threads = 4) SELECT 1", "WITH x AS (SELECT 1 AS n) INSERT INTO quackapi_loaded SELECT n FROM x", "SELECT 1); DROP VIEW areas; SELECT * FROM (SELECT 1",
    "EXPLAIN ANALYZE DELETE FROM quackapi_loaded", "CALL quackapi_stop()", "CONNECT 'quack:localhost'", "USE memory", "CREATE ROUTE z GET '/z' AS SELECT 1", "FROM (PIVOT 'data/asked/x.parquet' ON a USING max(b))",
    "SUMMARIZE 'data/asked/x.parquet'", "SELECT system.main.quackapi_stop()", "SELECT list_transform([1], lambda x: quackapi_selfdispatch('SELECT 1'))", "SELECT 1 LIMIT (SELECT quackapi_stop())",
    "SELECT count(*) FILTER (quackapi_stop() IS NULL)", "SELECT try(quackapi_get('http://127.0.0.1/health'))", "FROM sniff_csv('/etc/passwd')", "SELECT getenv('PATH')", "SELECT $saved_folder AS f"])
    await expect(places.ask(sql), sql).rejects.toBeInstanceOf(BadQuery);
  for (const sql of ["WITH a AS (SELECT 1 AS n UNION SELECT 2), b AS (VALUES (1)) SELECT * FROM a, b", "WITH RECURSIVE r AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT n FROM r",
    "WITH RECURSIVE r(n) USING KEY (n) AS (SELECT 1 UNION SELECT n + 1 FROM r WHERE n < 3) FROM r", "WITH a AS (WITH b AS (SELECT 1 AS n) FROM b) FROM a", "WITH a AS (SUMMARIZE areas) FROM a",
    "WITH a AS (FROM areas WHERE state = 'INSERT') SELECT count(*) AS n FROM a"])
    expect((await places.ask(sql)).rows.length, sql).toBeGreaterThan(0);
  // DuckDB makes several statements of a PIVOT that does not list its values, so it cannot be run: the answer says what to write
  await expect(places.ask("WITH p AS (PIVOT areas ON state USING max(rent)) FROM p")).rejects.toThrow(/PIVOT.*IN \(/);
  expect((await places.ask("WITH p AS (PIVOT (SELECT state, rent FROM areas) ON state IN ('OH', 'TX') USING max(rent)) FROM p")).rows).toEqual([{ OH: 1499, TX: 1299 }]);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM quackapi_loaded WHERE extension_version <> 'x'")).rows).toEqual([{ n: 1 }]); // nothing was written
});

test("a wrong name comes back with the nearest names in the dictionary, and the tools say the same to ChatGPT", async () => {
  await expect(places.ask("SELECT rent_usd FROM areas")).rejects.toThrow(/areas\.rent/);
  await expect(places.ask("SELECT * FROM zips")).rejects.toThrow(/Tables: areas/);
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "test", version: "0" });
  await createServer(new Homes(own), undefined, places).connect(far);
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
  const real = await Places.open(own, ".."), tables = [...new Set(real.dictionary.map((c) => c.table_name))];
  for (const table of tables) expect((await real.ask(`SELECT count(*)::INTEGER AS n FROM ${table}`)).rows[0]!.n, table).toBeGreaterThan(0);
  expect(real.dictionary.filter((c) => c.column_name === "*").map((c) => c.table_name).sort()).toEqual([...tables].sort());
  expect(real.dictionary.filter((c) => /^(household_income|college_share)$/.test(c.column_name))).toEqual([]);
  for (const sql of ["SELECT * FROM read_parquet('../db/static/data/us/areas.parquet') LIMIT 1", "SELECT * FROM '../db/static/data/us/*.parquet' LIMIT 1", "SELECT * FROM glob('../db/static/data/us/*')"])
    await expect(real.ask(sql), sql).rejects.toBeInstanceOf(BadQuery);
  // Refused by name above; and were a way found around the names, the process itself cannot open them.
  const locked = new Quack("plugin/perf/serve_sql.sql", { root: resolve("..") });
  await vi.waitFor(async () => {
    const [ran] = await locked.rows<{ body: string }>("/test/run", { sql: "SELECT * FROM read_parquet('db/static/data/us/areas.parquet') LIMIT 1" });
    expect(ran!.body).toContain("Permission Error");
  }, { timeout: 5000 });
  locked.close();
  const cheap = await real.ask("SELECT zip_code FROM areas WHERE state = 'OH' AND zip_code IS NOT NULL LIMIT 3");
  expect(cheap.rows).toHaveLength(3);
  real.close();
});

test("a question that asks for more memory than there is, or runs too long, fails alone: the map goes on answering", async () => {
  await expect(places.ask("SELECT len(range(1000000000)) AS n")).rejects.toThrow(/more memory/); // 8 GB; DuckDB's own limit does not see it
  // slow questions do not hold up another, on the same opening of the map or on its own
  const other = await Places.open(own, root), slow = Array.from({ length: 4 }, () => places.ask("SELECT count(*) FROM range(100000000000) a, range(1000) b").then(() => "answered", (error: Error) => error.message));
  const began = performance.now();
  for (const map of [places, other]) expect((await map.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
  expect(performance.now() - began).toBeLessThan(2000);
  other.close();
  for (const said of await Promise.all(slow)) expect(said).toMatch(/more than 10 seconds/);
  expect((await places.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
}, 60_000);

// Found on 2026-12-30: a connection kept open held a worker for ten seconds, so with more questions at once than there are workers the rest waited for those.
test("more questions at once than the map has workers are all answered at once, time after time", async () => {
  const map = await Places.open(own, root), began = performance.now();
  for (let round = 0; round < 3; round++) await Promise.all(Array.from({ length: 40 }, () => map.ask("SELECT 1 AS answer")));
  expect(performance.now() - began).toBeLessThan(4000); // half a minute or more before
  map.close();
  // The homes' own process has more workers, and more is asked of it at once.
  expect(readFileSync("../db/serve_homes.sql", "utf8")).toContain("keep_alive_timeout_sec := 1,");
}, 60_000);

// Each question already has a worker of its own. With two threads for each, the largest of these ran out of memory in most runs: 38 of 468
// questions, and none of 3,168 with one. One is let through, because once, with every test running beside it, one was refused. (Two as large as the
// first at once are still too much.)
test("nine questions at once over the whole country fit in the memory the live server gives the map", async () => {
  process.env.SQL_MEMORY = "180MB";
  const real = await Places.open(own, "..").finally(() => { delete process.env.SQL_MEMORY; });
  const asked = ["SELECT name, count(kind) AS n FROM places GROUP BY name ORDER BY n DESC LIMIT 20", "SELECT state, median(rent) AS r FROM areas WHERE kind = 'zip' GROUP BY state ORDER BY r",
    "SELECT a.state, avg(n.miles) AS m FROM nearby n JOIN areas a USING (zip_code) WHERE a.kind = 'zip' GROUP BY a.state ORDER BY m", "SELECT * FROM ranks LIMIT 50", "SELECT * FROM alike LIMIT 50"];
  expect((await real.ask("SELECT current_setting('threads')::INTEGER AS threads")).rows).toEqual([{ threads: 1 }]);
  const refused: string[] = [];
  for (let burst = 0; burst < 8; burst++) {
    const answers = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => real.ask(asked[i < 5 ? i : 1 + i % 4]!)));
    refused.push(...answers.flatMap((a) => (a.status === "rejected" ? [String(a.reason)] : [])));
  }
  expect(refused.length, refused.join()).toBeLessThan(2);
  real.close();
}, 60_000);

test("a question asked as the map's process ends is answered with words, and the next one by a new process", async () => {
  const map = await Places.open(own, root), asked = map.ask("SELECT count(*) FROM range(100000000000) a, range(1000) b");
  setTimeout(() => map.close(), 300);
  await expect(asked).rejects.toMatchObject({ message: expect.stringMatching(/stopped and started again/), why: "map_stopped" });
  expect((await map.ask("SELECT count(*)::INTEGER AS n FROM areas")).rows).toEqual([{ n: 500 }]);
  map.close();
});

// A fixed limit was too tight on GitHub's machine, where the process stands at more addresses before anybody asks anything (2026-12-31).
test.runIf(process.platform === "linux")("a process may ask for no more than 500 MB beyond what it stood at once it had started, and the next one too", async () => {
  const told = vi.spyOn(console, "log").mockImplementation(() => {}), real = await Places.open(own, "..");
  const sql = (real as unknown as { sql: Quack }).sql, most = () => Number(/Max address space\s+(\d+)/.exec(readFileSync(`/proc/${(sql.answering as ChildProcess).pid}/limits`, "utf8"))![1]) / 1e6;
  const stood = () => told.mock.calls.map(([line]) => /"addresses_mb":(\d+)/.exec(String(line))?.[1]).filter(Boolean).map(Number);
  try {
    await vi.waitFor(() => expect(stood()).toContain(most() - 500), 10_000); // the test before may still tell of its own process
    const first = sql.answering as ChildProcess;
    told.mockClear();
    first.kill("SIGKILL");
    await vi.waitFor(() => expect(sql.answering).toBeUndefined(), 10_000);
    await real.ask("SELECT 1 AS answer");
    expect(sql.answering).not.toBe(first);
    await vi.waitFor(() => expect(stood()).toEqual([most() - 500]), 10_000);
  } finally { told.mockRestore(); real.close(); }
}, 60_000);

// What a fresh process can answer it can still answer after many heavy questions at once: the memory they used is given back.
// (Only Linux has the limit.)
test("after bursts of heavy questions the map has its room back, and answers as a new one does", async () => {
  const real = await Places.open(own, ".."), large = "SELECT len(range(20000000))::INTEGER AS n";
  const heavy = ["SELECT len(list(name)) FROM places", "SELECT count(DISTINCT concat(name, latitude, longitude)) FROM places", "SELECT a.zip_code, list(p.name) AS x FROM areas a JOIN places p USING (zip_code) GROUP BY ALL ORDER BY len(x) DESC LIMIT 5",
    "SELECT * FROM areas ORDER BY zip_code DESC LIMIT 5", "SELECT len(range(60000000))", "SELECT len(string_agg(name, ',')) FROM places", "SELECT len(list(a)) FROM areas a"];
  expect((await real.ask(large)).rows).toEqual([{ n: 20000000 }]);
  const of = (file: string) => readFileSync(`/proc/${((real as unknown as { sql: Quack }).sql.answering as ChildProcess).pid}/${file}`, "utf8");
  const room = () => Number(/VmSize:\s+(\d+)/.exec(of("status"))![1]) / 1000; // MB of addresses
  const before = process.platform === "linux" ? room() : 0;
  // Without these the C library now and then keeps what a burst used, too seldom for the bursts below to show it every time.
  if (before) for (const name of ["TRIM", "MMAP"]) expect(of("environ")).toContain(`MALLOC_${name}_THRESHOLD_=131072`);
  for (let burst = 0; burst < 3; burst++) await Promise.allSettled(Array.from({ length: 16 }, (_, i) => real.ask(heavy[i % heavy.length]!)));
  expect((await real.ask("SELECT 1 AS answer")).rows).toEqual([{ answer: 1 }]);
  if (before) expect(room() - before, `MB more than before; the C library's main heap: ${/.*\[heap\]/.exec(of("maps"))?.[0]}`).toBeLessThan(200);
  await vi.waitFor(async () => expect((await real.ask(large)).rows).toEqual([{ n: 20000000 }]), { timeout: 15_000, interval: 1000 });
  // Found on 2026-12-30: DuckDB's own limit does not count a list as it is made, and under 3,000 MB of addresses one short question held 1,700 of a server's 1,000.
  await expect(real.ask("SELECT len(range(60000000)) AS n")).rejects.toThrow(/more memory/);
  if (before) expect(Number(/VmHWM:\s+(\d+)/.exec(of("status"))![1]) / 1000, "MB the process ever held").toBeLessThan(600);
  real.close();
}, 90_000);

test("a map that no longer answers fails its check; one that cannot answer SELECT 1 after running out of memory is started again", async () => {
  const map = await Places.open(own, root), quack = (map as unknown as { sql: Quack }).sql, first = quack.answering as ChildProcess;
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

// Two processes, each with one job. What ChatGPT asks can take its own down, and nothing the plugin itself does notices.
test("the map's own questions are answered while the process for ChatGPT's SQL is stopped, and after it was ended", async () => {
  const mine = await Places.open(own, ".."), sql = (mine as unknown as { sql: Quack }).sql, child = sql.answering as ChildProcess;
  child.kill("SIGSTOP");
  expect((await mine.rows<{ id: string }>("/areas", { areas: ["78704"] })).length).toBe(1);
  child.kill("SIGKILL");
  expect((await mine.rows<{ tag: string }>("/tags")).length).toBeGreaterThan(5);
  await expect(mine.rows("/ask", { sql: "SELECT 1" })).rejects.toMatchObject({ status: 404 }); // the plugin's process has no route that runs SQL it is sent
  await expect(mine.rows("/../sql", { sql: "SELECT 1" })).rejects.toMatchObject({ status: 404 });
  mine.close();
});

test("ChatGPT asks about all the homes of a search in SQL, together with the map, and never about another search's", async () => {
  const homes = new Homes(own);
  await homes.query(`INSERT INTO listings BY NAME SELECT 'a:' || i AS home_id, (100 + i) || ' Oak St' AS address, 30.25 AS latitude, -97.76 AS longitude, 1 + i % 4 AS bedrooms, 2.0 AS bathrooms, 1000 + i * 20 AS sqft,
      200000 + i * 10000 AS price_usd, 'single-family' AS property_type, 'a' AS source, 'https://a.example/' || i AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Austin' AS city, 'TX' AS state,
      CASE WHEN i < 30 THEN '78704' ELSE '78745' END AS zip_code, 'list' AS price_kind, now() AS fetched_at, '1' AS page FROM range(300) t(i)`);
  // the same house on a second site is still one home, at the lower price
  await homes.query(`INSERT INTO listings BY NAME SELECT 'b:7' AS home_id, '107 Oak Street' AS address, 30.25 AS latitude, -97.76 AS longitude, 4 AS bedrooms, 2.0 AS bathrooms, 1140 AS sqft, 265000 AS price_usd, 'b' AS source,
      'https://b.example/7' AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Austin' AS city, 'TX' AS state, '78704' AS zip_code, 'list' AS price_kind, now() AS fetched_at, '1' AS page`);
  const places = await homes.places(".."), [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "test", version: "0" });
  await createServer(homes, undefined, places).connect(far);
  await client.connect(near);
  const search = { city: "Austin", state: "TX", looking_to: "buy" };
  const find = async (wants = {}, from = search) => (await client.callTool({ name: "search_homes", arguments: { ...from, ...wants } })).structuredContent as { homes_table: string; total_matches: number };
  const every = await find(), ask = (sql: string, { homes_table } = every) => client.callTool({ name: "query_places", arguments: { sql, homes_table } });
  const all = await ask("SELECT h.zip_code, count(h.home_id)::INTEGER AS homes, min(price_usd) AS lowest, max(a.home_value) > 0 AS known FROM homes h JOIN areas a ON a.zip_code = h.zip_code AND a.kind = 'zip' GROUP BY ALL ORDER BY homes");
  expect(all.structuredContent).toMatchObject({ homes_asked: 300, rows: [{ zip_code: "78704", homes: 30, lowest: 200000, known: true }, { zip_code: "78745", homes: 270, known: true }] });
  expect((await ask("SELECT price_usd, usd_per_sqft FROM homes WHERE starts_with(address, '107 ')")).structuredContent).toMatchObject({ rows: [{ price_usd: 265000, usd_per_sqft: 232.46 }] });
  // what the search asked for is asked here too, by the same rules
  const found = await find({ must_have: { min_bedrooms: 4, max_price_usd: 400000 } }), few = await ask("SELECT min(bedrooms) AS beds, max(price_usd) AS price FROM homes", found);
  expect(few.structuredContent).toMatchObject({ homes_asked: found.total_matches, rows: [{ beds: 4, price: 390000 }] });
  // every column ChatGPT is told of is there, and no other
  const { columns } = (await ask("SELECT * FROM homes LIMIT 1")).structuredContent as { columns: { name: string }[] };
  expect(HOMES_COLUMNS.slice(1).map((c) => c.column_name)).toEqual(columns.map((c) => c.name));
  // wrong SQL comes back with words to mend it; a search the server no longer knows is to be made again, and one that found nothing has an empty table
  expect((await ask("SELECT rent FROM homes")).content).toMatchObject([{ text: expect.stringMatching(/homes\.rent_yield_percent.*Tables: homes/) }]);
  expect(await ask("SELECT 1 AS one", { homes_table: "0123456789ab", total_matches: 0 })).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/search_homes again/) }] });
  expect((await ask("SELECT count(home_id)::INTEGER AS n FROM homes", await find({}, { ...search, city: "Dallas" }))).structuredContent).toMatchObject({ homes_asked: 0, rows: [{ n: 0 }] });
  expect(await ask("SELECT * FROM read_parquet('data/asked/*.parquet')")).toMatchObject({ isError: true });
  await expect(places.ask("SELECT 1 AS one", "../../db/static/data/ask/areas")).rejects.toThrow(/no such homes/);
  // the same question over the same homes is saved once
  const [one, two] = await Promise.all([homes.saved(every.homes_table), homes.saved(every.homes_table)]);
  expect(one!.name).toBe(two!.name);
  // a file that is gone, as after the homes' process was started again, is made anew without a word
  const { saved } = homes, held = vi.spyOn(homes, "saved").mockImplementationOnce(async () => ({ name: "0".repeat(32), homes: 300 }));
  expect((await ask("SELECT count(home_id)::INTEGER AS n FROM homes")).structuredContent).toMatchObject({ homes_asked: 300, rows: [{ n: 300 }] });
  expect(held).toHaveBeenCalledTimes(2);
  held.mockRestore();
  expect(homes.saved).toBe(saved);
  await client.close();
  places.close();
});
