import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Homes, type SearchResult } from "../src/homes.js";
import { refusedUntil, zip } from "../src/fetch.js";
import { withConnection } from "../src/runner.js";
import { createServer } from "../src/server.js";
import { database } from "./database.js";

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
  const instance = await database();
  homes = new Homes(instance);
  await homes.query(`INSERT INTO listings BY NAME SELECT *, 'p' AS page, split_part(home_id, ':', 1) AS source, 'https://' || home_id AS source_url, 'for_rent' AS status,
    CASE WHEN bedrooms_max > bedrooms THEN 'building' ELSE 'unit' END AS listing_level,
    'Testville' AS city, 'TX' AS state, 'rent_monthly' AS price_kind, now() AS fetched_at
    FROM (VALUES ${ROWS}) t(${COLUMNS})`);
  // One school, 0.4 miles south of a:1, in the next tile down.
  await homes.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(29.9942) AS y, 'school' AS kind, 'Test School' AS name,
    NULL::VARCHAR AS detail, 29.9942 AS latitude, -97 AS longitude, false AS outline, '00001' AS zip_code, 'test' AS source`);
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

test("near a school works though no listing says so; a home with no location is not_known", async () => {
  const found = await homes.byIds(["a:1", "a:2", "a:3", "a:4"], { nearby: [{ kind: "school", max_miles: 0.5 }] });
  expect(found.map((h) => h.criteria[0]!.result)).toEqual(["met", "missed", "missed", "not_known"]);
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
  type Ui = { resourceUri?: string; visibility?: string[] } | undefined;
  const ui = (t: (typeof tools)[number]) => t._meta?.ui as Ui, forModel = tools.filter((t) => ui(t)?.visibility?.includes("model") ?? true);
  expect(forModel.map((t) => t.name).sort()).toEqual(["compare_homes", "get_home", "search_homes", "show_homes"]);
  expect(forModel.filter((t) => ui(t)?.resourceUri).map((t) => t.name).sort()).toEqual(["compare_homes", "show_homes"]);
  expect(ui(tools.find((t) => t.name === "homes_updates")!)?.visibility).toEqual(["app"]);
  const { contents } = await client.readResource({ uri: "ui://homes/v1.html" });
  expect(contents[0]!.mimeType).toBe("text/html;profile=mcp-app");
});

// Home records arrive as one file per ZIP code. These stand in for the real ones.
test("records land whole, whatever fields a file has, and merge with the listings", async () => {
  const folder = mkdtempSync(`${tmpdir()}/records-`), instance = await database(), load = new Homes(instance);
  // The first file has a field nobody has seen before and lacks the sale fields; the second is the usual shape.
  await load.query(`COPY (SELECT 'r1' AS id, '1 Test Street' AS street, NULL::VARCHAR AS unit, 'Testville' AS city, 'TX' AS state, '00001' AS zip, 30.0 AS lat, -97.0 AS lng,
    'single_family' AS property_type, 3 AS beds, 2.5 AS baths, 1800 AS sqft, 1975 AS year_built, true AS garage, 'gas' AS brand_new_field) TO '${folder}/zip=00001.parquet'`);
  await load.query(`COPY (SELECT * FROM (VALUES ('r2', '9 Far Rd', 'Testville', 'TX', '00003', 4, 3.0, 2400, 2019, true, 410000, DATE '2021-05-01'),
      ('r3', '5 Other Rd', 'Elsewhere', 'TX', '00003', 2, 1.0, 900, 1950, NULL, NULL, NULL))
    t(id, street, city, state, zip, beds, baths, sqft, year_built, pool, last_sold_price, last_sold_date)) TO '${folder}/zip=00003.parquet'`);
  // At the same time, and one of them twice: read again, a ZIP code is replaced, not doubled.
  const read = (code: string) => withConnection(instance, (db) => zip(db, code, folder, `${folder}/saved`));
  await Promise.all([read("00001"), read("00003")]);
  await read("00003");
  expect(await load.query("SELECT record_id, year_built, features, last_sold_usd FROM records ORDER BY 1")).toEqual([
    { record_id: "r1", year_built: 1975, features: ["Garage"], last_sold_usd: null },
    { record_id: "r2", year_built: 2019, features: ["Pool"], last_sold_usd: 410000 },
    { record_id: "r3", year_built: 1950, features: [], last_sold_usd: null },
  ]);
  expect(await load.query(`SELECT brand_new_field AS kept FROM '${folder}/saved/zip=00001.parquet'`)).toEqual([{ kept: "gas" }]);

  // One listing site shows r1's address for sale with no year or size; the record fills them in.
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 's:1' AS home_id, 's' AS source, 'https://s/1' AS source_url, now() AS fetched_at, 'for_sale' AS status,
      'unit' AS listing_level, '1 Test St.' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 350000 AS price_usd, 'list' AS price_kind`);
  const everything = await load.search({ city: "Testville", state: "TX", looking_to: "any" }, { must_have: { min_bedrooms: 3 } }, 10);
  expect(everything.homes.map((h) => [h.home_id, h.status, h.price_usd, h.year_built, h.bedrooms, h.last_sold_usd])).toEqual([
    ["s:1", "for_sale", 350000, 1975, 3, null],
    ["record:r2", "not_listed", null, 2019, 4, 410000],
  ]);
  const forSale = await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, {}, 10);
  expect(forSale.homes.map((h) => h.home_id)).toEqual(["s:1"]);
  expect((await load.byIds(["record:r2", "s:1"])).map((h) => h.home_id)).toEqual(["record:r2", "s:1"]);
});

