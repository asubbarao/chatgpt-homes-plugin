import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { DuckDBInstance } from "@duckdb/node-api";
import { Homes, type SearchResult } from "../src/homes.js";
import { readRecords, taskRunner, type Task } from "../src/loader.js";
import { createServer } from "../src/server.js";

// Made-up homes in a made-up city. No listing-site data belongs in this repo.
const COLUMNS = "home_id, building_name, address, zip_code, latitude, longitude, bedrooms, bedrooms_max, price_usd, price_max_usd, year_built, photo_url, features";
const ROWS = `
  ('a:1', 'One', '1 Test Street', '00001', 30.00, -97, 2, 2, 2000, 2000, 1990, 'https://a.example/1.jpg', ['Garage Parking', 'Pet Friendly']),
  ('a:1b', 'One', '1 Test Street', '00001', 30.00, -97, 2, 2, 2100, 2100, 1990, NULL, NULL),
  ('b:1', 'One', '1 Test St.', '00001', 30.00, -97, 1, 3, 1500, 3000, NULL, NULL, NULL),
  ('a:2', NULL, '2 Test St', '00001', 30.01, -97, 2, 2, 2600, 2600, 2010, NULL, ['No Breed Restrictions']),
  ('a:3', NULL, '3 Test St', '00001', 30.50, -97, 1, 1, 1500, 1500, 2015, NULL, NULL),
  ('a:4', NULL, '4 Test St', '00002', NULL, NULL, NULL, NULL, 1800, 1800, NULL, NULL, NULL),
  ('b:5', 'Range', '5 Test St', '00002', 30.02, -97, 0, 3, 1200, 3500, NULL, NULL, NULL)`;

let homes: Homes;
let client: Client;

beforeAll(async () => {
  homes = await Homes.open(":memory:");
  const sql = (file: string) => readFileSync(`../db/${file}`, "utf8");
  await homes.run("CREATE MACRO dispatch(stmt) AS {'status': 200, 'error': NULL}"); // the real one needs quackapi
  await homes.run(sql("1_landed.sql"));
  await homes.run(sql("2_listings.sql"));
  await homes.run(`INSERT INTO listings BY NAME SELECT *, split_part(home_id, ':', 1) AS source, 'https://' || home_id AS source_url, 'for_rent' AS status,
    CASE WHEN bedrooms_max > bedrooms THEN 'building' ELSE 'unit' END AS listing_level,
    'Testville' AS city, 'TX' AS state, 'rent_monthly' AS price_kind, TIMESTAMPTZ '2026-12-21 12:00:00+00' AS fetched_at
    FROM (VALUES ${ROWS}) t(${COLUMNS})`);
  await homes.run(sql("3_places.sql"));
  await homes.run(sql("sources/records.sql"));
  // Stands in for 4_map.sql and 5_nearby.sql, which need the network and the spatial extension.
  await homes.run(`CREATE TABLE point_areas AS SELECT -98 AS west, 29.9 AS south, -96 AS east, 30.1 AS north;
    CREATE TABLE place_nearby AS SELECT place_id, [{'kind': 'school', 'name': 'Test School', 'miles': 0.4::DOUBLE}] AS nearby
    FROM listing_places WHERE home_id = 'a:1'`);
  await homes.run(sql("6_homes.sql"));
  const [near, far] = InMemoryTransport.createLinkedPair();
  await createServer(homes).connect(far);
  client = new Client({ name: "test", version: "0" });
  await client.connect(near);
});
afterAll(() => client.close());

const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
const search = async (args: Record<string, unknown>) =>
  (await call("search_homes", { city: "testville", state: "tx", looking_to: "rent", ...args })).structuredContent as SearchResult;
const ids = (r: SearchResult) => r.homes.map((h) => h.home_id);

test("a home that fails a must-have is left out; one with no data stays, last, as not_known", async () => {
  const found = await search({ must_have: { min_bedrooms: 2, max_price_usd: 2400 } });
  expect(ids(found)).toEqual(["a:1", "b:5", "a:4"]);
  expect(found.homes[2]!.criteria.map((c) => c.result)).toEqual(["met", "not_known"]);
});

