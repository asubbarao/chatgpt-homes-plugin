// The map of every home that fits: nothing that fits is left off it, and nothing is on it twice.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeAll, expect, test } from "vitest";
import type { OnMap, SearchResult } from "../src/homes.js";
import { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { database, Homes } from "./database.js";

const TOWN = { city: "Testville", state: "TX", looking_to: "buy" as const };
let homes: Homes, client: Client;
beforeAll(async () => {
  homes = new Homes(await database());
  // Forty houses, of which 7 is on a second site; five condos in one tower; one home nobody can place. The price rises by 10,000.
  await homes.query(`INSERT INTO listings BY NAME SELECT 'a:' || i AS home_id, (100 + i) || CASE WHEN i >= 40 THEN ' Tower Rd Apt ' || i ELSE ' Oak St' END AS address, CASE WHEN i < 45 THEN CASE WHEN i >= 40 THEN 30.0 ELSE 30.0 + i * 0.002 END END AS latitude,
      CASE WHEN i < 45 THEN -97.0 END AS longitude, 1 + i % 4 AS bedrooms, 2.0 AS bathrooms, 1000 + i * 20 AS sqft, 200000 + i * 10000 AS price_usd, CASE WHEN i >= 40 THEN 'condo' ELSE 'single-family' END AS property_type, 'a' AS source,
      'https://a.example/' || i AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 'list' AS price_kind, now() AS fetched_at, '1' AS page FROM range(46) t(i)`);
  await homes.query(`INSERT INTO listings BY NAME SELECT 'b:7' AS home_id, '107 Oak Street' AS address, 30.014 AS latitude, -97.0 AS longitude, 4 AS bedrooms, 2.5 AS bathrooms, 1180 AS sqft, 265000 AS price_usd, 'b' AS source, 'https://b.example/7' AS source_url,
      'for_sale' AS status, 'unit' AS listing_level, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 'list' AS price_kind, now() AS fetched_at, '1' AS page`);
  const [near, far] = InMemoryTransport.createLinkedPair();
  await createServer(homes, undefined, await Places.open("..")).connect(far);
  client = new Client({ name: "test", version: "0" });
  await client.connect(near);
}, 120_000);
const ask = async (wants: Record<string, unknown> = {}, shown: string[] = []) => (await client.callTool({ name: "homes_on_map", arguments: { search: TOWN, shown, ...wants } }))._meta!.on_map as OnMap;
const found = async (wants: Record<string, unknown> = {}) => (await client.callTool({ name: "search_homes", arguments: { ...TOWN, ...wants } })).structuredContent as SearchResult;
const counted = (m: OnMap) => m.spots.reduce((n, s) => n + s.homes, 0);

test("every home that fits is on the map, on the list, or said to have no known place", async () => {
  for (const wants of [{}, { must_have: { min_bedrooms: 3 } }, { must_have: { max_price_usd: 300_000 } }, { near: { label: "the square", latitude: 30, longitude: -97, max_miles: 2 } }]) {
    const { total_matches, homes: listed } = await found(wants), shown = listed.map((h) => h.home_id), map = await ask(wants, shown);
    expect(map.total).toBe(total_matches);
    expect(counted(map) + map.unplaced + shown.length).toBe(total_matches);
  }
});

test("a home on two sites is one mark, gone from the rest once either listing is on the list; homes of one building are one spot", async () => {
  const all = await ask(), oak = (m: OnMap) => m.spots.find((s) => s.latitude === 30.014);
  expect(all).toMatchObject({ total: 46, unplaced: 1 });
  expect(oak(all)).toMatchObject({ homes: 1, price: 265_000 });
  expect(oak(await ask({}, ["a:7"]))).toBeUndefined();
  expect(all.spots[0]).toMatchObject({ homes: 6, price: 200_000, ids: ["a:0", "a:40", "a:41", "a:42", "a:43", "a:44"] }); // the tower, and the house at the same point
});

test("a home whose second site does not tell its size or rooms still reaches ChatGPT, without what is not known", async () => {
  await homes.query("INSERT INTO listings BY NAME SELECT * REPLACE ('c:8' AS home_id, 'c' AS source, 'https://c.example/8' AS source_url, NULL AS sqft, NULL AS bedrooms, NULL AS bathrooms) FROM listings WHERE home_id = 'a:8'");
  const both = (await found()).homes.concat((await found({ must_have: { max_price_usd: 280_000, min_price_usd: 280_000 } })).homes).find((h) => h.listed_on?.some((l) => l.source === "c"))!;
  expect(both.listed_on).toHaveLength(2);
  expect(both.listed_on.find((l) => l.source === "c")).not.toHaveProperty("sqft");
});

test("one more thing to ask for leaves as many homes as it says", async () => {
  const { narrower, total } = await ask();
  expect(narrower).toHaveLength(3);
  for (const { ask: said, homes: left, wants } of narrower) {
    expect(left, said).toBeLessThan(total);
    expect((await found(wants)).total_matches, said).toBe(left);
  }
  expect((await ask({ must_have: { min_bedrooms: 4, property_types: ["condo"], max_price_usd: 150_000 } })).narrower).toEqual([]);
});

test("past 1,500 homes they are told by squares, and none is lost", async () => {
  await homes.query(`INSERT INTO listings BY NAME SELECT 'm:' || i AS home_id, (1 + i) || ' Elm St' AS address, 31 + (i % 50) * 0.003 AS latitude, -98 + (i // 50) * 0.003 AS longitude, 3 AS bedrooms, 400000 AS price_usd, 'single-family' AS property_type, 'a' AS source,
      'https://a.example/m' || i AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Bigville' AS city, 'TX' AS state, '00002' AS zip_code, 'list' AS price_kind, now() AS fetched_at, '1' AS page FROM range(2000) t(i)`);
  const map = await homes.onMap({ city: "Bigville", state: "TX", looking_to: "buy" }, {}, []);
  expect([map.total, counted(map)]).toEqual([2000, 2000]);
  expect(map.spots.length).toBeLessThan(400);
});

test("each site's own rooms and size stay beside the home they were merged into", async () => {
  const [home] = await homes.byIds(["a:7"]);
  expect(home!.listed_on.map((l) => [l.source, l.price_usd, l.bedrooms, l.bathrooms, l.sqft])).toEqual([["a", 270_000, 4, 2, 1140], ["b", 265_000, 4, 2.5, 1180]]);
});

test("a place is found by a part of its name", async () => {
  const { _meta } = await client.callTool({ name: "map_places", arguments: { box: { south: 30.25, west: -97.8, north: 30.3, east: -97.7 }, kinds: [], called: "zilker" } }), places = _meta!.places as { name: string }[];
  expect(places.length).toBeGreaterThan(0);
  for (const { name } of places) expect(name.toLowerCase()).toContain("zilker");
});

test("a place is found by its words though the map puts another between them, and a charger is no place to live near", async () => {
  const called = async (words: string) => (await client.callTool({ name: "map_places", arguments: { box: { south: 30.25, west: -97.8, north: 30.3, east: -97.7 }, kinds: [], called: words } }))._meta!.places as { kind: string; name: string }[];
  expect((await called("Zilker  Park")).map((p) => p.name)).toContain("Zilker Metropolitan Park");
  expect((await called("zilker")).map((p) => p.kind)).not.toContain("ev_charger");
});