test("a listing without a ZIP code or location gets both from its address, and then meets its twin", async () => {
  const instance = await database(), load = new Homes(instance);
  const listing = (id: string, zipCode: string) => `SELECT 'p' AS page, '${id}' AS home_id, split_part('${id}', ':', 1) AS source, 'https://${id}' AS source_url, now() AS fetched_at, 'for_rent' AS status,
    'unit' AS listing_level, '7 Lost Ln' AS address, 'Testville' AS city, 'TX' AS state, ${zipCode} AS zip_code, 900 AS price_usd, 'rent_monthly' AS price_kind`;
  await load.query(`INSERT INTO listings BY NAME ${listing("a:7", "NULL::VARCHAR")} UNION ALL BY NAME ${listing("b:7", "'00001'")}`);
  const area = { city: "Testville", state: "TX", looking_to: "rent" } as const;
  expect((await load.search(area, {}, 10)).homes_in_area).toBe(2);
  await load.query("INSERT INTO geocodes VALUES (geocode_key('7 Lost Ln', 'Testville', 'TX', NULL), 30, -97, '00001', now())");
  const found = await load.search(area, {}, 10);
  expect(found.homes_in_area).toBe(1);
  expect(found.homes[0]).toMatchObject({ zip_code: "00001", latitude: 30 });
});

test("a city's ZIP codes come from the list that ships with the plugin", async () => {
  const zips = async (city: string, state: string) => (await homes.query("FROM zips_of(?, ?)", [city, state])).map((row) => row.zip_code);
  expect(await zips("Marfa", "tx")).toEqual(["79843"]);
  expect(await zips("St. Louis", "MO")).toEqual(await zips("Saint Louis", "MO"));
  expect(await zips("Brooklyn", "NY")).toContain("11201");
  expect(await zips("Nowhere", "TX")).toEqual([]);
});

test("a price of $1 is no price", async () => {
  const load = new Homes(await database());
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 's:1' AS home_id, 's' AS source, 'https://s/1' AS source_url, now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, 'condo' AS property_type,
    '1 Test St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 1 AS price_usd, 1 AS price_max_usd, 'list' AS price_kind`);
  const { homes: [found] } = await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, { must_have: { max_price_usd: 300000 } }, 10);
  expect(found).toMatchObject({ price_usd: null, criteria: [{ result: "not_known" }] });
});