test("a building whose range straddles the budget is not_known, not met", async () => {
  const [range] = await homes.byIds(["b:5"], { must_have: { max_price_usd: 2400, min_bedrooms: 2 } });
  expect(range!.criteria.map((c) => c.result)).toEqual(["not_known", "met"]);
});

test("a building with several units, or on two sites, is one result", async () => {
  const found = await search({});
  expect(found.homes_in_area).toBe(5);
  expect(found.homes).toHaveLength(5);
});

test("nice-to-haves change the order and remove nothing", async () => {
  const found = await search({ nice_to_have: { min_year_built: 2012 } });
  expect(found.total_matches).toBe(5);
  expect(ids(found)[0]).toBe("a:3");
});

test("a place carries the facts of every site that lists it", async () => {
  const [other] = await homes.byIds(["b:1"], { must_have: { features: ["garage"] } });
  expect(other).toMatchObject({ year_built: 1990, photo_url: "https://a.example/1.jpg", criteria: [{ result: "met" }] });
  expect(other!.listed_on.map((l) => [l.source, l.price_usd])).toEqual([["a", 2000], ["b", 1500]]);
});

test("different units at one address stay apart, and a renamed street does not", async () => {
  const rows = await homes.query(`SELECT street_key('12 Oak Drive Apt 4') = street_key('12 oak dr. #4') AS same,
    street_key('12 Oak Dr Apt 4') = street_key('12 Oak Dr Apt 5') AS different`);
  expect(rows).toEqual([{ same: true, different: false }]);
});

test("near a school works though no listing says so; unmapped places are not_known", async () => {
  const found = await homes.byIds(["a:1", "a:2", "a:3", "a:4"], { nearby: [{ kind: "school", max_miles: 1 }] });
  expect(found.map((h) => h.criteria[0]!.result)).toEqual(["met", "missed", "not_known", "not_known"]);
  expect(found[0]!.criteria[0]!.detail).toBe("Test School, 0.4 mi");
});

test("features match the wording sites use, and one nobody mentions is not_known", async () => {
  const found = await homes.byIds(["a:1", "a:2"], { must_have: { features: ["garage", "pets_allowed"] } });
  expect(found.map((h) => h.criteria.map((c) => c.result))).toEqual([["met", "met"], ["not_known", "not_known"]]);
});

test("near measures distance, drops homes too far away and keeps those with no location", async () => {
  const found = await search({ near: { label: "Test Park", latitude: 30, longitude: -97, max_miles: 1 } });
  expect(found.homes.map((h) => [h.home_id, h.miles_away])).toEqual([["b:1", 0], ["a:2", 0.69], ["a:4", null]]);
});

test("a wish no data covers is reported, not dropped", async () => {
  const found = await search({ other_wishes: ["quiet street"] });
  expect(found.homes[0]!.criteria).toEqual([{ ask: "quiet street", result: "not_known", must_have: false, detail: null }]);
});

test("no matches says which requirement to loosen", async () => {
  const found = await search({ must_have: { max_price_usd: 1000, min_bedrooms: 1 } });
  expect(found.total_matches).toBe(0);
  expect(found.if_you_drop).toEqual([{ ask: "up to $1,000", homes: 5 }]);
});

test("a city not on file is said plainly", async () => {
  const result = await call("search_homes", { city: "Nowhere", state: "TX", looking_to: "rent" });
  expect((result.content as { text: string }[])[0]!.text).toContain("No homes to rent found in Nowhere, TX");
});

test("quotes in what people type are data, not SQL", async () => {
  expect((await search({ city: "x' OR 1=1 --" })).homes_in_area).toBe(0);
});

test("show and compare keep the order asked, and unknown ids are an error", async () => {
  const shown = await call("compare_homes", { home_ids: ["a:3", "a:1"], must_have: { min_bedrooms: 2 } });
  expect(shown.structuredContent).toMatchObject({ view: "compare", homes: [{ home_id: "a:3" }, { home_id: "a:1" }] });
  expect((await call("show_homes", { home_ids: ["nope"] })).isError).toBe(true);
  expect((await call("get_home", { home_id: "nope" })).isError).toBe(true);
});

