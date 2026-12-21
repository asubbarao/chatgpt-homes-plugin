import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Homes, type SearchResult } from "../src/homes.js";
import { createServer } from "../src/server.js";

// Made-up homes in a made-up city. No listing-site data belongs in this repo.
const ROWS = `
  ('a:1','a','https://a.example/1','for_rent','1 Test St','Testville','TX','00001',30.000,-97.000,'apartment',2,1,900,NULL,1990,2000,'rent_monthly',NULL,['Garage']),
  ('a:2','a','https://a.example/2','for_rent','2 Test St','Testville','TX','00001',30.010,-97.000,'apartment',2,2,1000,NULL,2010,2600,'rent_monthly',NULL,NULL),
  ('a:3','a','https://a.example/3','for_rent','3 Test St','Testville','TX','00001',30.500,-97.000,'condo',1,1,600,NULL,2015,1500,'rent_monthly',NULL,NULL),
  ('a:4','a','https://a.example/4','for_rent','4 Test St','Testville','TX','00002',30.020,-97.000,'apartment',NULL,1,NULL,NULL,NULL,1800,'rent_monthly',NULL,NULL),
  ('b:1','b','https://b.example/1','for_rent','1 Test St.','Testville','TX','00001',30.000,-97.000,'apartment',2,1,NULL,NULL,NULL,2000,'rent_monthly','https://b.example/1.jpg',NULL),
  ('a:5','a','https://a.example/5','for_sale','5 Test St','Testville','TX','00001',30.000,-97.000,'single-family',4,3,2400,6000,1980,500000,'list',NULL,NULL)`;

let homes: Homes;
let client: Client;

beforeAll(async () => {
  homes = await Homes.open(":memory:");
  await homes.run(readFileSync("../db/schema.sql", "utf8"));
  await homes.run("ALTER TABLE homes ADD COLUMN IF NOT EXISTS photo_url VARCHAR");
  await homes.run(`INSERT INTO homes (home_id, source, source_url, status, address, city, state, zip_code, latitude, longitude,
    property_type, bedrooms, bathrooms, sqft, lot_sqft, year_built, price_usd, price_kind, photo_url, features, fetched_at)
    SELECT *, TIMESTAMPTZ '2026-12-21 12:00:00+00' FROM (VALUES ${ROWS})`);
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
  expect(ids(found)).toEqual(["b:1", "a:4"]);
  expect(found.homes[1]!.criteria.map((c) => c.result)).toEqual(["met", "not_known"]);
});

test("a home listed on two sites appears once", async () => {
  expect((await search({})).homes_in_area).toBe(4);
});

test("nice-to-haves change the order and remove nothing", async () => {
  const found = await search({ nice_to_have: { min_year_built: 2012 } });
  expect(found.total_matches).toBe(4);
  expect(ids(found)[0]).toBe("a:3");
});

test("a feature nobody mentions is not_known, never missed", async () => {
  const found = await homes.byIds(["a:1", "a:2"], { must_have: { features: ["garage"] } });
  expect(found.map((h) => h.criteria[0]!.result)).toEqual(["met", "not_known"]);
});

test("near measures distance and drops homes too far away", async () => {
  const found = await search({ near: { label: "Test Park", latitude: 30, longitude: -97, max_miles: 1 } });
  expect(found.homes.map((h) => [h.home_id, h.miles_away])).toEqual([["b:1", 0], ["a:2", 0.69]]);
});

test("a wish no data covers is reported, not dropped", async () => {
  const found = await search({ other_wishes: ["quiet street"] });
  expect(found.homes[0]!.criteria).toEqual([{ ask: "quiet street", result: "not_known", must_have: false }]);
});

test("no matches says which requirement to loosen", async () => {
  const found = await search({ must_have: { max_price_usd: 1000, min_bedrooms: 1 } });
  expect(found.total_matches).toBe(0);
  expect(found.if_you_drop).toEqual([{ ask: "up to $1,000", homes: 4 }]);
});

test("a city not on file is said plainly", async () => {
  const result = await call("search_homes", { city: "Nowhere", state: "TX", looking_to: "rent" });
  expect((result.content as { text: string }[])[0]!.text).toContain("No homes on file to rent in Nowhere, TX. Places on file: Testville, TX");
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