test("a refusal holds as long as the site says, else a day", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  expect(refusedUntil("120", now).toISOString()).toBe("2026-12-21T12:02:00.000Z");
  expect(refusedUntil("Mon, 21 Dec 2026 13:00:00 GMT", now).toISOString()).toBe("2026-12-21T13:00:00.000Z");
  expect(refusedUntil(null, now).toISOString()).toBe("2026-12-22T12:00:00.000Z");
});

test("what is not the price of a home is told apart, and a city is found however it is spelled", async () => {
  const [row] = await homes.query(`SELECT is_room('Seeking Roommates For Shared Home') AND is_room('Private Bedroom & Shared Bath') AS rooms, is_room('Townhome with 4 Bedrooms') OR is_room(NULL) AS home,
    is_share('24th share fractional ownership') AND is_share('617 Front Street Penthouse Week 37') AS shares, is_share('8 weeks free') AS offer,
    list_transform(['St. Louis', 'New York City', 'New York (Manhattan)', 'Montclair Twp.'], lambda c: city_key(c)) AS cities`);
  expect(row).toEqual({ rooms: true, home: false, shares: true, offer: false, cities: ["st louis", "new york", "new york", "montclair"] });
});

test("an empty lot for sale is not a home, a house with no details is one once its record is here", async () => {
  const load = new Homes(await database()), lot = (id: string, address: string, type: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 's' AS source, 'https://s' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, '${address}' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, ${type} AS property_type, 9000 AS price_usd, 'list' AS price_kind`);
  await lot("s:1", "1 Lot Rd", "NULL"); await lot("s:2", "2 Bare Rd", "NULL"); await lot("s:3", "3 Typed Rd", "'condo'");
  await load.query(`INSERT INTO records BY NAME SELECT 'r' AS record_id, now() AS fetched_at, '2 Bare Rd' AS street, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 'single-family' AS property_type,
    concat(street_key('2 Bare Rd'), '|00001') AS address_key, 'testville' AS city_key`);
  const found = await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, {}, 10);
  expect(found.homes.map((h) => h.home_id).sort()).toEqual(["s:2", "s:3"]);
});

test("what is near a home is measured against the map that ships with the plugin, across a state line too", async () => {
  const load = new Homes(await database(true)), home = (id: string, city: string, state: string, latitude: number, longitude: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page,
    '${id}' AS home_id, 's' AS source, 'https://s' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '${id} Test St' AS address, '${city}' AS city, '${state}' AS state,
    '00001' AS zip_code, ${latitude} AS latitude, ${longitude} AS longitude, 900 AS price_usd, 'rent_monthly' AS price_kind`);
  await home("s:1", "New York", "NY", 40.7527, -73.9772); // by Grand Central
  await home("s:2", "Texarkana", "TX", 33.4251, -94.0440); // a few yards from Arkansas
  const [[central], [border]] = await Promise.all([load.byIds(["s:1"], { nearby: [{ kind: "train_station", max_miles: 0.3 }, { kind: "park", max_miles: 0.5 }] }),
    load.byIds(["s:2"], { nearby: [{ kind: "school", max_miles: 2 }] })]);
  expect(central!.criteria.map((c) => c.result)).toEqual(["met", "met"]);
  expect(border!.criteria[0]!.result).toBe("met");
  const [{ states }] = await load.query(`SELECT list_sort(list_distinct(list(state))) AS states FROM static_points
    WHERE kind = 'school' AND (x, y) IN (SELECT (tile_x(-94.0440) + dx, tile_y(33.4251) + dy) FROM around) AND static_miles(33.4251, -94.0440, latitude, longitude) <= 2`) as [{ states: string[] }];
  expect(states).toEqual(["AR", "TX"]);
});