test("every tool declares all three hints, and only show and compare draw the widget", async () => {
  const { tools } = await client.listTools();
  for (const tool of tools) {
    for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"] as const) expect(typeof tool.annotations?.[hint]).toBe("boolean");
  }
  const drawing = tools.filter((t) => (t._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri);
  expect(drawing.map((t) => t.name).sort()).toEqual(["compare_homes", "show_homes"]);
  const { contents } = await client.readResource({ uri: "ui://homes/v1.html" });
  expect(contents[0]!.mimeType).toBe("text/html;profile=mcp-app");
});

// Home records arrive as files per ZIP code and per county. These stand in for the real ones.
test("records land whole, whatever fields a file has, and merge with the listings", async () => {
  const folder = mkdtempSync(`${tmpdir()}/records-`);
  const sources = { records: folder, places: `${folder}/places.txt` };
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  const load = new Homes(db);
  await load.run("CREATE MACRO dispatch(stmt) AS {'status': 200, 'error': NULL}");
  for (const file of ["1_landed.sql", "2_listings.sql", "3_places.sql", "sources/records.sql"]) await load.run(readFileSync(`../db/${file}`, "utf8"));
  // The ZIP file has a field nobody has seen before and lacks the sale fields; the county file is the usual shape.
  await load.run(`COPY (SELECT 'r1' AS id, '1 Test Street' AS street, NULL::VARCHAR AS unit, 'Testville' AS city, 'TX' AS state, '00001' AS zip, 30.0 AS lat, -97.0 AS lng,
      'single_family' AS property_type, 3 AS beds, 2.5 AS baths, 1800 AS sqft, 1975 AS year_built, true AS garage, 'gas' AS brand_new_field) TO '${folder}/zip=00001.parquet';
    COPY (SELECT * FROM (VALUES ('r2', '9 Far Rd', 'Testville', 'TX', '00003', 4, 3.0, 2400, 2019, true, 410000, DATE '2021-05-01'),
                                ('r3', '5 Other Rd', 'Elsewhere', 'TX', '00009', 2, 1.0, 900, 1950, NULL, NULL, NULL))
      t(id, street, city, state, zip, beds, baths, sqft, year_built, pool, last_sold_price, last_sold_date)) TO '${folder}/county=48001.parquet';
    COPY (SELECT 'TX' AS STATE, '48' AS STATEFP, '001' AS COUNTYFP, 'Test County' AS COUNTYNAME, 'Testville city' AS PLACENAME) TO '${folder}/places.txt' (DELIMITER '|', HEADER)`);
  await readRecords(db, { city: "Testville", state: "TX", zip_code: "00001" }, sources);
  await readRecords(db, { city: "testville", state: "tx" }, sources);
  await expect(readRecords(db, { city: "Nowhere", state: "TX" }, sources)).rejects.toThrow("no place called Nowhere");
  expect(await load.query("SELECT DISTINCT record_id, year_built, features, last_sold_usd FROM records ORDER BY 1")).toEqual([
    { record_id: "r1", year_built: 1975, features: ["Garage"], last_sold_usd: null },
    { record_id: "r2", year_built: 2019, features: ["Pool"], last_sold_usd: 410000 },
  ]);
  expect(await load.query("SELECT fact.brand_new_field::VARCHAR AS kept FROM landed WHERE fact.id::VARCHAR = 'r1'")).toEqual([{ kept: "gas" }]);

  // One listing site shows r1's address for sale with no year or size; the record fills them in.
  await load.run(`INSERT INTO listings BY NAME SELECT 's:1' AS home_id, 's' AS source, 'https://s/1' AS source_url, now() AS fetched_at, 'for_sale' AS status,
      'unit' AS listing_level, '1 Test St.' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 350000 AS price_usd, 'list' AS price_kind`);
  await load.run(readFileSync("../db/3_places.sql", "utf8"));
  await load.run("CREATE TABLE point_areas (west DOUBLE, south DOUBLE, east DOUBLE, north DOUBLE); CREATE TABLE place_nearby (place_id VARCHAR, nearby STRUCT(kind VARCHAR, name VARCHAR, miles DOUBLE)[])");
  await load.run(readFileSync("../db/6_homes.sql", "utf8"));
  const everything = await load.search({ city: "Testville", state: "TX", looking_to: "any" }, { must_have: { min_bedrooms: 3 } }, 10);
  expect(everything.homes.map((h) => [h.home_id, h.status, h.price_usd, h.year_built, h.bedrooms, h.last_sold_usd])).toEqual([
    ["s:1", "for_sale", 350000, 1975, 3, null],
    ["record:r2", "not_listed", null, 2019, 4, 410000],
  ]);
  const forSale = await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, {}, 10);
  expect(forSale.homes.map((h) => h.home_id)).toEqual(["s:1"]);
});

