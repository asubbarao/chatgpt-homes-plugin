// Areas drawn on the map: what the view and ChatGPT are told about each, from the map that ships with the plugin.
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { areasOf, type Area } from "../src/areas.js";
import type { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import * as words from "../src/words.js";
import { database, Homes, openPlaces } from "./database.js";

let places: Places, client: Client;
beforeAll(async () => {
  places = await openPlaces();
  client = new Client({ name: "test", version: "0" });
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  const server = createServer(new Homes(await database()), undefined, places);
  await Promise.all([server.connect(theirs), client.connect(mine)]);
});
afterAll(async () => { await client.close(); places.close(); });
const show = (args: Record<string, unknown>) => client.callTool({ name: "show_areas", arguments: args });

test("areas come back in the order asked, by ZIP code, by id and by city, and what is not on the map is left out", async () => {
  const found = await areasOf(places, ["78704", "Austin, TX", "00000", "0500000US48453", "78702", "78704", "x'); SELECT 1 --", "O'Fallon, MO"]);
  expect(found.map((a) => [a.kind, words.areaName(a)])).toEqual([["zip", "78704"], ["city", "Austin"], ["county", "Travis County"], ["zip", "78702"], ["city", "O'Fallon"]]);
  const [zip, city] = found as [Area, Area];
  expect(zip.parts.length).toBeGreaterThan(5); // its neighborhoods
  expect(zip.near.find((n) => n.kind === "coffee_shop")).toMatchObject({ name: expect.any(String), miles: expect.any(Number) });
  expect(city.parts).toEqual([{ latitude: city.latitude, longitude: city.longitude, miles: city.miles }]);
  expect(city.miles).toBeGreaterThan(8); // as much land as Austin has, 332 square miles, is a circle of 10 miles
  expect(city.miles).toBeLessThan(12);
});

test("ChatGPT gets a short line for each area, and never the numbers the view alone needs", async () => {
  const { structuredContent, _meta, content } = await show({ areas: ["78702", "78704"], looking_to: "rent", tags: ["walkable", "near_lake", "has_dragons"], nearby: [{ kind: "train_station" }, { kind: "school", detail: "high" }] });
  const { view, areas } = structuredContent as { view: string; areas: { id: string; name: string; figures: string[]; met: string[]; not_met: string[]; good: string[]; outside: string[] }[] };
  expect(view).toBe("areas");
  expect(areas.map((a) => [a.id, a.name])).toEqual([["78702", "78702, Austin, TX"], ["78704", "78704, Austin, TX"]]);
  expect(areas[0]!.figures.join()).toMatch(/^\$[\d,]+ a month, typical rent,\d+ min to work$/);
  expect(areas[0]!.met).toEqual(["Walkable", "Near a lake", expect.stringMatching(/to Plaza Saltillo Station$/)]); // a high school is only measured from a home
  expect(areas[1]!.not_met.join()).toContain("Not marked “near a lake”");
  expect(areas[0]!.good).not.toContain("Very walkable"); // said already
  expect(areas[0]!.outside.length).toBeGreaterThan(3);
  expect((_meta as { tags: string[]; areas: Area[] }).tags).toEqual(["walkable", "near_lake"]);
  expect((content as { text: string }[])[0]!.text).toContain("No such label: has_dragons.");
  expect(JSON.stringify(structuredContent).length).toBeLessThan(2500);
});

test("nothing on the map is said so, and what everyone shares is said once", async () => {
  expect((await show({ areas: ["Atlantis, TX"] })).isError).toBe(true);
  const found = await areasOf(places, ["78702", "78704", "78751"]), same = words.shared(found, words.nice);
  expect(same).toContain("mild_winters");
  expect(words.shared(found.slice(0, 1), words.nice)).toEqual([]);
});

test("the map in the view is given the places inside its edges, nearest its middle first, and none when it shows a whole state", async () => {
  const box = { south: 30.24, west: -97.78, north: 30.3, east: -97.7 };
  const inside = async (args: object) => {
    const answer = await client.callTool({ name: "map_places", arguments: { box, ...args } });
    expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();
    return (answer._meta as { places: { kind: string; name: string | null; latitude: number; longitude: number }[] }).places;
  };
  const found = await inside({ kinds: ["school", "park"] });
  expect(new Set(found.map((p) => p.kind))).toEqual(new Set(["school", "park"]));
  for (const kind of ["school", "park"]) expect(found.filter((p) => p.kind === kind).length).toBeLessThanOrEqual(30);
  for (const p of found) expect(p.latitude > box.south && p.latitude < box.north && p.longitude > box.west && p.longitude < box.east, JSON.stringify(p)).toBe(true);
  // asked for a high school, only high schools; by name, only that one; one that is not there, none
  const high = await inside({ kinds: ["school"], nearby: [{ kind: "school", detail: "high", min_students: 1000 }] });
  expect(high.length).toBeGreaterThan(0);
  expect(high.length).toBeLessThan(found.filter((p) => p.kind === "school").length);
  expect((await inside({ kinds: ["school"], nearby: [{ kind: "school", name: high[0]!.name!.toLowerCase() }] })).map((p) => p.name)).toContain(high[0]!.name);
  expect(await inside({ kinds: ["school"], nearby: [{ kind: "school", name: "no such school" }] })).toEqual([]);
  expect(await inside({ box: { south: 26, west: -106, north: 36, east: -94 }, kinds: ["school"] })).toEqual([]);
});

// Mended 2026-12-31 in db/6_areas.sql: a ZIP code of the city itself comes before one of a town beside it, unless a spot was given.
// Due 2027-01-07. A bet of the slow loop (loop/ledger.jsonl, 2026-12-31-seeker-2): somebody who asks for good schools in Austin was led to
// Pflugerville, Cedar Park, Round Rock and Buda first. Only the first few ZIP codes are searched for homes. The towns beside it still follow, and
// around a spot the nearest stay first, whatever city was named with it.
test("the ZIP codes of the city asked for come before those of the towns beside it", async () => {
  type Found = { zip_code: string; own: boolean; homes: number; miles: number | null };
  const data = await database(true);
  const found = (city: string, state: string, facts: string, asks: string, spot = "NULL, NULL, NULL") => data.query<Found>(`
    SELECT a.zip_code, coalesce(city_key(?) IN (city_key(z.post_city), city_key(z.place)), false) AS own, a.homes, a.miles_from_spot AS miles
    FROM (SELECT *, row_number() OVER () AS nth FROM areas_for(?, ?, ${spot}, ${asks}::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, max_miles DOUBLE, min_count INTEGER, min_students INTEGER, max_students INTEGER)[],
      ${facts}::STRUCT(fact VARCHAR, min DOUBLE, max DOUBLE)[], NULL, NULL)) AS a JOIN static_zips AS z USING (zip_code, state) ORDER BY a.nth`, [city, state, city]);
  const schools = "[{'fact': 'school_rank', 'min': 50, 'max': NULL}]", park = "[{'kind': 'park', 'detail': NULL, 'name': NULL, 'max_miles': 1, 'min_count': 1, 'min_students': NULL, 'max_students': NULL}]";
  const late: Record<string, number> = {};
  for (const [city, state] of [["Austin", "TX"], ["Phoenix", "AZ"], ["Columbus", "OH"], ["Denver", "CO"], ["Seattle", "WA"]] as const) for (const [what, facts, asks] of [["schools", schools, "[]"], ["a park", "[]", park]] as const) {
    const all = await found(city, state, facts, asks), own = all.filter((a) => a.own);
    expect(own.length, `${city}, ${what}`).toBeGreaterThan(0);
    expect(all.length, `${city}, ${what}: the towns beside it follow`).toBeGreaterThan(own.length);
    if (what === "schools") {
      const [fit] = await data.query<{ zips: number }>(`SELECT count(DISTINCT zip_code)::INTEGER AS zips FROM static_zips
        WHERE state = ? AND school_rank >= 50 AND homes.total IS DISTINCT FROM 0 AND zip_code IN (SELECT zip_code FROM zips_of(?, ?))`, [state, city, state]);
      expect(all.length, `${city}: every ZIP code that fits is still there`).toBe(fit!.zips);
      expect(own.map((a) => a.homes), `${city}: the largest first among its own`).toEqual(own.map((a) => a.homes).sort((a, b) => b - a));
    }
    late[`${city}, ${what}`] = all.slice(0, own.length).filter((a) => !a.own).length;
  }
  const around = (await found("Austin", "TX", "[]", "[]", "30.4394, -97.62, 8")).map((a) => a.miles!);
  expect(around).toEqual(around.toSorted((a, b) => a - b));
  expect(late).toEqual(Object.fromEntries(Object.keys(late).map((what) => [what, 0])));
}, 120_000);

// Found by the reader of the change above: which ZIP codes are a city's own was told by spelling, and a city is also found by a nickname or
// lies in a place of another name (Lexington in Lexington-Fayette, Nashville in Nashville-Davidson, where Antioch is a part of the city).
test("a city found by another name than its place still has its own ZIP codes first", async () => {
  const data = await database(true);
  const first = (city: string, state: string) => data.query<{ zip_code: string; place: string | null; post_city: string | null }>(`
    SELECT a.zip_code, z.place, z.post_city FROM (SELECT *, row_number() OVER () AS nth FROM areas_for(?, ?, NULL, NULL, NULL,
      []::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, max_miles DOUBLE, min_count INTEGER, min_students INTEGER, max_students INTEGER)[],
      []::STRUCT(fact VARCHAR, min DOUBLE, max DOUBLE)[], NULL, NULL)) AS a JOIN static_zips AS z USING (zip_code, state) ORDER BY a.nth LIMIT 6`, [state, city]);
  expect((await first("Lexington", "KY")).map((a) => a.place)).toEqual(Array(6).fill("Lexington-Fayette"));
  expect((await first("Augusta", "GA")).map((a) => a.place?.startsWith("Augusta-Richmond County"))).toEqual(Array(6).fill(true)); // not Martinez or Grovetown
  expect((await first("Jax", "FL")).map((a) => a.place)).toEqual(Array(6).fill("Jacksonville"));
  expect((await first("Nashville", "TN"))[0]).toMatchObject({ zip_code: "37013", post_city: "Antioch" }); // the largest of the city, as before
});
