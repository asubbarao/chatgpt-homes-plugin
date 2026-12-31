// What the plan (docs/plan.md) promises, one test for each item that can be checked without the network or a browser. An
// item that is not built yet is `todo`: its test fails today, and the run stays green only while it does. Whoever builds
// it changes `todo` to `test`. To see why each one fails: PLAN=1 npx vitest run test/plan.test.ts
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test as built, vi } from "vitest";
import { z } from "zod";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { MadeUpHomes } from "../evals/homes.js";
import { readPage } from "../src/fetch.js";
import { NEW_CITIES, wantsShape, type Home, type Wants } from "../src/homes.js";
import { planAll, unread, type Page } from "../src/plan.js";
import { type Task } from "../src/runner.js";
import { createServer } from "../src/server.js";
import * as words from "../src/words.js";
import { similar } from "../web/like.js";
import { database, Homes, type Data } from "./database.js";

const todo = process.env.PLAN ? built : built.fails;

const ZIPS = ["78701", "78702", "78703", "78704", "78705", "78721", "78722", "78723", "78731", "78741", "78745", "78751"];
const PARK: Wants = { nearby: [{ kind: "park", max_miles: 1 }] };
let data: Data, homes: Homes, client: Client;

const connect = async (to: Homes) => {
  const [near, far] = InMemoryTransport.createLinkedPair(), made = new Client({ name: "plan", version: "0" });
  await createServer(to).connect(far);
  await made.connect(near);
  return made;
};
const call = async (name: string, args: Record<string, unknown>, on = client) => {
  const answer = await on.callTool({ name, arguments: args });
  return { ...answer, said: ((answer.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join(" ") };
};
// Listings with only what a test is about; the rest is ordinary.
const list = (into: Homes, rows: Partial<Home & { listing_level: string; page: string }>[]) => into.query(`INSERT INTO listings BY NAME SELECT * FROM (SELECT unnest(from_json(?::JSON, '[{"page":"VARCHAR","home_id":"VARCHAR","source":"VARCHAR","source_url":"VARCHAR","fetched_at":"TIMESTAMPTZ","status":"VARCHAR","listing_level":"VARCHAR","address":"VARCHAR","city":"VARCHAR","state":"VARCHAR","zip_code":"VARCHAR","latitude":"DOUBLE","longitude":"DOUBLE","bedrooms":"DOUBLE","bedrooms_max":"DOUBLE","price_usd":"INTEGER","price_max_usd":"INTEGER","price_kind":"VARCHAR","property_type":"VARCHAR","features":["VARCHAR"]}]'), recursive := true))`,
  [JSON.stringify(rows.map((row, i) => ({ page: "p", home_id: `rentable:${i}`, source: "rentable", source_url: `https://homes.example/${i}`, fetched_at: new Date().toISOString(), status: "for_rent", listing_level: "unit", address: `${100 + i} Test Street`,
    city: "Austin", state: "TX", price_kind: "rent_monthly", ...row })))]);
const crowd = (n: number) => Array.from({ length: n }, (_, i) => ({ home_id: `rentable:c${i}`, address: `${100 + i} Alder Street`, zip_code: ZIPS[i % 12]!, latitude: 30.2 + (i % 97) / 500, longitude: -97.8 + (i % 89) / 500, bedrooms: 1 + (i % 4), price_usd: 1500 + (i % 900) }));
const quickest = async (doing: () => Promise<unknown>) => { let best = Infinity; for (let i = 0; i < 3; i++) { const began = performance.now(); await doing(); best = Math.min(best, performance.now() - began); } return best; };

beforeAll(async () => { data = await database(true); homes = new Homes(data); client = await connect(homes); });
afterAll(() => client.close());

// ---- Speed ----

built("S1 twelve ZIP codes are one question, not twelve", async () => {
  const load = new Homes(await database(true));
  await list(load, crowd(600));
  const ask = (zip_codes: string[]) => () => load.search({ state: "TX", zip_codes, looking_to: "rent" }, {}, 12);
  const one = await quickest(ask(ZIPS.slice(0, 1))), twelve = await quickest(ask(ZIPS));
  expect(twelve / one).toBeLessThan(4);
}, 90_000);

built("S8 people who look at the same areas share one merge, and a landing makes a new one", async () => {
  const load = new Homes(await database(true)), ask = () => load.search({ state: "TX", zip_codes: ZIPS, looking_to: "rent" }, PARK, 12);
  const tables = async (like: string) => Number((await load.query("SELECT count(*) AS n FROM duckdb_tables() WHERE database_name = 'merged' AND table_name LIKE ?", [like]))[0]!.n);
  const merges = () => tables("homes_%"), nearest = () => tables("squares_%");
  await list(load, crowd(120));
  const [one, other] = await Promise.all([ask(), ask()]);
  expect([other.total_matches, await merges()]).toEqual([one.total_matches, 1]);
  expect(one.total_matches).toBeGreaterThan(100);
  await ask();
  expect(await merges()).toBe(1);
  // opening the list, however many do it at once, reads the same table
  const ids = one.homes.map((h) => h.home_id), opened = await Promise.all([1, 2, 3, 4].map(() => load.byIds(ids, PARK)));
  for (const homes of opened) expect(homes.map((h) => [h.home_id, h.price_usd, h.criteria])).toEqual(one.homes.map((h) => [h.home_id, h.price_usd, h.criteria]));
  expect(await merges()).toBe(1);
  // and the nearest park of every home was worked out once for all of them
  expect(await nearest()).toBe(1);
  // a landing somewhere else is nothing to these areas
  await list(load, [{ home_id: "rentable:elsewhere", address: "1 Far Street", city: "Dallas", zip_code: "75201" }]);
  await ask();
  expect(await merges()).toBe(1);
  await list(load, [{ home_id: "rentable:late", address: "9 Late Street", zip_code: ZIPS[0]!, latitude: 30.27, longitude: -97.74 }]);
  expect((await ask()).total_matches).toBe(one.total_matches + 1);
  await expect.poll(merges).toBe(1); // the one it replaces is gone
  // the new merge added its one new square to the nearest places that were already worked out
  expect(await nearest()).toBe(1);
  const late = (await load.byIds(["rentable:late"], PARK))[0]!, ranked = (await load.search({ state: "TX", zip_codes: ZIPS, looking_to: "rent" }, PARK, 2000)).homes.find((h) => h.home_id === "rentable:late")!;
  expect(ranked.nearby).toEqual(late.nearby.filter((n) => n.kind === "park"));
  expect(ranked.nearby.length).toBeGreaterThan(0);
}, 90_000);

built("S8 a landing merges only the ZIP codes it brought something to, and what comes out is what a whole merge gives", async () => {
  const instance = await database(true), load = new Homes(instance), asked = vi.spyOn(instance, "rows");
  const same = async (where: { state: string; city?: string; zip_codes?: string[]; looking_to: "rent" | "any" }) => {
    asked.mockClear();
    await load.search(where, {}, 12);
    const [made] = asked.mock.calls.filter(([path]) => path === "/homes/merge").map(([, body]) => body as { table: string; areas: unknown; changed: string[] | null });
    if (!made) return "nothing";
    const rows = (from: string) => `(SELECT * REPLACE (list_sort(features) AS features, list_sort(has) AS has) FROM ${from})`;
    const kept = rows(made.table), whole = rows(`homes_merged('${JSON.stringify(made.areas)}'::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[])`);
    expect(await load.query(`(FROM ${kept} EXCEPT ALL FROM ${whole}) UNION ALL (FROM ${whole} EXCEPT ALL FROM ${kept})`)).toEqual([]);
    return made.changed && [...made.changed].sort();
  };
  const record = (id: string, street: string, zip: string) => load.query(`INSERT INTO records BY NAME SELECT ?::VARCHAR AS record_id, now() AS fetched_at, ?::VARCHAR AS street, 'Austin' AS city, 'TX' AS state, ?::VARCHAR AS zip_code, 'austin' AS city_key,
    concat(street_key(street), '|', zip_code) AS address_key, concat(building_key(street), '|', zip_code) AS building, 'condo' AS property_type, 900 AS sqft, 2 AS bedrooms, 1 AS bathrooms, 1970 AS year_built, 30.27 AS latitude, -97.74 AS longitude`, [id, street, zip]);
  await list(load, [...crowd(300), { home_id: "rentable:nowhere", address: "5 Unplaced Road" }]);
  for (const where of [{ state: "TX", city: "Austin", looking_to: "rent" as const }, { state: "TX", zip_codes: ZIPS, looking_to: "any" as const }]) {
    const n = where.looking_to;
    expect(await same(where)).toBeNull(); // the first is whole
    expect(await same(where)).toBe("nothing");
    // the same home from another site, in one ZIP code; with a street name spelled a little differently in another
    await list(load, [{ home_id: `xome:${n}`, source: "xome", address: "112 Alder St", zip_code: ZIPS[0]!, latitude: 30.224, longitude: -97.776, features: ["Fireplace"] }]);
    expect(await same(where)).toEqual([ZIPS[0]]);
    await record(`r-${n}`, n === "rent" ? "101 Alder Street" : "901 Birch Street", ZIPS[1]!);
    expect(await same(where)).toEqual([ZIPS[1]]);
    // a home that moves is taken out of where it was
    await load.query("UPDATE listings SET zip_code = ? WHERE home_id = ?", [ZIPS[3]!, n === "rent" ? "rentable:c14" : "rentable:c26"]);
    expect(await same(where)).toEqual([ZIPS[2], ZIPS[3]]);
    await load.query("DELETE FROM listings WHERE zip_code = ? AND home_id <> ?", [n === "rent" ? ZIPS[4]! : ZIPS[5]!, "x"]);
    expect(await same(where)).toEqual([n === "rent" ? ZIPS[4] : ZIPS[5]]);
  }
  // a home without a ZIP code gets one from the Census Bureau: it leaves the ones without
  await load.query("INSERT INTO geocodes SELECT asked, 30.27, -97.74, '78701', now(), 'census' FROM lost_addresses");
  expect(await same({ state: "TX", city: "Austin", looking_to: "rent" })).toEqual(expect.arrayContaining(["", "78701"]));
}, 90_000);

built("S8 a merge is made in steps over tables of its own, which are gone afterwards, also when it fails", async () => {
  const instance = await database(true), load = new Homes(instance), areas = [{ city: "Austin", state: "TX", zip_code: null }];
  await list(load, crowd(60));
  const merge = (table: string, was: string | null = null, changed: string[] | null = null) => instance.rows("/homes/merge", { table, areas, was, changed });
  const left = async () => (await load.query("SELECT table_name FROM duckdb_tables() WHERE database_name = 'merged' AND starts_with(table_name, 'homes_') ORDER BY 1")).map((t) => t.table_name);
  await merge("merged.homes_91");
  expect(await left()).toEqual(["homes_91"]);
  // every step before the last has run when this one finds its name taken
  await expect(merge("merged.homes_91")).rejects.toThrow(/already exists/);
  await expect(merge("merged.homes_92", "merged.homes_90", [ZIPS[0]!])).rejects.toThrow(/homes_90/);
  expect(await left()).toEqual(["homes_91"]);
  await merge("merged.homes_92", "merged.homes_91", [ZIPS[0]!]);
  expect(await left()).toEqual(["homes_91", "homes_92"]);
  expect(await load.query("SELECT count(home_id) AS homes FROM merged.homes_92")).toEqual(await load.query("SELECT count(home_id) AS homes FROM merged.homes_91"));
}, 60_000);

// Searches of places of six ZIP codes each, whose merges wait until they are let go. `running` holds what is being merged, by how many ZIP codes.
const held_up = async () => {
  const instance = await database(true), load = new Homes(instance), rows = instance.rows.bind(instance), running: number[] = [];
  const seen = { most: 0, merges: 0 }, gate = { open: () => {} }, opened = new Promise<void>((open) => { gate.open = open; });
  await list(load, crowd(120));
  vi.spyOn(instance, "rows").mockImplementation(async (path: string, body?: unknown) => {
    if (path !== "/homes/merge") return rows(path, body) as never;
    const zips = (body as { areas: unknown[] }).areas.length, asked = instance.answering;
    running.push(zips);
    seen.most = Math.max(seen.most, running.filter((n) => n > 4).length);
    try {
      if (zips > 4) await opened;
      if (instance.answering !== asked) throw new Error("the database ended while it answered");
      if (zips > 4 && ++seen.merges === 1) throw new Error("one that fails gives its place back");
      return await rows(path, body) as never;
    } finally { running.splice(running.indexOf(zips), 1); }
  });
  const search = (zip_codes: string[]) => load.search({ state: "TX", zip_codes, looking_to: "rent" }, {}, 12), big = Array.from({ length: 6 }, (_, i) => ZIPS.slice(i, i + 6));
  return { instance, load, search, big, running, seen, gate };
};

built("S8 big places searched at the same moment are put together two at a time, and a small one does not wait for them", async () => {
  const { search, big, running, seen, gate } = await held_up(), asked = Promise.allSettled(big.map(search));
  await expect.poll(() => running).toEqual([6, 6]);
  const small = search([ZIPS[0]!]);
  await expect(Promise.race([small.then(() => "there"), new Promise((late) => setTimeout(() => late("waits"), 5000))])).resolves.toBe("there");
  gate.open();
  expect((await asked).map((a) => a.status).toSorted()).toEqual([...Array(5).fill("fulfilled"), "rejected"]);
  expect(seen).toEqual({ most: 2, merges: 6 });
}, 60_000);

built("S8 when the database ends, the places in line end with it and take no name from the tables of the next one", async () => {
  const { instance, load, search, big, running, gate } = await held_up(), asked = Promise.allSettled(big.map(search));
  await expect.poll(() => running).toEqual([6, 6]);
  process.kill((instance.answering as { pid: number }).pid, "SIGKILL");
  await expect.poll(() => instance.answering).toBeFalsy();
  await load.query("SELECT 1 AS up"); // the next one is there
  gate.open();
  await asked;
  const left = await load.query("SELECT table_name FROM duckdb_tables() WHERE database_name = 'merged' AND starts_with(table_name, 'homes_')");
  expect(left).toEqual([]);
}, 60_000);

built("S8 a building with two kinds and two years on record as often gets the same one whatever landed first", async () => {
  const built_in = async (order: number[]) => {
    const load = new Homes(await database(true));
    await list(load, [{ home_id: "rentable:b", address: "500 Alder Street # 3", zip_code: ZIPS[0]! }]);
    for (const n of order) await load.query(`INSERT INTO records BY NAME SELECT concat('r', ?::INTEGER) AS record_id, now() AS fetched_at, '500 Alder Street' AS street, 'Austin' AS city, 'TX' AS state, ?::VARCHAR AS zip_code, 'austin' AS city_key,
      concat(street_key(concat(street, ' # ', ?::INTEGER)), '|', zip_code) AS address_key, concat(building_key(street), '|', zip_code) AS building, ?::VARCHAR AS property_type, ?::INTEGER AS year_built`, [n, ZIPS[0], n, ["condo", "townhouse"][n - 1], [1982, 2022][n - 1]]);
    return (await load.query("SELECT property_type, year_built FROM homes_merged([area('Austin', 'TX', NULL)])"))[0];
  };
  const one = await built_in([1, 2]), other = await built_in([2, 1]);
  expect(one).toEqual({ property_type: "condo", year_built: 1982 });
  expect(other).toEqual(one);
}, 60_000);

// On 2026-12-29 several searches at once ran the live server out of memory: each copied every home on record in its ZIP codes, up to 50,000, into its merge.
built("S8 homes that no site lists are read where they lie: a merge holds none of them, and a search, its map and an opened home still find them", async () => {
  const instance = await database(true), load = new Homes(instance), zip = ZIPS[0]!, where = { state: "TX", zip_codes: [zip], looking_to: "any" as const }, off = { ...where, looking_to: "off_market" as const };
  await load.query(`INSERT INTO records BY NAME SELECT concat('r', n) AS record_id, now() AS fetched_at, concat(100 + n, ' Alder St') AS street, 'Austin' AS city, 'TX' AS state, ?::VARCHAR AS zip_code, 'austin' AS city_key,
    concat(street_key(street), '|', zip_code) AS address_key, concat(building_key(street), '|', zip_code) AS building, 'condo' AS property_type, 900 AS sqft, n % 4 + 1 AS bedrooms, 1 AS bathrooms, 1970 + n AS year_built,
    ['Central air', 'Community pool'] AS features, 30.27 + n / 10000 AS latitude, -97.74 AS longitude FROM range(40) t(n)`, [zip]);
  // one of them is for sale: it is the listing's place and not one of its own
  await list(load, [{ home_id: "xome:7", source: "xome", status: "for_sale", price_kind: "list", price_usd: 300000, address: "107 Alder Street", zip_code: zip, bedrooms: 4, latitude: 30.2707, longitude: -97.74 }]);
  const wants = { must_have: { min_bedrooms: 3, features: ["pool"] as ["pool"] }, nearby: PARK.nearby }, ids = (homes: { home_id: string }[]) => homes.map((h) => h.home_id);
  expect((await load.search(where, {}, 12))).toMatchObject({ homes_in_area: 40, total_matches: 40, homes: [{ home_id: "xome:7" }, ...Array.from({ length: 11 }, () => ({ status: "not_listed", price_usd: null, source_url: null }))] });
  const found = await load.search(off, wants, 12), all = await load.search(off, wants, 100);
  expect([found.homes_in_area, found.total_matches, found.known_matches, all.homes.length]).toEqual([39, 19, 19, 19]);
  expect(ids(found.homes)).toEqual(ids(all.homes).slice(0, 12));
  expect(found.homes[0]!.nearby).toMatchObject([{ kind: "park" }]);
  // what is on screen stays: a home past the best after them, and one that no longer fits after every one that does. r1 has 2 bedrooms, xome:7 has no pool
  const late = ids(all.homes)[15]!, shown = { [late]: "", "record:r1": "" };
  expect(ids((await load.updates(off, wants, 3, 0, shown)).homes)).toEqual([...ids(all.homes).slice(0, 3), late, "record:r1"]);
  const both = { must_have: { min_bedrooms: 3 } }, any = ids((await load.search(where, both, 100)).homes);
  expect([any[0], any.length]).toEqual(["xome:7", 20]);
  expect(ids((await load.updates(where, both, 3, 0, { [any[15]!]: "", "record:r1": "" })).homes)).toEqual([...any.slice(0, 3), any[15], "record:r1"]);
  // nothing fits, and one wish less would bring homes of both kinds: 9 on record and the one for sale
  expect((await load.search(where, { must_have: { min_bedrooms: 4, max_year_built: 1900 } }, 12)).if_you_drop.map((d) => d.homes)).toEqual([10]);
  expect(ids((await load.search(off, { sort: "newest_built" }, 2)).homes)).toEqual(["record:r39", "record:r38"]);
  // nothing fits: how many would if one wish went
  expect((await load.search(off, { must_have: { min_bedrooms: 4, max_sqft: 500 } }, 12)).if_you_drop.map((d) => d.homes)).toEqual([9]);
  const map = await load.onMap(off, wants, ids(found.homes));
  expect([map.total, map.spots.reduce((n, s) => n + s.homes, 0)]).toEqual([19, 7]);
  expect((await load.byIds([ids(all.homes)[15]!, "xome:7"], wants)).map((h) => [h.status, h.nearby.some((n) => n.kind === "park")])).toEqual([["not_listed", true], ["for_sale", true]]);
  // ChatGPT's own SQL gets the same homes, of both kinds, with the same verdicts
  for (const [from, wish, fits] of [[off, wants, 19], [where, both, 20]] as const) {
    const search = await load.search(from, wish, 100), saved = (await load.saved(search.homes_table))!;
    const rows = await load.query(`SELECT home_id, status, fits_for_sure FROM read_parquet('data/asked/${saved.name}.parquet')`);
    expect([saved.homes, rows.length, rows.filter((row) => row.fits_for_sure).length]).toEqual([fits, search.total_matches, search.known_matches]);
    expect(new Set(rows.map((row) => row.home_id))).toEqual(new Set(ids(search.homes)));
    expect(new Set(rows.map((row) => row.status))).toEqual(new Set(search.homes.map((h) => h.status)));
  }
  const asked = vi.spyOn(instance, "rows"); // one that nobody holds any more is looked for once, and in no merge
  expect([await load.byIds(["record:gone"], wants), asked.mock.calls.map(([path]) => path)]).toEqual([[], ["/homes/areas_of"]]);
  asked.mockRestore();
  const merges = await load.query<{ table_name: string }>("SELECT table_name FROM duckdb_tables() WHERE database_name = 'merged' AND starts_with(table_name, 'homes_') ORDER BY 1");
  expect(merges.length).toBeGreaterThan(0);
  for (const { table_name } of merges) expect(await load.query(`SELECT home_id FROM merged.${table_name}`)).toEqual([{ home_id: "xome:7" }]);
}, 90_000);

built("S8 a home on record at the address a place is named by is that place, though the listing of land that named it is no home", async () => {
  const load = new Homes(await database(true)), zip = ZIPS[0]!, at = { source: "xome", status: "for_sale", price_kind: "list", price_usd: 300000, zip_code: zip, bedrooms: 2, latitude: 30.27, longitude: -97.74 };
  await load.query(`INSERT INTO records BY NAME SELECT 'same' AS record_id, now() AS fetched_at, '100 Aldermoor St' AS street, 'Austin' AS city, 'TX' AS state, ?::VARCHAR AS zip_code, 'austin' AS city_key,
    concat(street_key(street), '|', zip_code) AS address_key, 'condo' AS property_type, 2 AS bedrooms, []::VARCHAR[] AS features, 30.27 AS latitude, -97.74 AS longitude`, [zip]);
  await list(load, [{ ...at, home_id: "xome:land", address: "100 Aldermoor St", property_type: "land" }, { ...at, home_id: "xome:house", address: "100 Aldermoore St", property_type: "single-family" }]);
  expect(await load.search({ state: "TX", zip_codes: [zip], looking_to: "any" }, {}, 12)).toMatchObject({ homes_in_area: 1, homes: [{ home_id: "xome:house" }] });
}, 90_000);

// Found before it was merged: DuckDB replaces no macro that a trigger uses, so a database file started again failed, and was put aside for an empty one.
built("S8 what the home records' features name is written down as they land, and its SQL can be read again over a database that has it", async () => {
  const load = await database(true), named = () => load.query("SELECT DISTINCT unnest(has) AS name FROM record_features ORDER BY 1");
  const land = (id: string, feature: string) => load.query("INSERT INTO records BY NAME SELECT ?::VARCHAR AS record_id, ?::VARCHAR AS address_key, [?::VARCHAR] AS features", [id, id, feature]);
  await land("a", "Community pool");
  await land("b", "Community pool");
  expect([await named(), (await load.query("SELECT has FROM record_features")).length]).toEqual([[{ name: "pool" }], 1]);
  await load.rows("/test/run", { sql: readFileSync(new URL("../../db/7_criteria.sql", import.meta.url), "utf8") });
  await land("c", "Elevator");
  expect(await named()).toEqual([{ name: "elevator" }, { name: "pool" }]);
}, 90_000);

built("S1 twelve ZIP codes hold the homes that each of them holds", async () => {
  const load = new Homes(await database(true));
  await list(load, crowd(120));
  const count = async (zip_codes: string[]) => (await load.search({ state: "TX", zip_codes, looking_to: "rent" }, PARK, 12));
  const each = await Promise.all(ZIPS.map((zip) => count([zip]))), all = await count(ZIPS);
  expect([all.homes_in_area, all.total_matches]).toEqual([each.reduce((n, r) => n + r.homes_in_area, 0), each.reduce((n, r) => n + r.total_matches, 0)]);
}, 90_000);

built("S2 home records that are not on the market do not slow a search for ones that are", async () => {
  // Two of the same, one of them with the records, asked in turn: a machine that is slow for a while is slow for both.
  const [bare, full] = [new Homes(await database(true)), new Homes(await database(true))];
  for (const load of [bare, full]) await list(load, crowd(600));
  await full.query(`INSERT INTO records BY NAME SELECT concat('r', i) AS record_id, now() AS fetched_at, concat(9000 + i, ' Oak Avenue') AS street, 'Austin' AS city, 'TX' AS state, '78704' AS zip_code, 'austin' AS city_key,
    concat(9000 + i, ' oak ave - -|78704') AS address_key, 30.2 + (i % 997) / 5000 AS latitude, -97.8 + (i % 991) / 5000 AS longitude, 3 AS bedrooms FROM range(60000) t(i)`);
  const took = async (load: Homes) => { const from = performance.now(); await load.search({ city: "Austin", state: "TX", looking_to: "rent" }, PARK, 12); return performance.now() - from; };
  await took(bare); await took(full); // the first of each reads what later ones find ready
  let [without, having] = [Infinity, Infinity];
  for (let i = 0; i < 15; i++) { without = Math.min(without, await took(bare)); having = Math.min(having, await took(full)); }
  expect(having / without).toBeLessThan(1.6);
}, 90_000);

built("S3 a home record places an address at once, and the Census Bureau is still asked, as a record's point can be off", async () => {
  const instance = await database(), load = new Homes(instance), file = `${mkdtempSync(join(tmpdir(), "page-"))}/one.parquet`, url = "https://www.rentable.co/testville-tx/zip-codes/00001";
  const body = `<div>1 - 1 of 1 Results</div><div id="serp-item-property-id-7"><div class="property-name "> <a href="/testville-tx/one">One</a></div><div class="property-address">7 Test St Testville, TX</div><div class="rent-range-item"> $950 </div></div>`;
  await load.query(`COPY (SELECT '${url}' AS url, 'Testville' AS city, 'TX' AS state, 200 AS status, now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [body]);
  await load.query(`INSERT INTO records BY NAME SELECT 'r1' AS record_id, now() AS fetched_at, '7 Test Street' AS street, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 'testville' AS city_key, concat(street_key('7 Test Street'), '|00001') AS address_key, 30.0 AS latitude, -97.0 AS longitude`);
  const asked: Task[] = [], page: Page = { url, city: "Testville", state: "TX", kind: "rent", page: 1, filters: "{}", area: "testville|TX|rent", leaves_out: null };
  await readPage(instance, "rentable", "reading", page, file, async (tasks) => { asked.push(...tasks); });
  expect((await load.query("SELECT address FROM listings"))).toEqual([{ address: "7 Test St" }]);
  expect(await load.query("SELECT latitude, placed_by FROM geocodes")).toEqual([{ latitude: 30, placed_by: "records" }]);
  expect((await load.query("SELECT latitude FROM listings_among([area('Testville', 'TX', NULL)])"))).toEqual([{ latitude: 30 }]);
  expect(asked.filter((t) => t.source === "census")).toHaveLength(1);
  // the Census Bureau's answer then stands, and nobody asks again
  await load.query("INSERT INTO geocodes SELECT asked, 30.01, -97.01, '00001', now(), 'census' FROM geocodes");
  expect((await load.query("SELECT latitude FROM listings_among([area('Testville', 'TX', NULL)])"))).toEqual([{ latitude: 30.01 }]);
  expect(await load.query("FROM lost_addresses")).toEqual([]);
});

built("S4 planning a search asks the database as many questions for twelve ZIP codes as for one", async () => {
  const questions = async (zips: string[]) => {
    const asked = vi.spyOn(data, "rows");
    await planAll(data, zips.map((zip_code) => ({ city: "Austin", state: "TX", zip_code, looking_to: "rent" })), {});
    const n = asked.mock.calls.length;
    asked.mockRestore();
    return n;
  };
  expect(await questions(ZIPS)).toBe(await questions(ZIPS.slice(0, 1)));
});

built("later pages of two lists asked for in one question keep the city and kind of their own list", async () => {
  const load = await database(true);
  const { tasks } = await planAll(load, [{ city: "Austin", state: "TX", looking_to: "rent" }, { city: "Dallas", state: "TX", looking_to: "buy" }], {});
  const lists = ["austin", "dallas"].map((city) => tasks.find((t) => t.area!.includes(city) && t.source === (city === "austin" ? "rentable" : "xome"))!);
  for (const { task, source, area, label, detail } of lists) {
    await load.query("INSERT INTO fetch_tasks BY NAME SELECT ? AS task, ? AS source, ? AS area, ? AS label, ?::JSON AS detail, 1 AS place, 'done' AS state, now() + INTERVAL 1 HOUR AS due_again, now() AS asked_at", [task, source, area, label, JSON.stringify(detail)]);
    await load.query("INSERT INTO site_totals BY NAME SELECT ? AS reading, reading AS area, ? AS source, '{}'::JSON AS filters, 90 AS reported, 3 AS pages, now() AS read_at", [area, source]);
  }
  const more = await unread(load, lists.map((t) => t.area!), 3);
  expect(more.map((t) => { const { city, kind, page } = t.detail as { city: string; kind: string; page: number }; return [t.source, t.area, city, kind, page].join(); }).sort())
    .toEqual(lists.flatMap((t, i) => [2, 3].map((page) => [t.source, t.area, ["Austin", "Dallas"][i], ["rent", "sale"][i], page].join())).sort());
});

built("S5 ChatGPT gets twelve homes in under 2,500 tokens", async () => {
  const load = new Homes(await database(true)), on = await connect(load);
  await list(load, crowd(40));
  const { structuredContent } = await call("search_homes", { city: "Austin", state: "TX", looking_to: "rent", must_have: { min_bedrooms: 1, max_price_usd: 3000 }, limit: 12 }, on);
  expect((structuredContent as { homes: unknown[] }).homes).toHaveLength(12);
  expect(JSON.stringify(structuredContent).length / 4).toBeLessThan(2500);
  await on.close();
});

built("S6 a chat from before the server slept can still show, open and compare its homes", async () => {
  const where = { city: "Boise", state: "ID", looking_to: "rent" as const }, wants = { must_have: { min_bedrooms: 2 } };
  const before = (await (await MadeUpHomes.create()).search(where, wants, 3)).homes.map((h) => h.home_id);
  const calls = [["show_homes", { ...wants, home_ids: before, search: { ...where, marker: 57 } }], ["compare_homes", { ...wants, home_ids: before, search: where }]] as const;
  for (const [name, args] of calls) {
    const on = await connect(await MadeUpHomes.create());
    const { structuredContent, isError, said } = await call(name, args, on);
    expect(isError, said).toBeFalsy();
    expect((structuredContent as { homes: { home_id: string }[] }).homes.map((h) => h.home_id)).toEqual(before);
    await on.close();
  }
  const on = await connect(await MadeUpHomes.create()), forgotten = await call("get_home", { home_id: before[0]! }, on);
  expect([forgotten.isError, forgotten.said]).toEqual([true, expect.stringContaining("pass search")]);
  await on.close();
}, 90_000);

built("a stranger cannot have the listing sites read for every city there is, and a city already read still answers", async () => {
  const load = new Homes(await database(true)), names = await load.query<{ city: string }>("SELECT DISTINCT place AS city FROM static_zips WHERE state = 'TX' AND place IS NOT NULL ORDER BY homes.total DESC NULLS LAST LIMIT 300");
  const kinds = await Promise.all(names.map(async ({ city }) => ((await load.placeNamed(city, "TX"))?.kind === "city" ? [city] : []))), cities = kinds.flat().slice(0, NEW_CITIES + 1);
  const ask = (city: string) => load.search({ city, state: "TX", looking_to: "rent" }, {}, 1);
  for (const city of cities.slice(0, NEW_CITIES)) await ask(city);
  await expect(ask(cities[NEW_CITIES]!)).rejects.toThrow("again in a minute");
  await ask(cities[0]!);
}, 90_000);

// ---- Right answers ----

built("A1 every ZIP code with homes in it has a city, so none is asked of the sites as a whole state", async () => {
  expect(await homes.query("SELECT count(*)::INTEGER AS zip_codes, sum(homes.total)::INTEGER AS homes FROM static_zips WHERE homes.total > 0 AND coalesce(post_city, place) IS NULL")).toEqual([{ zip_codes: 0, homes: null }]);
});

for (const [city, state] of [["Capitol Hill", "WA"], ["Hyde Park", "IL"], ["Travis County", "TX"]] as const)
  built(`A2 a neighborhood or county is not said to have no homes: ${city}`, async () => {
    const { said } = await call("search_homes", { city, state, looking_to: "rent" });
    expect(said).not.toMatch(/No homes to rent found/);
    expect(said).toMatch(/neighborhood|county/i);
  });

built("A2 a neighborhood is searched by the ZIP codes it stands in, and one name in several cities is asked about", async () => {
  const load = new Homes(await database(true));
  await list(load, [{ address: "1 Pine Street", city: "Seattle", state: "WA", zip_code: "98102" }, { address: "2 Far Street", city: "Seattle", state: "WA", zip_code: "98199" }]);
  expect((await load.search({ city: "Capitol Hill", state: "WA", looking_to: "rent" }, {}, 12)).homes.map((h) => h.address)).toEqual(["1 Pine Street"]);
  await expect(load.search({ city: "Downtown", state: "TX", looking_to: "rent" }, {}, 12)).rejects.toThrow(/several cities.*Austin/);
});

for (const [city, state, zip] of [["Washington DC", "DC", "20001"], ["NYC", "NY", "10001"]] as const)
  built(`A2 a city is found by the name people use: ${city}`, async () => { expect((await homes.query("FROM zips_of(?, ?)", [city, state])).map((r) => r.zip_code)).toContain(zip); });

built("A3 a building whose three-bedrooms are over the budget does not fit, whatever its studios cost", async () => {
  const load = new Homes(await database());
  const building = { address: "3 Test Street", zip_code: "00001", listing_level: "building" };
  await list(load, [{ ...building, home_id: "rentable:3", bedrooms: 0, bedrooms_max: 3, price_usd: 1200, price_max_usd: 3500 }, { ...building, home_id: "rentable:3#3", bedrooms: 3, bedrooms_max: 3, price_usd: 3500, price_max_usd: 3500 }]);
  expect((await load.search({ city: "Austin", state: "TX", looking_to: "rent" }, { must_have: { min_bedrooms: 3, max_bedrooms: 3, max_price_usd: 2400 } }, 12)).total_matches).toBe(0);
});

built("A4 an apartment building is not offered to somebody who wants a house", async () => {
  const load = new Homes(await database());
  await list(load, [{ listing_level: "building", bedrooms: 1, bedrooms_max: 3 }]);
  expect((await load.search({ city: "Austin", state: "TX", looking_to: "rent" }, { must_have: { property_types: ["single-family"] } }, 12)).total_matches).toBe(0);
});

for (const [listed, asked] of [["4633 Douglas", "Douglas Street"], ["304 92nd St", "West 92nd Street"], ["500 Peachtree St", "Peachtree St NE"]] as const)
  built(`A5 a home whose site leaves out part of the street's name stays: ${listed}`, async () => { expect((await homes.query("SELECT on_street(street_key(?), street_key(?)) AS hit", [listed, asked]))[0]!.hit).not.toBe(false); });

const says = async (feature: string, line: string) => (await homes.query("SELECT list_contains(features_named(?), ?) AS hit", [line, feature]))[0]!.hit;
for (const [feature, line] of [["pets_allowed", "Pet policy: no pets allowed"], ["pets_allowed", "Sorry, no pets allowed"], ["in_unit_laundry", "In unit washer/dryer hookups"], ["garage", "Garage not included"]] as const)
  built(`A6 "${line}" is not ${feature}`, async () => { expect(await says(feature, line)).toBe(false); });
for (const [feature, line] of [["pets_allowed", "Dog Friendly"], ["pets_allowed", "Dogs Welcome"], ["in_unit_laundry", "Washer/Dryer In Unit"], ["in_unit_laundry", "W/D in unit"], ["furnished", "Fully furnished"]] as const)
  built(`A6 "${line}" is ${feature}`, async () => { expect(await says(feature, line)).toBe(true); });

built("A7 a city's typical rent is that city's, not another town's of the same name", async () => {
  expect(await homes.query("SELECT round(rent)::INTEGER AS rent FROM city_rents WHERE city_key = 'hamilton' AND state = 'OH'"))
    .toEqual(await homes.query("SELECT round(arg_max(living.rent, people))::INTEGER AS rent FROM static_us WHERE kind IN ('city', 'town') AND city_key = 'hamilton' AND state = 'OH' AND living.rent > 0"));
});

built("A8 homes near a spot are found across the city line, or the answer says they were not looked for", async () => {
  const load = new Homes(await database(true)), on = await connect(load);
  await list(load, [{ home_id: "rentable:in", latitude: 30.2672, longitude: -97.7431, zip_code: "78701" }, { home_id: "rentable:out", city: "Rollingwood", latitude: 30.2672, longitude: -97.7431, zip_code: "78746" }]);
  const { structuredContent, said } = await call("search_homes", { city: "Austin", state: "TX", looking_to: "rent", near: { label: "work", latitude: 30.2672, longitude: -97.7431, max_miles: 1 } }, on);
  const found = (structuredContent as { homes: Home[] }).homes.map((h) => h.home_id);
  expect(found.includes("rentable:out") || /outside Austin|other cities|city line/i.test(said)).toBe(true);
  await on.close();
});

built("A9 a mile around a spot is somewhere", async () => {
  expect((await homes.findAreas({ around: { latitude: 30.4866, longitude: -97.6648, within_miles: 1 } }, [], 6)).zip_codes_looked_at).toBeGreaterThan(0);
});

built("A10 a budget is not met by a rent that is known to leave out fees without saying so", () => {
  expect(words.price({ status: "for_rent", price_usd: 1995, price_max_usd: null, price_kind: "rent_monthly", price_includes_fees: false } as Home)).toMatch(/before fees|plus fees/i);
});

// ---- What it cannot do today ----

built("B1 a county can be asked for", async () => {
  const { structuredContent } = await call("find_areas", { state: "TX", county: "Travis", limit: 12 });
  const areas = (structuredContent as { areas: { county: string | null }[] }).areas;
  expect(areas.length).toBeGreaterThan(5);
  expect(new Set(areas.map((a) => a.county?.replace(/ County$/, "")))).toEqual(new Set(["Travis"]));
});

const accepts = (wants: unknown) => z.object(wantsShape).strict().safeParse(wants).success && z.object({ must_have: wantsShape.must_have.unwrap().strict().optional() }).safeParse({ must_have: (wants as Wants).must_have }).success;
for (const kind of ["coffee_shop", "restaurant", "gym", "beach"]) built(`B2 a home can be asked to be near a ${kind.replace("_", " ")}`, () => { expect(accepts({ nearby: [{ kind }] })).toBe(true); });
built("B3 one feature or another can be asked for", () => { expect(accepts({ must_have: { any_features: ["pool", "gym"] } })).toBe(true); });
for (const feature of ["laundry_in_building", "short_lease"]) built(`B4 ${feature} can be asked for`, () => { expect(accepts({ must_have: { features: [feature] } })).toBe(true); });
built("B5 near takes an address, and the server finds where it is", () => { expect(accepts({ near: { address: "233 S Wacker Dr, Chicago, IL", max_miles: 3 } })).toBe(true); });
built("B6 how many minutes by car, foot or bike can be asked for", () => { expect(accepts({ near: { label: "work", latitude: 41.88, longitude: -87.63, max_minutes: 25, by: "bike" } })).toBe(true); });
built("B7 lot size can be asked for", () => { expect(accepts({ must_have: { min_lot_sqft: 10_000 } })).toBe(true); });

// ---- In the chat ----

built("U1 a list of homes like one keeps what the person asked for", () => {
  const h = { status: "for_rent", city: "Austin", state: "TX", bedrooms: 2, bedrooms_max: 2, price_usd: 2395, price_max_usd: 2395, property_type: "apartment", latitude: null, longitude: null } as Home;
  const like = (similar as (h: Home, asked?: Wants) => ReturnType<typeof similar>)(h, { must_have: { max_price_usd: 2400, features: ["pets_allowed"] } });
  expect(like.wants.must_have).toMatchObject({ max_price_usd: 2400, features: ["pets_allowed"] });
});

built("U2 a home has one number in a chat: comparing gives no second one", async () => {
  const load = new Homes(await database()), on = await connect(load);
  await list(load, [{}, {}, {}]);
  const { structuredContent } = await call("compare_homes", { home_ids: ["rentable:2", "rentable:0"] }, on);
  expect((structuredContent as { homes: object[] }).homes.every((h) => !("number" in h))).toBe(true);
  await on.close();
});

todo("U3 the list can fill itself in through a tool that ChatGPT may call too", async () => {
  const { tools } = await client.listTools();
  expect((tools.find((t) => t.name === "search_homes")!.inputSchema as { properties: object }).properties).toHaveProperty("marker");
});

// ---- The listing in ChatGPT ----

const listing = JSON.parse(readFileSync("../plugins/homes/.codex-plugin/plugin.json", "utf8")).interface as { displayName: string; defaultPrompt: string[] };
built("L1 its name is not one word from the dictionary", () => { expect(listing.displayName).not.toMatch(/^homes?$/i); });
built("L2 every starter prompt works as the first message: it names a place", () => { for (const prompt of listing.defaultPrompt) expect(prompt).toMatch(/\b(in|near|around|like) (\d{5}|[A-Z])/); });
built("L3 ChatGPT is told what to do with a neighborhood's name", async () => { expect(client.getInstructions()).toMatch(/named neighborhood/i); });

// ---- What the items above must also do, beyond taking the question ----

built("B5 a place given as an address is looked up once, and an address nobody knows is said to be unknown", async () => {
  const load = new Homes(await database(true));
  await load.query("CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE SELECT 30.2672 AS latitude, -97.7431 AS longitude, p_address AS matched WHERE p_address LIKE '%Congress%'");
  await list(load, [{ home_id: "rentable:close", latitude: 30.2672, longitude: -97.7431, zip_code: "78701" }, { home_id: "rentable:far", latitude: 30.4, longitude: -97.7431, zip_code: "78758" }]);
  const near = (address: string) => load.search({ city: "Austin", state: "TX", looking_to: "rent" }, { near: { address, max_miles: 2 } }, 12);
  const found = await near("600 Congress Ave, Austin, TX");
  expect(found.homes.map((h) => [h.home_id, h.miles_away])).toEqual([["rentable:close", 0]]);
  expect(found.homes[0]!.criteria[0]!.ask).toBe("within 2 mi of 600 Congress Ave, Austin, TX");
  await expect(near("1 Nowhere Road, Austin, TX")).rejects.toThrow(/has no address/);
});

built("B5 every tool takes a place given as an address, and the view hears where it is", async () => {
  const load = new Homes(await database(true)), on = await connect(load);
  await load.query("CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE SELECT 30.2672 AS latitude, -97.7431 AS longitude, p_address AS matched WHERE p_address LIKE '%Congress%'");
  await list(load, [{ home_id: "rentable:close", latitude: 30.2672, longitude: -97.7431, zip_code: "78701" }, { home_id: "rentable:near", latitude: 30.27, longitude: -97.7431, zip_code: "78701" }]);
  const home_ids = ["rentable:close", "rentable:near"], where = { city: "Austin", state: "TX", looking_to: "rent" }, near = { address: "600 Congress Ave, Austin, TX", max_miles: 2 }, spot = { latitude: 30.2672, longitude: -97.7431 };
  const calls = (near: object) => [["search_homes", { ...where, near }], ["show_homes", { home_ids, near, search: { ...where, marker: 0 } }], ["compare_homes", { home_ids, near }]] as const;
  for (const [name, args] of calls(near)) {
    const answer = await call(name, args, on);
    expect(answer.isError, `${name}: ${answer.said}`).toBeFalsy();
    if (name !== "search_homes") expect(answer._meta, name).toMatchObject({ near: spot });
  }
  for (const [name, args] of calls({ ...near, address: "1 Nowhere Road, Austin, TX" })) {
    const answer = await call(name, args, on);
    expect(answer.isError, name).toBe(true);
    expect(answer.said, name).toMatch(/has no address/);
  }
  await on.close();
});

built("B6 minutes become a distance at an ordinary pace, and the answer says that it is an estimate", async () => {
  const load = new Homes(await database(true));
  // 25 minutes by bike is 3.2 miles in a straight line: one home is 2 miles north of the spot, the other 5
  await list(load, [{ home_id: "rentable:close", latitude: 30.2962, longitude: -97.7431, zip_code: "78705" }, { home_id: "rentable:far", latitude: 30.3397, longitude: -97.7431, zip_code: "78757" }]);
  const found = await load.search({ city: "Austin", state: "TX", looking_to: "rent" }, { near: { label: "work", latitude: 30.2672, longitude: -97.7431, max_minutes: 25, by: "bike" } }, 12);
  expect(found.homes.map((h) => h.home_id)).toEqual(["rentable:close"]);
  expect(found.homes[0]!.criteria[0]!.ask).toBe("about 25 min by bike from work (3.2 mi in a straight line)");
  expect(found.homes[0]!.criteria[0]!.detail).toBe("About 16 min by bike to work");
  const [far] = await load.byIds(["rentable:far"], { near: { label: "work", latitude: 30.2672, longitude: -97.7431, max_minutes: 25, by: "bike" } });
  expect(far!.criteria[0]).toMatchObject({ result: "missed", detail: "About 39 min by bike to work" });
});

built("B3 either feature is enough, and a home that names neither is not known", async () => {
  const load = new Homes(await database());
  await list(load, [{ home_id: "rentable:pool", features: ["Swimming pool"] }, { home_id: "rentable:gym", features: ["Fitness center"] }, { home_id: "rentable:neither", features: ["Dishwasher"] }]);
  const found = await load.search({ city: "Austin", state: "TX", looking_to: "rent" }, { must_have: { any_features: ["pool", "gym"] } }, 12);
  expect(Object.fromEntries(found.homes.map((h) => [h.home_id, h.criteria[0]!.result]))).toEqual({ "rentable:pool": "met", "rentable:gym": "met", "rentable:neither": "not_known" });
});

built("homes asked for by id come back in the order asked, each once", async () => {
  const load = new Homes(await database());
  await list(load, [{ home_id: "rentable:a", zip_code: "00001" }, { home_id: "rentable:b", zip_code: "00002" }, { home_id: "rentable:c", zip_code: "00001" }]);
  expect((await load.byIds(["rentable:c", "rentable:a", "rentable:gone", "rentable:b"])).map((h) => h.home_id)).toEqual(["rentable:c", "rentable:a", "rentable:b"]);
});

// ---- Where a home is ----

for (const [matched, asked, same] of [["400 WEST AVE, AUSTIN, TX, 78701", "400 West St, Austin, TX, 78701", false], ["400 W ST ELMO RD, AUSTIN, TX, 78745", "400 West St, Austin, TX, 78745", false],
  ["402 WEST ST, AUSTIN, TX, 78701", "400 West St, Austin, TX, 78701", false], ["3211 TOM GREEN ST, AUSTIN, TX, 78705", "3211 Tom Green Street, Austin, TX, 78705", true],
  ["600 CONGRESS AVE, AUSTIN, TX, 78701", "600 Congress, Austin, TX, 78701", true], ["1200 N LAMAR BLVD, AUSTIN, TX, 78703", "1200 North Lamar Boulevard, Austin, TX, 78703", true]] as const)
  built(`an address the Census Bureau matched to "${matched}" ${same ? "places" : "does not place"} "${asked}"`, async () => {
    expect((await homes.query("SELECT same_street(matched, asked) AS same FROM (SELECT street_key(split_part(?, ',', 1)) AS matched, street_key(split_part(?, ',', 1)) AS asked)", [matched, asked]))[0]!.same).toBe(same);
  });

built("a home record's point far from its ZIP code places no listing", async () => {
  const load = new Homes(await database(true));
  // 78705 is north of the river; the second record's point is two miles south of it
  await load.query(`INSERT INTO records BY NAME SELECT * FROM (VALUES ('r1', concat(street_key('3209 Tom Green St'), '|78705'), 'TX', 'austin', '78705', 30.2935, -97.7330), ('r2', concat(street_key('3211 Tom Green St'), '|78705'), 'TX', 'austin', '78705', 30.2600, -97.7400))
    t(record_id, address_key, state, city_key, zip_code, latitude, longitude)`);
  await list(load, [{ address: "3209 Tom Green St", zip_code: "78705" }, { address: "3211 Tom Green St", zip_code: "78705" }]);
  expect((await load.query("SELECT split_part(asked, '|', 1) AS street FROM placed_by_records ORDER BY 1")).map((r) => r.street)).toEqual(["3209 tom green st"]);
});