// The control table decides what is fetched and when. Here the "fetching" is a stand-in that records what ran.
test("the control table fetches each thing once, a few at a time, most urgent first, and remembers failures", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run(readFileSync("../db/0_control.sql", "utf8"));
  await db.run("INSERT INTO fetch_sources VALUES ('site', 1, 0, INTERVAL 1 DAY, INTERVAL 1 DAY), ('files', 2, 0, INTERVAL 1 DAY, INTERVAL 0 SECONDS)");
  const ran: string[] = [];
  let atOnce = 0, most = 0;
  const runner = await taskRunner(db, async (task) => {
    ran.push(task.task);
    most = Math.max(most, ++atOnce);
    await new Promise((done) => setTimeout(done, 20));
    atOnce--;
    if (task.task === "f:bad") throw new Error("refused");
  });
  const task = (name: string, source: string, priority: 1 | 2 = 1): Task => ({ task: name, source, label: name, detail: { n: name }, priority });
  const settle = async (tasks: Task[]) => Promise.all(await runner.asked(tasks));

  // Later pages are queued first, but the page a search waits for goes ahead of them; the site gets one request at a time.
  const later = settle([task("s:2", "site", 2), task("s:3", "site", 2)]);
  const first = settle([task("s:1", "site")]);
  const files = settle([task("f:1", "files"), task("f:2", "files"), task("f:3", "files"), task("f:bad", "files")]);
  expect(await first).toEqual(["done"]);
  expect(await files).toEqual(["done", "done", "done", "failed"]);
  await later;
  expect(ran.filter((name) => name.startsWith("s:"))).toEqual(["s:1", "s:2", "s:3"]);
  expect(most).toBeLessThanOrEqual(3); // one for the site, two for the files

  // Asked again while fresh: answered from the table, nothing fetched. The failure may be retried, and is.
  const before = ran.length;
  expect(await settle([task("s:1", "site"), task("f:1", "files"), task("f:bad", "files")])).toEqual(["done", "done", "failed"]);
  expect(ran.slice(before)).toEqual(["f:bad"]);
  expect(await new Homes(db).query("SELECT task, state, error, seconds >= 0 AS timed FROM fetch_tasks WHERE source = 'files' ORDER BY task")).toEqual([
    { task: "f:1", state: "done", error: null, timed: true }, { task: "f:2", state: "done", error: null, timed: true },
    { task: "f:3", state: "done", error: null, timed: true }, { task: "f:bad", state: "failed", error: "refused", timed: true },
  ]);

  // A server that stopped mid-task carries on when it starts again.
  await db.run("UPDATE fetch_tasks SET state = 'running' WHERE task = 'f:2'");
  await db.run(readFileSync("../db/0_control.sql", "utf8"));
  const again = await taskRunner(db, async (t) => { ran.push(`again ${t.task}`); });
  await again.start();
  expect(await Promise.all(await again.asked([task("f:2", "files")]))).toEqual(["done"]);
  expect(ran.at(-1)).toBe("again f:2");
});
