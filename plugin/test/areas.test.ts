// Areas drawn on the map: what the view and ChatGPT are told about each, from the map that ships with the plugin.
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { areasOf, type Area } from "../src/areas.js";
import { Homes } from "../src/homes.js";
import { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import * as words from "../src/words.js";
import { database } from "./database.js";

let places: Places, client: Client;
beforeAll(async () => {
  places = await Places.open("..");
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
