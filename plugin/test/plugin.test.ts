import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { forget, past, placeIn, remember } from "../web/searches.js";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { needsOf, type Home, type SearchResult, type Wants, wantsShape, without } from "../src/homes.js";
import { boxOf } from "../src/places.js";
import { refusedUntil, zip } from "../src/fetch.js";
import { walks } from "../src/walk.js";
import * as words from "../src/words.js";
import { createServer } from "../src/server.js";
import { covered, kept } from "../web/host.js";
import { similar } from "../web/like.js";
import { database, Homes, openPlaces, webbed } from "./database.js";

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
  await homes.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(29.9942) AS y, 'school' AS kind, NULL::INTEGER AS students, 'Test School' AS name,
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

// The facts the map holds about a ZIP code, none of them known, for a made-up ZIP code.
const ZIP_FACTS = `, NULL::DOUBLE AS school_rank, NULL::VARCHAR AS school_district, NULL::INTEGER AS people, {'home_value': NULL::DOUBLE, 'rent': NULL::DOUBLE, 'property_tax': NULL::DOUBLE, 'commute_minutes': NULL::DOUBLE, 'year_built': NULL::DOUBLE} AS living, {'violent': NULL::DOUBLE, 'property': NULL::DOUBLE} AS crime, {'in_flood_zone': NULL::DOUBLE, 'flood': NULL::DOUBLE, 'wildfire': NULL::DOUBLE, 'hurricane': NULL::DOUBLE, 'tornado': NULL::DOUBLE, 'earthquake': NULL::DOUBLE} AS risk, {'winter_low': NULL::DOUBLE, 'summer_high': NULL::DOUBLE, 'snow_inches': NULL::DOUBLE, 'rain_inches': NULL::DOUBLE} AS climate, {'walkability': NULL::DOUBLE} AS getting_around`;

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

// ChatGPT once wrote "I found 7 houses" beside a card that had counted on to 98.
test("while homes are still arriving, ChatGPT is told to give no number of homes found, and never that those shown are all", async () => {
  const early = Object.assign(Object.create(homes) as Homes, { search: async (...asked: Parameters<Homes["search"]>) => ({ ...await homes.search(...asked), still_loading: ["Rentable (1 page)"] }) });
  const [near, far] = InMemoryTransport.createLinkedPair(), asking = new Client({ name: "test", version: "0" });
  await createServer(early).connect(far);
  await asking.connect(near);
  const said = async (from: Client, name: string, args: Record<string, unknown>) => ((await from.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
  const where = { city: "testville", state: "tx", looking_to: "rent" }, warning = "give no number of homes found";
  const soFar = await said(asking, "search_homes", where), whole = await said(client, "search_homes", where);
  await asking.close();
  expect(soFar).toMatch(/^5 homes fit so far, of the 5 places read/);
  expect(soFar).toContain(warning);
  expect(whole).toMatch(/^5 homes fit, of the 5 places read/);
  expect(whole).not.toContain(warning);
  expect(await said(client, "show_homes", { home_ids: ["a:1", "a:3"], search: { ...where, marker: 0 } })).toMatch(/^Showing 2 homes, .*never say that this many were found/);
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

test("a kind of place that is only nice to have near leaves no home out and puts those that have it first", async () => {
  const near = (wish: object) => search({ nearby: [{ kind: "school", max_miles: 0.5, ...wish }] }).then((found) => found.homes);
  const [needed, liked] = [await near({}), await near({ nice_to_have: true })], result = (h: (typeof liked)[number]) => [h.home_id, h.criteria[0]!.result];
  expect(needed.map(result)).toEqual([["a:1", "met"], ["a:4", "not_known"]]);
  expect(liked.length).toBeGreaterThan(needed.length);
  expect([liked[0]!.home_id, liked[0]!.criteria[0]!.must_have, liked.some((h) => h.criteria[0]!.result === "missed")]).toEqual(["a:1", false, true]);
});

test("features match the wording sites use, and one nobody mentions is not_known", async () => {
  const found = await homes.byIds(["a:1", "a:2"], { must_have: { features: ["garage", "pets_allowed"] } });
  expect(found.map((h) => h.criteria.map((c) => c.result))).toEqual([["met", "met"], ["not_known", "not_known"]]);
});

test("near measures distance, drops homes too far away and keeps those with no location", async () => {
  const found = await search({ near: { label: "Test Park", latitude: 30, longitude: -97, max_miles: 1 } });
  expect(found.homes.map((h) => [h.home_id, h.miles_away])).toEqual([["a:1", 0], ["a:2", 0.69], ["a:4", undefined]]); // left out: not known; of two listings of one home, the one more is known about
});

test("two places to be near are each held to their own limit, and either can be given up", async () => {
  const work = { label: "Work", latitude: 30, longitude: -97, max_miles: 1 }, clinic = { label: "the clinic", latitude: 30.02, longitude: -97, max_miles: 1 };
  const found = await search({ near: work, also_near: [clinic] });
  expect(ids(found)).toEqual(["a:2", "a:4"]); // a:2 is 0.7 miles from both; a:1 is by work alone, b:5 by the clinic alone; nobody knows where a:4 is
  expect(found.homes[0]!.criteria.map((c) => [c.ask, c.result, c.detail])).toEqual([["within 1 mi of Work", "met", undefined], ["within 1 mi of the clinic", "met", "0.7 mi to the clinic"]]);
  expect(found.homes[1]!.criteria.map((c) => c.result)).toEqual(["not_known", "not_known"]);
  const asked = { near: work, also_near: [clinic] };
  expect(without(asked, "within 1 mi of Work")).toMatchObject({ near: clinic, also_near: [] });
  expect(without(asked, "within 1 mi of the clinic")).toMatchObject({ near: work, also_near: [] });
  const byBike = await search({ near: work, also_near: [{ ...clinic, max_miles: undefined, max_minutes: 10, by: "bike" }] });
  expect(byBike.homes[0]!.criteria[1]!.detail).toBe("About 5 min by bike to the clinic");
  expect((await homes.settle({ also_near: [clinic] }))).toEqual({ near: clinic, also_near: [] }); // one place alone is the one searched around
  // opened by id, the same words
  const [home] = await homes.byIds(["a:2"], { near: work, also_near: [clinic] });
  expect(home!.criteria[1]!.detail).toBe("0.7 mi to the clinic");
});

test("a home whose listing does not say is counted as one that may fit, not as one that fits", async () => {
  const all = await search({}), garage = await search({ must_have: { features: ["garage"] } });
  expect(all.known_matches).toBe(all.total_matches);
  expect(garage.total_matches).toBe(5); // nobody says there is none
  expect(garage.known_matches).toBeGreaterThan(0);
  expect(garage.known_matches).toBeLessThan(5);
  const said = await call("search_homes", { city: "Testville", state: "TX", looking_to: "rent", must_have: { features: ["garage"] } });
  expect((said.content as { text: string }[])[0]!.text).toMatch(/\d homes? fits?, \d more may, of the/);
  expect([words.fitting(3, 3), words.fitting(1, 1), words.fitting(0, 1026), words.fitting(112, 1026)]).toEqual(["3 homes fit", "1 home fits", "1,026 homes may fit", "112 homes fit, 914 more may"]);
});

test("no bedrooms is a studio, a place without a name is called by its kind, and crime is told to those who ask", () => {
  expect([0, 1, 2].map((n) => needsOf({ must_have: { max_bedrooms: n } })[0]!.ask)).toEqual(["studio", "up to 1 bedroom", "up to 2 bedrooms"]);
  expect([words.place({ kind: "playground", name: null }), words.place({ kind: "airport", name: null }), words.place({ kind: "park", name: "Zilker" })]).toEqual(["a playground", "an airport", "Zilker (park)"]);
  const town = { tags: ["high_crime_town", "flood_prone"] } as Parameters<typeof words.know>[0];
  expect([words.know(town), words.know(town, { tags: ["low_crime_town"] })]).toEqual([["flood_prone"], ["flood_prone", "high_crime_town"]]);
});

test("a wish no data covers is reported, not dropped", async () => {
  const found = await search({ other_wishes: ["quiet street"] });
  expect(found.homes[0]!.criteria).toEqual([{ ask: "quiet street", result: "not_known", must_have: false }]);
});

test("no matches says which requirement to loosen", async () => {
  const found = await search({ must_have: { max_price_usd: 1000, min_bedrooms: 1 } });
  expect(found.total_matches).toBe(0);
  expect(found.if_you_drop).toEqual([{ ask: "up to $1,000", homes: 5 }]);
});

test("a city not on file is said plainly", async () => {
  const result = await call("search_homes", { city: "Nowhere", state: "TX", looking_to: "rent" });
  expect((result.content as { text: string }[])[0]!.text).toContain("The map has no city called Nowhere in TX");
  // Review of 2026-12-22, item 16: a name spelled nearly as a city of the state is taken for a slip, and no site is asked about it
  const slip = ((await call("search_homes", { city: "Pittsburg", state: "PA", looking_to: "rent" })).content as { text: string }[])[0]!.text;
  expect(slip).toContain('The map has no place called "Pittsburg" in PA. Did they mean Pittsburgh?');
  // a city the map knows, with nothing read there, is an honest "no homes"
  expect(((await call("search_homes", { city: "Marfa", state: "TX", looking_to: "rent" })).content as { text: string }[])[0]!.text).toContain("No homes to rent found in Marfa, TX");
});

test("quotes in what people type are data, not SQL", async () => {
  expect((await search({ city: "x' OR 1=1 --" })).homes_in_area).toBe(0);
});

test("show and compare keep the order asked, and unknown ids are an error", async () => {
  const shown = await call("compare_homes", { home_ids: ["a:3", "a:1"], must_have: { min_bedrooms: 2 } });
  expect(shown.structuredContent).toMatchObject({ view: "compare", homes: [{ home_id: "a:3" }, { home_id: "a:1" }] });
  expect((await call("show_homes", { home_ids: ["nope"], search: { city: "Testville", state: "TX", looking_to: "rent", marker: 0 } })).isError).toBe(true);
  expect((await call("get_home", { home_id: "nope" })).isError).toBe(true);
});

test("the model gets one short line per home with its number on screen; the view gets the homes in full", async () => {
  const shown = await call("show_homes", { home_ids: ["a:1", "a:4"], must_have: { min_bedrooms: 2, max_price_usd: 2400 }, search: { city: "Testville", state: "TX", looking_to: "rent", marker: 0 } });
  expect(shown.structuredContent).toEqual({ view: "list", homes: [
    { number: 1, home_id: "a:1", name: "One", price: "$2,000 a month", facts: "2 bed", outside: [], met: ["up to $2,400", "2+ bedrooms"], missed: [], not_known: [] },
    { number: 2, home_id: "a:4", name: "4 Test St", price: "$1,800 a month", facts: "", outside: [], met: ["up to $2,400"], missed: [], not_known: ["2+ bedrooms"] }] });
  const extra = shown._meta as { homes: Home[]; versions: Record<string, string> };
  expect(extra.homes.map((h) => [h.home_id, h.photo_url])).toEqual([["a:1", "https://a.example/1.jpg"], ["a:4", null]]);
  expect(Object.keys(extra.versions)).toEqual(["a:1", "a:4"]);
});

test("giving up one requirement leaves every other as it was", () => {
  const near = { label: "Downtown", latitude: 30, longitude: -97, max_miles: 2 }, school = { kind: "school" as const, max_miles: 1 }, high = { ...school, detail: "high" };
  const asked: Wants = { must_have: { min_bedrooms: 2, features: ["fireplace", "garage"] }, nice_to_have: { features: ["yard"] }, near, nearby: [school, high] };
  expect(without(asked, "garage")).toEqual({ ...asked, must_have: { min_bedrooms: 2, features: ["fireplace"] } });
  expect(without(asked, "2+ bedrooms")).toEqual({ ...asked, must_have: { features: ["fireplace", "garage"] } });
  expect(without(asked, "within 2 mi of Downtown")).toEqual({ ...asked, near: undefined });
  expect(without(asked, "high school within 1 mi")).toEqual({ ...asked, nearby: [school] });
  expect(without(asked, "yard")).toBeUndefined(); // only a wish: nothing to give up
  const liked: Wants = { ...asked, nearby: [school, { ...high, nice_to_have: true }] };
  expect([without(liked, "high school within 1 mi"), without(liked, "high school within 1 mi", false)]).toEqual([undefined, { ...liked, nearby: [school] }]);
});

test("a search that found nothing is shown as what giving up each requirement would allow", async () => {
  const shown = await call("show_homes", { must_have: { max_price_usd: 1000, min_bedrooms: 1 }, search: { city: "Testville", state: "TX", looking_to: "rent", marker: 0 } });
  expect(shown.structuredContent).toEqual({ view: "list", homes: [] });
  expect(shown._meta).toMatchObject({ if_you_drop: [{ ask: "up to $1,000", homes: 5, wants: { must_have: { min_bedrooms: 1 } } }] });
  expect((shown._meta as any).if_you_drop[0].wants.must_have).not.toHaveProperty("max_price_usd");
  expect((await call("show_homes", { home_ids: ["a:1"] })).isError).toBe(true); // without the search the list would stop at these
  const none = await call("search_homes", { city: "Nowhere", state: "TX", looking_to: "rent", must_have: { max_price_usd: 900 } });
  expect(JSON.stringify(none.content)).not.toMatch(/give up/); // a city nobody knows is another matter
});

test("when one site refuses and another answers with nothing, ChatGPT is told to say what to give up; when none answers, it is not", async () => {
  const site = { kind: "rent" as const, reported: 0, read: 0, complete: true, why_not: null, leaves_out: null }, real = homes.search;
  const nothing = await homes.search({ city: "Marfa", state: "TX", looking_to: "rent" }, {}, 1), sites = [{ ...site, name: "Rentable" }, { ...site, name: "Apartment List" }];
  const said = async (could_not_read: string[]) => {
    const stub = vi.spyOn(homes, "search").mockResolvedValue({ ...nothing, could_not_read, coverage: { ...nothing.coverage, sites } });
    try { return JSON.stringify((await call("search_homes", { city: "Marfa", state: "TX", looking_to: "rent", must_have: { min_bedrooms: 5, max_price_usd: 900 } })).content); } finally { stub.mockRestore(); }
  };
  expect(await said(["Apartment List (1 page)"])).toMatch(/which one you would give up first/);
  expect(await said(["Apartment List (1 page)", "Rentable (1 page)"])).not.toMatch(/give up/);
  expect(homes.search).toBe(real);
});

test("the map in the view starts where the search looks", async () => {
  const austin = await boxOf(homes, { city: "Austin", state: "TX" }), one = await boxOf(homes, { zip_codes: ["78702"] });
  expect(austin!.south < one!.south && austin!.north > one!.north && austin!.west < one!.west && austin!.east > one!.east).toBe(true);
  expect(await boxOf(homes, { city: "Nowhere", state: "TX" })).toBe(null);
});

test("every tool declares all three hints, and only show and compare draw the widget", async () => {
  const { tools } = await client.listTools();
  for (const tool of tools) {
    for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"] as const) expect(typeof tool.annotations?.[hint]).toBe("boolean");
  }
  type Ui = { resourceUri?: string; visibility?: string[] } | undefined;
  const ui = (t: (typeof tools)[number]) => t._meta?.ui as Ui, forModel = tools.filter((t) => ui(t)?.visibility?.includes("model") ?? true);
  expect(forModel.map((t) => t.name).sort()).toEqual(["compare_homes", "find_areas", "get_home", "search_homes", "show_homes", "work_out_costs"]);
  expect(forModel.filter((t) => ui(t)?.resourceUri).map((t) => t.name).sort()).toEqual(["compare_homes", "show_homes"]);
  expect(ui(tools.find((t) => t.name === "homes_updates")!)?.visibility).toEqual(["app"]);
  // Every tool that can end in a request to a listing site, or to the Census Bureau for an address, says so.
  expect(tools.filter((t) => t.annotations?.openWorldHint).map((t) => t.name).sort()).toEqual(["compare_homes", "get_home", "home_details", "homes_on_map", "homes_updates", "search_homes", "show_homes", "work_out_costs"]);
  expect(tools.filter((t) => !forModel.includes(t)).map((t) => t.name).sort()).toEqual(["home_details", "homes_on_map", "homes_updates", "map_places"]);
  const uri = ui(tools.find((t) => t.name === "show_homes")!)!.resourceUri!, { contents } = await client.readResource({ uri });
  expect(contents[0]!.mimeType).toBe("text/html;profile=mcp-app");
  // The address is made from the page, and a chat that still holds an older one gets today's page.
  expect(uri).toMatch(/^ui:\/\/homes\/[0-9a-f]{12}\.html$/);
  const { contents: [old] } = await client.readResource({ uri: "ui://homes/v2.html" });
  expect(old).toEqual({ ...contents[0], uri: "ui://homes/v2.html" });
});

test("room is left for the chat app's message box, as big as it says or as big as usual", () => {
  expect(covered(undefined, 800)).toBe(140);
  expect(covered([], 800)).toBe(20);
  expect(covered([{ x: 80, y: 710, width: 640, height: 74 }, { x: 0, y: 0, width: 800, height: 60 }], 800)).toBe(110); // a bar at the top does not count
  expect(covered([null, { y: "700", height: 1 }, { y: 900, height: 10 }], 800)).toBe(20);
});

test("what a chat app kept is used only as far as it makes sense", () => {
  const state = { v: 1, numbers: ["a", "b"], picked: ["b"], layers: ["park"], all: true, open: "a", gaveUp: ["up to $1,500"], asked: { search: { state: "TX" } } };
  expect(kept(state)).toEqual(state);
  for (const other of [null, undefined, "x", {}, { ...state, v: 2 }]) expect(kept(other)).toBeNull();
  expect(kept({ v: 1, numbers: "a", picked: [1, "b"], open: 5, gaveUp: ["x"] })).toEqual({ v: 1, numbers: [], picked: ["b"], layers: [], all: false, open: null, gaveUp: [], asked: null });
});

test("more like this only asks for what a search can be asked", () => {
  const h = { status: "for_sale", city: "Testville", state: "TX", bedrooms: 0, bedrooms_max: null, price_usd: 100000, price_max_usd: null, property_type: "manufactured", latitude: null, longitude: null } as Home;
  for (const property_type of ["manufactured", "other", "condo", null]) z.object(wantsShape).strict().parse(similar({ ...h, property_type }).wants);
  expect(similar(h)).toEqual({ search: { city: "Testville", state: "TX", looking_to: "buy" }, wants: { must_have: { min_bedrooms: 0, max_bedrooms: 0, min_price_usd: 80000, max_price_usd: 120000 } } });
  // a building that starts at studios, found by asking for two bedrooms: still two at least
  expect(similar({ ...h, bedrooms: 0, bedrooms_max: 4 }, { must_have: { min_bedrooms: 2 } }).wants.must_have).toMatchObject({ min_bedrooms: 2, max_bedrooms: 4 });
  expect(similar({ ...h, property_type: "condo" }).wants.must_have).toMatchObject({ property_types: ["condo"] });
});

test("only the place the person named is measured, not a wish that starts the same way", () => {
  const h = { miles_away: 1.5 } as Home, c = (ask: string, result: "met" | "not_known") => ({ ask, result, detail: null, must_have: true });
  expect(words.away(c("within 4 mi of Downtown", "met"), h)).toBe("1.5\u00a0mi");
  expect([words.away(c("within walking distance of cafes", "not_known"), h), words.away(c("within 1 mi of a lake", "not_known"), h)]).toEqual([null, null]);
});

test("a row counts plain matches and spells out what is missed, not known or measured, in that order", () => {
  const c = (ask: string, result: Home["criteria"][number]["result"], detail: string | null = null, must_have = true) => ({ ask, result, detail, must_have });
  const h = { price_usd: 2000, miles_away: 1.5, criteria: [c("2+ bedrooms", "met"), c("train station within 2 mi", "met", "Plaza, 0.7 mi"), c("pets allowed", "not_known"), c("in unit laundry", "missed", null, false)] } as Home;
  expect(words.fit(h)).toMatchObject({ all: false, text: "Fits 2 of 4", telling: [{ ask: "in unit laundry" }, { ask: "pets allowed" }, { ask: "train station within 2 mi" }] });
  expect(words.checkedFor([h], ["pets allowed"])).toBe("2+ bedrooms, train station within 2 mi and in-unit laundry");
  const silent = { price_usd: null, criteria: [c("up to $300", "not_known")] } as Home;
  expect(words.unpriced([silent, silent])).toBe("None of these 2 homes gives a price, so up to $300 could not be checked.");
  expect([words.unpriced([silent, { ...silent, price_usd: 250 }]), words.unpriced([h]), words.unpriced([])]).toEqual(["", "", ""]);
});

// Home records arrive as one file per ZIP code. These stand in for the real ones.
test("a building's lowest price is not passed off as the price of the size asked for", () => {
  const at = (more: object) => ({ price_usd: 805, price_max_usd: 1318, price_note: null, bedrooms: 1, bedrooms_max: 2, criteria: [{ ask: "2+ bedrooms", must_have: true, result: "met", detail: null }], ...more }) as unknown as Home;
  expect(words.smallest(at({}))).toBe("The lowest price may be for 1 bedroom");
  expect(words.smallest(at({ bedrooms: 0 }))).toBe("The lowest price may be for a studio");
  expect([at({ bedrooms: 2 }), at({ price_max_usd: 805 }), at({ criteria: [] })].map(words.smallest)).toEqual(["", "", ""]);
});

test("a home is called the largest only when most of the list give a size, and a name comes without its asterisks", () => {
  const at = (sqft: number | null) => ({ price_usd: null, price_kind: null, miles_away: null, year_built: null, sqft, sqft_max: null, criteria: [] }) as unknown as Home;
  const big = at(901);
  expect(words.why(big, [big, at(700), at(650), at(null)])).toBe("the largest");
  expect(words.why(big, [big, at(700), at(null), at(null), at(null)])).toBe("");
  expect(words.name({ building_name: "**stylish Modern Loft" } as Home)).toBe("stylish Modern Loft");
});

test("records land whole, whatever fields a file has, and merge with the listings", async () => {
  const folder = mkdtempSync(`${tmpdir()}/records-`), instance = await database(), load = new Homes(instance);
  // The first file has a field nobody has seen before and lacks the sale fields; the second is the usual shape.
  await load.query(`COPY (SELECT 'r1' AS id, '1 Test Street' AS street, NULL::VARCHAR AS unit, 'Testville' AS city, 'TX' AS state, '00001' AS zip, 30.0 AS lat, -97.0 AS lng,
    'single_family' AS property_type, 3 AS beds, 2.5 AS baths, 1800 AS sqft, 1975 AS year_built, true AS garage, 'gas' AS brand_new_field) TO '${folder}/zip=00001.parquet'`);
  await load.query(`COPY (SELECT * FROM (VALUES ('r2', '9 Far Rd', 'Testville', 'TX', '00003', 4, 3.0, 2400, 2019, true, 410000, DATE '2021-05-01'),
      ('r3', '5 Other Rd', 'Elsewhere', 'TX', '00003', 2, 1.0, 900, 1950, NULL, NULL, NULL))
    t(id, street, city, state, zip, beds, baths, sqft, year_built, pool, last_sold_price, last_sold_date)) TO '${folder}/zip=00003.parquet'`);
  mkdirSync(`${folder}/saved`);
  // At the same time, and one of them twice: read again, a ZIP code is replaced, not doubled.
  const read = (code: string) => zip(instance, code, folder, `${folder}/saved`);
  await Promise.all([read("00001"), read("00003")]);
  await read("00003");
  expect(await load.query("SELECT record_id, year_built, features, last_sold_usd FROM records ORDER BY 1")).toEqual([
    { record_id: "r1", year_built: 1975, features: ["Garage"], last_sold_usd: null },
    { record_id: "r2", year_built: 2019, features: ["Pool"], last_sold_usd: 410000 },
    { record_id: "r3", year_built: 1950, features: [], last_sold_usd: null },
  ]);
  // The small table every landing asks says the same as the records themselves, a ZIP code of two cities and the one read twice included.
  expect(await load.query("SELECT zip_code, city_key, homes::INTEGER AS homes FROM record_zips ORDER BY ALL")).toEqual([
    { zip_code: "00001", city_key: "testville", homes: 1 }, { zip_code: "00003", city_key: "elsewhere", homes: 1 }, { zip_code: "00003", city_key: "testville", homes: 1 },
  ]);
  expect(await load.query(`SELECT brand_new_field AS kept FROM '${folder}/saved/zip=00001.parquet'`)).toEqual([{ kept: "gas" }]);
  expect(await load.query(`SELECT DISTINCT compression FROM parquet_metadata('${folder}/saved/*.parquet')`)).toEqual([{ compression: "ZSTD" }]);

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
  // Off the market: only what no site lists, so r1 is not among them though it is on record.
  const offMarket = await load.search({ city: "Testville", state: "TX", looking_to: "off_market" }, {}, 10);
  expect(offMarket.homes.map((h) => [h.home_id, h.status])).toEqual([["record:r2", "not_listed"]]);
  expect((await load.byIds(["record:r2", "s:1"])).map((h) => h.home_id)).toEqual(["record:r2", "s:1"]);
});

test("a page is kept word for word, in ZSTD: Snappy took three times the room for it", async () => {
  const instance = await database(), url = "https://www.rentable.co/kept-tx/one", body = "<html>".concat("a word of the page ".repeat(500));
  await instance.query("INSERT INTO made_up_pages VALUES (?, 200, '{}', ?)", [url, body]);
  const [saved] = await instance.rows<{ file: string }>("/fetch/page", { source: "rentable", url, city: "", state: "", kind: "detail" });
  expect(await instance.query(`SELECT body, source FROM read_parquet('${saved!.file}')`)).toEqual([{ body, source: "rentable" }]);
  expect(await instance.query(`SELECT DISTINCT compression FROM parquet_metadata('${saved!.file}')`)).toEqual([{ compression: "ZSTD" }]);
});

test("a listing without a ZIP code or location gets both from its address, and then meets its twin", async () => {
  const instance = await database(), load = new Homes(instance);
  const listing = (id: string, zipCode: string) => `SELECT 'p' AS page, '${id}' AS home_id, split_part('${id}', ':', 1) AS source, 'https://${id}' AS source_url, now() AS fetched_at, 'for_rent' AS status,
    'unit' AS listing_level, '7 Lost Ln' AS address, 'Testville' AS city, 'TX' AS state, ${zipCode} AS zip_code, 900 AS price_usd, 'rent_monthly' AS price_kind`;
  await load.query(`INSERT INTO listings BY NAME ${listing("a:7", "NULL::VARCHAR")} UNION ALL BY NAME ${listing("b:7", "'00001'")}`);
  const area = { city: "Testville", state: "TX", looking_to: "rent" } as const;
  expect((await load.search(area, {}, 10)).homes_in_area).toBe(2);
  await load.query("INSERT INTO geocodes (asked, latitude, longitude, zip_code, looked_up_at) VALUES (geocode_key('7 Lost Ln', 'Testville', 'TX', NULL), 30, -97, '00001', now())");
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

test("a home just over the distance is not counted as within it", async () => {
  // Homes that are neighbours share one lookup, but each is measured from where it is: the school is at 29.9942.
  const load = new Homes(await database());
  await load.query("CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(29.9942) AS y, 'school' AS kind, NULL::INTEGER AS students, 'Test School' AS name, NULL::VARCHAR AS detail, 29.9942 AS latitude, -97.0 AS longitude");
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, home_id, 's' AS source, 'https://s' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level,
    address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, latitude, -97.0 AS longitude FROM (VALUES ('s:1', '1 Test St', 30.0014), ('s:2', '2 Test St', 30.0006)) t(home_id, address, latitude)`);
  const found = await load.byIds(["s:1", "s:2"], { nearby: [{ kind: "school", max_miles: 0.45 }] });
  expect(found.map((h) => [h.criteria[0]!.result, h.nearby.find((n) => n.kind === "school")!.miles])).toEqual([["missed", 0.5], ["met", 0.44]]);
});

test("a site taken off the list is forgotten at the next start, with its listings and what was still to be asked of it", async () => {
  const instance = await database(), old = new Homes(instance);
  await old.query("INSERT INTO fetch_sources BY NAME SELECT 'gone' AS source, 8 AS at_once, INTERVAL 1 DAY AS fresh_for, INTERVAL 1 DAY AS retry_after_failure");
  for (const source of ["gone", "xome"]) {
    await old.query(`INSERT INTO fetch_tasks BY NAME SELECT 'page|https://${source}' AS task, '${source}' AS source, 'x' AS label, '{}' AS detail, 1 AS place, 'running' AS state, now() AS asked_at`);
    await old.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${source}:1' AS home_id, '${source}' AS source, 'https://s' AS source_url, now() AS fetched_at`);
  }
  for (const file of ["0_control", "2_landed"]) await instance.query(readFileSync(`../db/${file}.sql`, "utf8"));
  expect(await old.query("FROM tasks_to_start")).toEqual([{ task: "page|https://xome" }]);
  expect(await old.query("SELECT source FROM listings")).toEqual([{ source: "xome" }]);
  expect(await old.query("SELECT source FROM fetch_sources WHERE source = 'gone'")).toEqual([]);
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

test("each site is asked for what it can filter on, and asked again gives the same address", async () => {
  const asked = async (kind: string, filters: object) => (await homes.query("SELECT source, url, filters::JSON::VARCHAR AS filters FROM site_pages([{'city': 'Saint Louis', 'state': 'mo', 'kind': ?::VARCHAR, 'page': 1, 'filters': ?::VARCHAR, 'source': NULL}])", [kind, JSON.stringify(filters)]));
  const urls = async (kind: string, filters: object) => (await asked(kind, filters)).map((a) => a.url);
  expect(await urls("rent", {})).toEqual(["https://www.apartmentlist.com/mo/st-louis", "https://www.rentable.co/st-louis-mo"]);
  expect(await urls("rent", { min_bedrooms: 3, max_price: 2000 })).toEqual(["https://www.apartmentlist.com/mo/st-louis?beds=3&price_max=2000",
    "https://www.rentable.co/st-louis-mo/3-bedroom-apartments-for-rent", "https://www.rentable.co/st-louis-mo/4-bedroom-apartments-for-rent"]);
  expect(await urls("rent", { zip_code: "63101", min_bedrooms: 2 })).toEqual(["https://www.apartmentlist.com/mo/st-louis?beds=2,3", "https://www.rentable.co/st-louis-mo/zip-codes/63101"]);
  expect(await urls("sale", { zip_code: "63101", min_bedrooms: 3, max_price: 400000, property_types: ["single-family"] })).toEqual([
    "https://www.coldwellbanker.com/zip/mo/63101?propertyType=SFR&status=ACTIVE,COMING_SOON&maxPrice=400000&minBedrooms=3", "https://fsbo.com/search/list/st-louis-mo",
    "https://www.xome.com/realestate/mo/st-louis/63101?house&status=for-sale&price_max=400000&beds=3"]);
  // The later pages of a reading are asked with the reading's own filters, so those must lead back to the same reading.
  for (const [kind, filters] of [["rent", { min_bedrooms: 2, max_price: 900 }], ["sale", { min_bedrooms: 7, property_types: ["townhouse"], min_price: 5 }]] as const) for (const one of await asked(kind, filters))
    expect((await asked(kind, JSON.parse(one.filters))).filter((again) => again.source === one.source)).toEqual([one]);
});

test("a field nobody has seen before lands in facts and reads back; who sells the home and how to reach them does not", async ({ skip }) => {
  const folder = mkdtempSync(`${tmpdir()}/facts-`), file = `${folder}/one.parquet`, instance = await database(), load = new Homes(instance);
  if (!webbed) skip("a Coldwell Banker page is read with the webbed extension, which cannot be downloaded here");
  const home = { listingMasterId: "M1", propertyAddress: "8 Test St, Testville, TX 00001", price: "$350,000", beds: 3, baths: 2, propertyTypeValue: "Single Family", propertyDetailsRoutePath: "/tx/testville/8-test-st",
    solarPanels: { count: 12, "made.by": "Test Sun" }, "ev-charger": null, listingAgentName: "Pat Made-Up", office: { brokerPhone: "919-555-0100", floor: 2 }, contacts: [{ email: "pat@example.com" }],
    daysOnMarket: 8, isNewConstruction: true,
    note: "Call 919-555-0100 or (919) 555-0100 or (919)555-0100 or write to pat@example.com about lot 12-345-6789" };
  const body = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { propertiesData: { properties: [home] } } } })}</script>`;
  await load.query(`COPY (SELECT 'https://www.coldwellbanker.com/city/tx/testville' AS url, 'Testville' AS city, 'TX' AS state, 200 AS status, now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [body]);
  await load.query(`INSERT INTO listings BY NAME SELECT *, 'p' AS page FROM page_homes('coldwellbanker', '${file}')`);
  expect(await load.query("SELECT price_usd, bedrooms, features, facts.solarPanels.count::INTEGER AS panels, typeof(facts) AS type FROM listings"))
    .toEqual([{ price_usd: 350000, bedrooms: 3, features: ["Listed: over a week ago", "New construction"], panels: 12, type: "VARIANT" }]);
  const { listingAgentName, contacts, ...kept } = home;
  const [{ facts }] = await load.query("SELECT facts::JSON::VARCHAR AS facts FROM listings") as [{ facts: string }];
  expect(JSON.parse(facts)).toEqual({ ...kept, office: { floor: 2 }, note: "Call  or  or  or write to  about lot 12-345-6789" });
  // It stays in the database: an answer has neither the column nor anything only it knows.
  const answer = JSON.stringify([await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, {}, 10), await load.byIds(["coldwellbanker:M1"])]);
  expect(answer).toContain("8 Test St");
  expect(answer).not.toMatch(/facts"|solarPanels|Test Sun/);
});

// Xome sends a longer text apart from its listing, which then says only "$1a2". Until 2026-12-30 that was taken for the text itself: of 853 homes
// in six cities 400 were read so, and a price for a share of one of them would have stood as the price of the home.
test("what a seller writes is read on Xome where the page sends it apart from the listing, each home its own", async ({ skip }) => {
  if (!webbed) skip("the page's data is found with the webbed extension, which cannot be downloaded here");
  const load = new Homes(await database()), file = `${mkdtempSync(`${tmpdir()}/pages-`)}/one.parquet`;
  const home = (id: number, remarks: string) => ({ listingID: id, listingURL: `/realestate/${id}`, mlsStatusName: "Active", listingTypeID: 1, unstructuredAddress: `${id} Test St`,
    city: "Testville", stateOrProvinceCode: "TX", zipCode: "00001", numberBedrooms: 3, listPriceHigh: 90000, publicRemarks: remarks });
  const apart = (name: string, text: string) => `${name}:T${Buffer.byteLength(text).toString(16)},${text}`;
  const plain = `Café with a view — ${"big rooms and light, ".repeat(20)}room to add`; // letters of two and three bytes, and an end that could belong to the next name
  const stream = `0:["x"]\n${apart("1a1", plain)}${apart("1a2", `${"Sunny. ".repeat(40)}The price is for a 1/8th share`)}${apart("1a3", plain)}${apart("e1a6", "Fractional ownership")}`
    + `1a7:T3,é—\\n3:{"prefetchedTraditionalListings":{"data":{"totalItems":8,"items":${JSON.stringify([home(1, "$1a1"), home(2, "$1a2"), home(3, "$1a3"), home(4, "Fractional ownership."), home(5, "$fff"), home(6, "$1a6"), home(7, "$1a7"),
      { ...home(8, "Detached casita."), isNew: true, changeIndicatorTimeframe: 7 }])},"hasPreviousPage":false}}}\n`;
  const cut = [stream.slice(0, 300), stream.slice(300)].map((part) => `<script>self.__next_f.push(${JSON.stringify([1, part])})</script>`).join("");
  await load.query(`COPY (SELECT 'https://www.xome.com/realestate/tx/testville' AS url, 'Testville' AS city, 'TX' AS state, 200 AS status, now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [cut]);
  expect(await load.query(`SELECT home_id, price_usd, features FROM xome_homes('${file}') ORDER BY home_id`)).toEqual([
    { home_id: "xome:1", price_usd: 90000, features: null }, { home_id: "xome:2", price_usd: null, features: ["Price is for a share of the home"] },
    { home_id: "xome:3", price_usd: 90000, features: null }, { home_id: "xome:4", price_usd: null, features: ["Price is for a share of the home"] },
    { home_id: "xome:5", price_usd: 90000, features: null }, { home_id: "xome:6", price_usd: 90000, features: null }, { home_id: "xome:7", price_usd: 90000, features: null },
    { home_id: "xome:8", price_usd: 90000, features: ["Listed: in the last seven days", "In-law suite"] }]);
});

// What the first round of the slow loop kept (loop/ledger.jsonl): of 851 texts on Xome these say a home has it, and as many only that it could.
test("a seller's words name an in-law suite, a main bedroom downstairs or a fixer-upper only where the home has it", async () => {
  const told = async (words: string) => (await homes.query("SELECT xome_told(?::VARCHAR) AS told", [words]) as [{ told: string[] }])[0].told;
  const LAW = "In-law suite", MAIN = "Primary bedroom on the main floor", FIXER = "Fixer-upper";
  for (const [words, says] of [
    ["Light rooms. A private in-law suite with its own entrance.", [LAW]], ["The attached guest house offers an additional bedroom and kitchen", [LAW]],
    ["A second in-law home or guest house, a pool", [LAW]], ["The attached guest house has a kitchen, perfect for family", [LAW]],
    ["A shop, an ADU, gardens or a small farm all fit here", []], ["Garage in need of complete rehab", []],
    ["Basement with potential as an in-law suite", []], ["Could be a great mother-in-law suite!", []], ["ADU possible per city", []], ["Room to add a pool, an ADU, or a garage", []],
    ["A retreat or in-law suite", []], ["Enjoy a versatile mother-in-law floor plan", []],
    ["The main-level primary suite features a bath", [MAIN]], ["The primary bedroom is conveniently located on the main level", [MAIN]], ["1st floor owner's suite", [MAIN]],
    ["Two bedrooms on the main floor, a large primary bedroom on the second", []], ["Main level laundry. Primary suite upstairs", []],
    ["Fixer-upper opportunity", [FIXER]], ["The house needs some TLC", [FIXER]], ["A handyman's dream", [FIXER]], ["Investor special", [FIXER]],
    ["Laundry on the first floor with primary suite upstairs", []], ["Main level office and second-floor primary suite", []], ["No primary bedroom on the main floor", []],
    ["Primary suite upstairs and a guest bedroom on the main level", []], ["A primary suite on the main level, while a second one upstairs has a view", [MAIN]],
    ["Primary bedroom on main level", [MAIN]], ["First floor master", [MAIN]], ["Primary Bedroom (Main Level)", [MAIN]], ["On the main level, the primary retreat has a view", [MAIN]],
    ["No in-law suite", []], ["HOA amenities include pool, clubhouse, guest house and gym", []], ["Close to Casita Mexican Restaurant", []], ["ADU ready", []],
    ["Zoning permits ADU", []], ["Lower level is plumbed for an in-law suite", []], ["Has a mother in law suite and 2 casitas", [LAW]], ["Currently used as an in-law suite", [LAW]],
    ["Beautiful 3 bed home with recent renovations", []], ["Fully renovated with new repairs", []], ["Seller will help with repairs", []], ["Built in 1920 and needs TLC", [FIXER]],
    ["Fixer-upper with detached garage", [FIXER]],
    ["No TLC needed", []], ["Not in need of any repairs", []], ["Was a fixer-upper, now fully remodeled", []], ["Main floor master bath", []], ["Buyer to verify ADU", []],
    ["Upstairs primary suite and additional bedroom on the main level", []], ["Primary suite with laundry on the main floor", []], ["Master on main", [MAIN]],
    ["Two primary suites on the main level", [MAIN]], ["The primary and guest suites on the main level", [MAIN]], ["Move-in ready with in-law suite", [LAW]],
    ["Beautiful guest house near the pool", [LAW]], ["In-law suite with open floor plan", [LAW]],
    ["ADU allowed", []], ["Great for in-law suite", []], ["Primary bedroom and bath upstairs and office on main level", []],
    ["Sold as-is", []], ["Needs no work", []], ["All I want for Christmas is 4408 W Leona", []],
    ["Needs TLC. First-floor primary suite. Detached casita.", [LAW, MAIN, FIXER]],
  ] as const) expect(await told(words), words).toEqual(says);
  expect(await homes.query("SELECT xome_told(NULL) AS told")).toEqual([{ told: [] }]);
});

test("new this week is met by a home listed in the last seven days, missed by one listed before, and not known where the site does not say", async () => {
  const load = new Homes(await database());
  for (const [id, line] of [["a", "listed_lately(true)"], ["b", "listed_lately(false)"], ["c", "listed_lately(NULL)"]]) await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page,
    '${id}:1' AS home_id, '${id}' AS source, 'https://${id}' AS source_url, now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, 'single-family' AS property_type, '${id} Elm St' AS address,
    'Freshville' AS city, 'TX' AS state, '00003' AS zip_code, 200000 AS price_usd, 'list' AS price_kind, 3 AS bedrooms, [${line}, 'In-law suite'] AS features`);
  expect(await load.query("SELECT once_each([listed_lately(false), listed_lately(true)]) AS said")).toEqual([{ said: ["Listed: in the last seven days"] }]); // two sites, a day apart
  const ask = (wishes: object) => load.search({ city: "Freshville", state: "TX", looking_to: "buy" }, wishes, 10).then((found) => found.homes.map((h) => [h.home_id[0], h.criteria[0]!.result]));
  expect(await ask({ must_have: { features: ["new_this_week"] } })).toEqual([["a", "met"], ["c", "not_known"]]);
  expect(await ask({ nice_to_have: { features: ["new_this_week"] } })).toEqual([["a", "met"], ["b", "missed"], ["c", "not_known"]]);
  expect(await ask({ must_have: { any_features: ["new_this_week", "in_law_suite"] } })).toHaveLength(3);
});

test("the unions give a page's own site's homes and numbers, and read the page for no other", async () => {
  const folder = mkdtempSync(`${tmpdir()}/pages-`), file = `${folder}/one.parquet`;
  const card = `<div>1 - 1 of 1,234 Results</div><div id="serp-item-property-id-77"><div class="property-name "> <a href="/testville-tx/test-house">Test House</a></div>
    <div class="property-address">7 Test St Testville, TX</div><div class="rent-range-item"> $950 </div><svg></svg> </span> 2 BR </div>`;
  await homes.query(`COPY (SELECT 'https://www.rentable.co/testville-tx' AS url, 'Testville' AS city, 'TX' AS state, 200 AS status, now() AS fetched_at, '${card}' AS body) TO '${file}'`);
  expect(await homes.query(`FROM page_facts('rentable', '${file}')`)).toEqual([{ pages: 42, total: 1234 }]);
  const columns = "home_id, source_url, bedrooms, price_usd";
  const found = await homes.query(`SELECT ${columns} FROM page_homes('rentable', '${file}')`);
  expect(found).toEqual([{ home_id: "rentable:77", source_url: "https://www.rentable.co/testville-tx/test-house", bedrooms: 2, price_usd: 950 }]);
  expect(found).toEqual(await homes.query(`SELECT ${columns} FROM rentable_homes('${file}')`));
  for (const source of ["apartmentlist", "rentable", "xome", "coldwellbanker", "fsbo"]) {
    const scans = async (from: string) => JSON.stringify(await homes.query(`EXPLAIN FROM ${from}`)).match(/PARQUET/g)?.length;
    expect(await scans(`page_homes('${source}', '${file}')`)).toBe(await scans(`${source}_homes('${file}')`));
  }
});

test("homes a site adds from nearby are kept, but not as homes of the ZIP code asked for", async () => {
  const load = new Homes(await database()), file = `${mkdtempSync(`${tmpdir()}/pages-`)}/one.parquet`;
  const card = (id: number, name: string, city: string) => `<div id="serp-item-property-id-${id}"><div class="property-name "> ${name} </div><div class="property-address">${id} Test St ${city}, TX</div><div class="rent-range-item"> $950 </div></div>`;
  const body = `${card(1, `<a href="/testville-tx/one">One</a>`, "Testville")}${card(2, "Two", "Testville")}<div>1 - 2 of 2 Results</div>
    <h2 class="mb--0 search-subheader"> Apartments near 00001 </h2>${card(3, `<a href="/testville-tx/three">Three</a>`, "Testville")}`;
  const url = "https://www.rentable.co/testville-tx/zip-codes/00001";
  await load.query(`COPY (SELECT '${url}' AS url, 'Testville' AS city, 'TX' AS state, 200 AS status, now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [body]);
  expect(await load.query(`SELECT home_id, zip_code, building_name, source_url FROM page_homes('rentable', '${file}') ORDER BY home_id`)).toEqual([
    { home_id: "rentable:1", zip_code: "00001", building_name: "One", source_url: "https://www.rentable.co/testville-tx/one" },
    { home_id: "rentable:2", zip_code: "00001", building_name: "Two", source_url: `${url}#serp-item-property-id-2` }, // a card without a link of its own
    { home_id: "rentable:3", zip_code: null, building_name: "Three", source_url: "https://www.rentable.co/testville-tx/three" }]);
});

test("a wide ZIP code answers for a place its middle is far from, a small one does not", async () => {
  const map = new Homes(await database());
  await map.query(`CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, 'TX' AS state, 'Testville' AS post_city, 'Testville' AS place, 'Test' AS county, land AS land_sq_miles, 30.0 AS latitude, -97.0 AS longitude,
    {'total': 500, 'for_rent': 0, 'for_sale': 0} AS homes${ZIP_FACTS} FROM (VALUES ('00001', 60.0), ('00002', 1.0)) t(zip_code, land)`);
  await map.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97.0) AS x, tile_y(30.055) AS y, 'school' AS kind, NULL::INTEGER AS students, 'Edge School' AS name, NULL::VARCHAR AS detail, 30.055 AS latitude, -97.0 AS longitude, false AS outline, '00009' AS zip_code`);
  expect((await map.findAreas({ state: "TX" }, [{ kind: "school" }], 5)).areas.map((a) => a.zip_code)).toEqual(["00001"]); // 3.8 miles off, with land 4.4 miles around
});

test("a question about places is answered from the map alone, as ZIP codes and why", async () => {
  const real = new Homes(await database(true));
  const { areas, zip_codes_fitting, zip_codes_looked_at } = await real.findAreas({ state: "TX", city: "Austin" }, [{ kind: "school", detail: "high", max_miles: 1 }, { kind: "park", min_count: 3 }], 5);
  expect(areas.length).toBe(5);
  expect(zip_codes_fitting).toBeLessThan(zip_codes_looked_at);
  for (const area of areas) {
    expect(area).toMatchObject({ state: "TX", city: "Austin" });
    expect(area.why.map((w) => w.ask)).toEqual(["high school in it or within 1 mi of it", "3+ park in it or within 1 mi of it"]);
    expect(area.why[0]!.detail).toContain("high");
    expect(area.why[1]!.places).toBeGreaterThanOrEqual(3);
    expect(area.homes).toBeGreaterThan(0);
  }
  // Around a spot on a state line, ZIP codes of both states answer; and nothing asked gives every ZIP code in scope.
  const border = await real.findAreas({ around: { latitude: 33.4251, longitude: -94.0440, within_miles: 10 } }, [{ kind: "school" }], 12);
  expect([...new Set(border.areas.map((a) => a.state))].sort()).toEqual(["AR", "TX"]);
  expect((await real.findAreas({ state: "VT", city: "Stowe" }, [], 5)).areas.map((a) => a.zip_code)).toContain("05672");
  expect((await real.findAreas({ state: "TX", city: "Nowhere" }, [], 5))).toEqual({ areas: [], zip_codes_fitting: 0, zip_codes_looked_at: 0 });
});

test("a park is counted once however long its edge, and a ZIP code without homes is not offered", async () => {
  const instance = await database(), map = new Homes(instance);
  await map.query(`CREATE OR REPLACE VIEW static_zips AS SELECT zip_code, 'TX' AS state, 'Testville' AS post_city, 'Testville' AS place, 'Test' AS county, 0.0 AS land_sq_miles, 30.0 AS latitude, -97.0 AS longitude, {'total': n, 'for_rent': 0, 'for_sale': 0} AS homes${ZIP_FACTS} FROM (VALUES ('00001', 500), ('00002', 0)) t(zip_code, n)`);
  await map.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97.0) AS x, tile_y(latitude) AS y, 'park' AS kind, NULL::INTEGER AS students, name, NULL::VARCHAR AS detail, latitude, -97.0 AS longitude, outline, '00009' AS zip_code
    FROM (VALUES ('Big Park', 30.001, false), ('Big Park', 30.002, true), ('Big Park', 30.003, true), ('Far Park', 30.004, true), ('Far Park', 30.005, true), (NULL, 30.006, false)) t(name, latitude, outline)`);
  const { areas, zip_codes_looked_at } = await map.findAreas({ state: "TX" }, [{ kind: "park" }], 5);
  expect(zip_codes_looked_at).toBe(1);
  expect(areas.map((a) => [a.zip_code, a.why[0]!.places])).toEqual([["00001", 3]]); // Big Park, Far Park whose middle is elsewhere, and one without a name
  expect((await map.findAreas({ state: "TX" }, [{ kind: "park", min_count: 4 }], 5)).areas).toEqual([]);
});

test("near a high school means a high school: the nearest school of another sort does not count", async () => {
  const load = new Homes(await database());
  await load.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(latitude) AS y, 'school' AS kind, NULL::INTEGER AS students, name, detail, latitude, -97.0 AS longitude
    FROM (VALUES ('Small School', 'public, elementary, grades KG-5', 30.001), ('Big School', 'public, high, grades 9-12', 30.02)) t(name, detail, latitude)`);
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 's:1' AS home_id, 's' AS source, 'https://s' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level,
    '1 Test St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 30.0 AS latitude, -97.0 AS longitude`);
  const [found] = await load.byIds(["s:1"], { nearby: [{ kind: "school", max_miles: 1 }, { kind: "school", detail: "high", max_miles: 1 }, { kind: "school", detail: "high", max_miles: 2 }, { kind: "school", name: "Big", max_miles: 2 },
    { kind: "school", detail: "Public elementary school", max_miles: 1 }, { kind: "school", detail: "private elementary", max_miles: 1 }] });
  expect(found!.criteria.map((c) => [c.ask, c.result, c.detail])).toEqual([["school within 1 mi", "met", "Small School, 0.07 mi"], ["high school within 1 mi", "missed", "Big School, 1.38 mi"],
    ["high school within 2 mi", "met", "Big School, 1.38 mi"], ["Big school within 2 mi", "met", "Big School, 1.38 mi"],
    ["Public elementary school within 1 mi", "met", "Small School, 0.07 mi"], ["private elementary school within 1 mi", "missed", null]]);
});

test("homes without a price come closest first to the places asked for", async () => {
  const load = new Homes(await database());
  await load.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(30) AS y, 'school' AS kind, NULL::INTEGER AS students, 'Test School' AS name, NULL::VARCHAR AS detail, 30.0 AS latitude, -97.0 AS longitude`);
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 's:' || n AS home_id, 's' AS source, 'https://s' || n AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level,
    n || ' Test St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 30.0 + away AS latitude, -97.0 AS longitude FROM (VALUES (1, 0.012), (2, 0.004), (3, 0.008)) t(n, away)`);
  const found = await load.search({ zip_code: "00001", city: "Testville", state: "TX", looking_to: "rent" }, { nearby: [{ kind: "school", max_miles: 1 }] }, 10);
  expect(ids(found as never)).toEqual(["s:2", "s:3", "s:1"]);
});

test("a search of several ZIP codes holds only their homes, each still measured by itself", async () => {
  const found = await search({ zip_codes: ["00002"] });
  // a ZIP code the map does not know, with no city beside it, is refused and not asked of the sites as all of Texas
  const refused = await call("search_homes", { state: "TX", looking_to: "rent", zip_codes: ["00002"] });
  expect([refused.isError, JSON.stringify(refused.content)]).toEqual([true, expect.stringContaining("No place is known for ZIP code 00002")]);
  expect(ids(found).sort()).toEqual(["a:4", "b:5"]);
  const both = await search({ zip_codes: ["00001", "00002"], nearby: [{ kind: "school", max_miles: 0.5 }] });
  expect(both.homes_in_area).toBe(5);
  expect(both.homes[0]).toMatchObject({ zip_code: "00001", criteria: [{ result: "met", detail: "Test School, 0.4 mi" }] });
  expect((await call("search_homes", { state: "TX", looking_to: "rent" })).isError).toBe(true);
  expect(ids(await search({ zip_code: "00002" })).sort()).toEqual(["a:4", "b:5"]);
  const { structuredContent } = await call("find_areas", { state: "RI", city: "Newport" });
  expect((structuredContent as { areas: { zip_code: string }[] }).areas.map((a) => a.zip_code)).toContain("02840");
  // the Census Bureau records no home value above $2,000,001: asked for more, the places at that top are the answer
  const dear = (await call("find_areas", { state: "CA", facts: [{ fact: "home_value_usd", min: 2_500_000 }] })).structuredContent as { zip_codes_fitting: number };
  expect(dear.zip_codes_fitting).toBeGreaterThan(10);
  const schooled = (await call("find_areas", { state: "RI", facts: [{ fact: "school_rank", min: 70 }] })).structuredContent as { zip_codes_fitting: number; zip_codes_looked_at: number; areas: { facts: { fact: string; value: number }[] }[] };
  expect(schooled.zip_codes_fitting).toBeGreaterThan(0);
  expect(schooled.zip_codes_fitting).toBeLessThan(schooled.zip_codes_looked_at);
  expect(schooled.areas[0]!.facts[0]).toMatchObject({ fact: "school_rank" });
});

test("an apartment does not take the size of its whole building from the record at its street address", async () => {
  const load = new Homes(await database()), listing = (id: string, address: string, bedrooms: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 's' AS source, 'https://s' AS source_url,
    now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '${address}' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, ${bedrooms} AS bedrooms, 1500 AS price_usd, 'rent_monthly' AS price_kind`);
  const record = (id: string, street: string, bedrooms: string, bathrooms: number, sqft: number) => load.query(`INSERT INTO records BY NAME SELECT '${id}' AS record_id, now() AS fetched_at, '${street}' AS street, 'Testville' AS city, 'TX' AS state,
    '00001' AS zip_code, ${bedrooms} AS bedrooms, ${bathrooms} AS bathrooms, ${sqft} AS sqft, concat(street_key('${street}'), '|00001') AS address_key, 'testville' AS city_key`);
  await listing("s:1", "1 Block Rd", "2"); await record("r1", "1 Block Rd", "NULL::DOUBLE", 0, 23654); // the building's record
  await listing("s:2", "2 House Rd", "3"); await record("r2", "2 House Rd", "3", 2, 1600);              // the home's own
  await listing("s:3", "3 Other Rd", "2"); await record("r3", "3 Other Rd", "40", 40, 30000);           // a building that counts its bedrooms
  await listing("s:4", "4 Bare Rd", "NULL::DOUBLE"); await record("r4", "4 Bare Rd", "3", 0, 1400);     // 0 baths on record is no count
  const found = await load.byIds(["s:1", "s:2", "s:3", "s:4"]);
  expect(found.map((h) => [h.bedrooms, h.bathrooms, h.sqft])).toEqual([[2, null, null], [3, 2, 1600], [2, null, null], [3, null, 1400]]);
  expect((await load.search({ city: "Testville", state: "TX", looking_to: "rent" }, { must_have: { min_sqft: 5000 } }, 10)).homes.every((h) => h.criteria[0]!.result === "not_known")).toBe(true);
});

test("a site that leaves out the kind of street still means the same home, unless two streets could be meant", async () => {
  const load = new Homes(await database()), listing = (id: string, address: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}:1' AS home_id, '${id}' AS source, 'https://${id}' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, 'condo' AS property_type, '${address}' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 200000 AS price_usd, 'list' AS price_kind`);
  await listing("a", "4633 Douglas"); await listing("b", "4633 Douglas Street");
  await listing("c", "7 Elm"); await listing("d", "7 Elm Street"); await listing("e", "7 Elm Avenue");
  const found = await load.search({ city: "Testville", state: "TX", looking_to: "buy" }, {}, 10);
  expect(found.homes.map((h) => h.listed_on.map((l) => l.source))).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
  expect(await load.query(`SELECT street_key('12 County Road 189') = street_key('12 CR 189') AND street_key('5 First Street') = street_key('5 1st St') AND street_key('9 Saint Marks Pl') = street_key('9 St. Marks Place') AS same`)).toEqual([{ same: true }]);
});

test("a home can be asked for by a range and by its street: exactly three bedrooms, built in the 1960s, about 1,500 sq ft, on Elm", async () => {
  const load = new Homes(await database()), listing = (id: string, address: string, bedrooms: number, sqft: number, year: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}:1' AS home_id, '${id}' AS source,
    'https://${id}' AS source_url, now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, 'single-family' AS property_type, '${address}' AS address, 'Spanville' AS city, 'TX' AS state, '00002' AS zip_code,
    200000 AS price_usd, 'list' AS price_kind, ${bedrooms} AS bedrooms, ${sqft} AS sqft, ${year} AS year_built`);
  await listing("a", "1 Elm Street", 3, 1500, 1964); await listing("b", "2 Elm St", 4, 1500, 1964); await listing("c", "3 Elm St", 3, 2400, 1964);
  await listing("d", "4 Elm St", 3, 1500, 1988); await listing("e", "5 Oak Ave", 3, 1500, 1964);
  const ask = (must_have: object) => load.search({ city: "Spanville", state: "TX", looking_to: "buy" }, { must_have }, 10).then((found) => found.homes.map((h) => h.address));
  expect(await ask({ min_bedrooms: 3, max_bedrooms: 3, min_sqft: 1300, max_sqft: 1700, min_year_built: 1960, max_year_built: 1969 })).toEqual(["1 Elm Street", "5 Oak Ave"]);
  expect(await ask({ street: "elm st", max_bedrooms: 3, max_sqft: 1700, max_year_built: 1969 })).toEqual(["1 Elm Street"]);
});

test("a street is its whole name and house number, 'no pets' is not pets allowed, and a state alone is refused", async () => {
  const load = new Homes(await database()), listing = (id: string, address: string, features: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}:1' AS home_id, '${id}' AS source,
    'https://${id}' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '${address}' AS address, 'Phraseville' AS city, 'TX' AS state, '00003' AS zip_code,
    1500 AS price_usd, 'rent_monthly' AS price_kind, ['${features}'] AS features`);
  await listing("a", "400 Elm Street", "No pets allowed"); await listing("b", "1400 Elm St", "Pets allowed"); await listing("c", "12 Elmwood Ave", "Pool");
  const ask = (must_have: object) => load.search({ city: "Phraseville", state: "TX", looking_to: "rent" }, { must_have }, 10).then((found) => found.homes.filter((h) => h.criteria.every((c) => c.result === "met")).map((h) => h.address));
  expect(await ask({ street: "400 Elm" })).toEqual(["400 Elm Street"]);
  expect((await ask({ street: "Elm" })).toSorted((a, b) => a!.localeCompare(b!))).toEqual(["1400 Elm St", "400 Elm Street"]);
  expect(Object.values((await load.query("SELECT plain_text('307 &amp;amp;amp; 311 East 31st') AS name"))[0]!)).toEqual(["307 & 311 East 31st"]);
  // a line that names a feature without meaning the home has it
  const has = async (feature: string, line: string) => (await load.query("SELECT list_contains(features_named(?), ?) AS met", [line, feature]))[0]!.met;
  expect(await Promise.all([has("pool", "Pool Table"), has("pool", "Swimming pool"), has("in_unit_laundry", "Washer and dryer in building"), has("in_unit_laundry", "Washer and dryer in unit"),
    has("garage", "Garage: None"), has("garage", "2-car garage"), has("pets_allowed", "Dogs allowed: no"), has("pets_allowed", "Dogs allowed")])).toEqual([false, true, false, true, false, true, false, true]);
  // a home record's own words for a basement and for water at the door, and lines that only sound like them
  expect(await Promise.all([has("basement", "Basement"), has("basement", "Finished walk-out basement"), has("basement", "Basement: None"), has("waterfront", "Waterfront"), has("waterfront", "Lakefront lot"),
    has("waterfront", "Waterfront: No"), has("waterfront", "Storefront below"), has("waterfront", "Water included")])).toEqual([true, true, false, true, true, false, false, false]);
  // which animal: a line that names it says so, "pet friendly" does not, and neither does a refusal
  expect(await Promise.all([has("dogs_allowed", "Dogs allowed"), has("dogs_allowed", "Dog park"), has("dogs_allowed", "Pet friendly"), has("dogs_allowed", "No dogs allowed"), has("cats_allowed", "Cat friendly"),
    has("cats_allowed", "Cats Allowed: No"), has("cats_allowed", "Dogs allowed"), has("pets_allowed", "Cats allowed"), has("dogs_allowed", "Dog Rent: $30 a month"), has("dogs_allowed", "Dog Fee: N/A")]))
    .toEqual([true, true, false, false, true, false, false, true, true, false]);
  expect(wantsShape.must_have.safeParse({ min_bedrooms: 2, max_bedrooms: 100000 }).success).toBe(false);
  // Rentable's lists stop at four bedrooms: never more than three of them are asked for, and "3 or more" says what is left out
  expect(await load.query(`SELECT len(rentable_asks(site_filters(NULL, NULL, NULL, 2, 100000, NULL)))::INTEGER AS lists,
    (SELECT list(DISTINCT leaves_out) FROM site_pages([{'city': 'Austin', 'state': 'TX', 'kind': 'rent', 'page': 1, 'filters': '{"min_bedrooms": 3}', 'source': NULL}]) WHERE source = 'rentable') AS warning`))
    .toEqual([{ lists: 3, warning: ["homes with 5 or more bedrooms"] }]);
  // asked by ZIP code, or for one bedroom and up, the page has every size: nothing is left out
  expect(await load.query(`SELECT rentable_leaves_out(site_filters('78704', NULL, NULL, 3, NULL, NULL)) AS by_zip, rentable_leaves_out(site_filters(NULL, NULL, NULL, 1, NULL, NULL)) AS whole_city`)).toEqual([{ by_zip: null, whole_city: null }]);
  expect(Object.values((await load.query("SELECT on_street(street_key('350 5th Avenue'), street_key('5th Avenue')) AS a, on_street(street_key('12 E 5th Ave'), street_key('Fifth Ave')) AS b, on_street(street_key('350 6th Avenue'), street_key('5th Avenue')) AS c"))[0]!)).toEqual([true, true, false]);
  expect(Object.values((await load.query("SELECT street_key('13021 N Highway 183 #205') AS a, street_key('13021 N Highway 95 #205') AS b, on_street(street_key('13021 N Highway 183 #205'), street_key('Highway 183')) AS c"))[0]!))
    .toEqual(["13021 183 hwy n 205", "13021 95 hwy n 205", true]);
  expect(await ask({ features: ["pets_allowed"] })).toEqual(["1400 Elm St"]);
  await expect(load.search({ state: "TX", looking_to: "rent" }, {}, 10)).rejects.toThrow("Name a city or a ZIP code");
  expect(await load.query(`SELECT street_key('34 14th St') <> street_key('341 4th St') AS apart, street_key('120 Broadway') <> street_key('120 Broad') AS two`)).toEqual([{ apart: true, two: true }]);
});

test("a phone number or an email after a line break is taken out, and the facts stay readable", async () => {
  const [row] = await homes.query<{ facts: string }>(`SELECT without_contacts('{"description":"Call\\n512-555-0188 or\\nsam@example.com today","beds":2}'::JSON)::VARCHAR AS facts`);
  expect(JSON.parse(row!.facts)).toEqual({ description: "Call\n or\n today", beds: 2 });
});

test("a home is measured to a school of the size asked for, not to the nearest school of any size", async () => {
  const load = new Homes(await database());
  await load.query(`CREATE OR REPLACE VIEW static_points AS SELECT 'TX' AS state, tile_x(-97) AS x, tile_y(latitude) AS y, 'school' AS kind, name, 'public, high' AS detail, latitude, -97.0 AS longitude, students
    FROM (VALUES ('Small High', 30.001, 200), ('Big High', 30.01, 1100)) t(name, latitude, students)`);
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 's:1' AS home_id, 's' AS source, 'https://s' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level,
    '1 Size St' AS address, 'Sizeville' AS city, 'TX' AS state, '00004' AS zip_code, 30.0 AS latitude, -97.0 AS longitude, 1500 AS price_usd, 'rent_monthly' AS price_kind`);
  const ask = (school: object) => load.search({ city: "Sizeville", state: "TX", looking_to: "rent" }, { nearby: [{ kind: "school", max_miles: 2, ...school }] }, 5).then((found) => found.homes[0]!.criteria[0]);
  expect(await ask({})).toMatchObject({ result: "met", detail: "Small High, 0.07 mi" });
  expect(await ask({ min_students: 800, max_students: 1200 })).toMatchObject({ ask: expect.stringContaining("800 to 1200 students"), result: "met", detail: "Big High, 0.69 mi" });
});

test("a rent that looks like one bedroom's is kept, says so, and does not meet a budget", async () => {
  const load = new Homes(await database());
  await load.query("INSERT INTO zip_rents BY NAME SELECT '00005' AS zip_code, 1500 AS rent, 300000 AS home_value");
  const listing = (id: string, bedrooms: number, price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'rentable' AS source, 'https://r/${id}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'building' AS listing_level, '${id.split("#")[0]} Campus St' AS address, 'Rentville' AS city, 'TX' AS state, '00005' AS zip_code, ${bedrooms} AS bedrooms, ${price} AS price_usd, 'rent_monthly' AS price_kind`);
  await listing("10#4", 4, 650); await listing("20#2", 2, 1400); await listing("30#1", 1, 1300); await listing("30#3", 3, 1150); await listing("40#1", 1, 600);
  const found = await load.search({ city: "Rentville", state: "TX", looking_to: "rent" }, { must_have: { max_price_usd: 1450 } }, 10);
  const said = Object.fromEntries(found.homes.map((h) => [h.home_id, [h.price_note, h.criteria[0]!.result]]));
  expect(said["10#4"]).toEqual(["may be the rent for one bedroom: $650 for 4 bedrooms, where $1500 is typical for a home", "not_known"]);
  // the three-bedroom shares its building's row with the one-bedroom, which is shown; asked for by itself it says the same
  expect((await load.byIds(["30#3"]))[0]!.price_note).toBe("may be the rent for one bedroom: $1150 for 3 bedrooms, less than a smaller home in the same building ($1300)");
  const cheap = found.homes.find((h) => h.home_id === "10#4")!;
  expect([words.doubtShort(cheap), words.unsure(cheap.criteria[0]!, cheap), words.fit(cheap).telling]).toEqual(["May be the rent for one bedroom", "May be the rent for one bedroom.", []]); // said once on a row, beside the price
  expect(words.doubt(cheap)).toContain("where $1,500 is typical");
  expect(similar(cheap).wants.must_have).not.toHaveProperty("max_price_usd");
  expect(said["20#2"]).toEqual([null, "met"]);
  expect(said["40#1"]).toEqual([null, "met"]); // a cheap one-bedroom is just cheap
  // with no budget the cheapest would lead, and the cheapest are the doubtful ones: they come after the rest
  const all = (await load.search({ city: "Rentville", state: "TX", looking_to: "rent" }, {}, 10)).homes;
  expect(all.map((h) => h.price_note !== null)).toEqual([...all.filter((h) => !h.price_note).map(() => false), ...all.filter((h) => h.price_note).map(() => true)]);
  expect(all.at(-1)!.home_id).toBe("10#4");
  // over the budget is over it, whatever the note says: if one bedroom alone costs more, the home does too
  const tight = await load.search({ city: "Rentville", state: "TX", looking_to: "rent" }, { must_have: { max_price_usd: 600 } }, 10);
  expect(tight.homes.map((h) => h.home_id)).toEqual(["40#1"]);
  // for sale at a twentieth of what homes there are worth: kept, said, and never first
  const sale = (id: string, price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'xome' AS source, 'https://x/${id}' AS source_url, now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level,
    '${id} Sale St' AS address, 'Rentville' AS city, 'TX' AS state, '00005' AS zip_code, 4 AS bedrooms, 'single-family' AS property_type, ${price} AS price_usd, 'list' AS price_kind`);
  await sale("61", 15000); await sale("62", 280000); await sale("63", 45000);
  const buying = (await load.search({ city: "Rentville", state: "TX", looking_to: "buy" }, { must_have: { max_price_usd: 450000 } }, 10)).homes;
  expect(buying.map((h) => [h.home_id, h.price_note])).toEqual([["62", null], ["63", null], ["61", "may not be the asking price: $15000, where $300000 is typical for a home"]]);
  // with no ZIP code, the city's fair rent is used: Austin's for three bedrooms is well over $1,218
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '50#3' AS home_id, 'rentable' AS source, 'https://r/50' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'building' AS listing_level,
    '50 Nowhere St' AS address, 'Austin' AS city, 'TX' AS state, 3 AS bedrooms, 609 AS price_usd, 'rent_monthly' AS price_kind`);
  expect((await load.byIds(["50#3"]))[0]!.price_note).toMatch(/^may be for a room, or for people under an income limit: \$609 for 3 bedrooms, where \$\d{4} is a fair rent/);
});

// Review of 2026-12-22, item 2: "$475 to $600, 1 to 2 bed" led a list of two-bedrooms and its budget was called met.
test("a rent under half the fair rent for its size is doubted, and one that is only cheap is not", async () => {
  const load = new Homes(await database());
  await load.query("INSERT INTO zip_rents BY NAME SELECT '00006' AS zip_code, 1600 AS rent, 300000 AS home_value, [1200, 1520, 1800, 2280, 2680]::DOUBLE[] AS fair");
  const listing = (id: string, level: string, bedrooms: number, most: number | null, price: number, top: number | null) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'rentable' AS source,
    'https://r/${id}' AS source_url, now() AS fetched_at, 'for_rent' AS status, '${level}' AS listing_level, '${id} Fair St' AS address, 'Fairrentville' AS city, 'TX' AS state, '00006' AS zip_code,
    ${bedrooms} AS bedrooms, ${most}::DOUBLE AS bedrooms_max, ${price} AS price_usd, ${top}::INTEGER AS price_max_usd, 'rent_monthly' AS price_kind`);
  await listing("10", "building", 1, 2, 475, 600); await listing("20", "unit", 2, null, 1600, null); await listing("30", "unit", 0, null, 900, null); await listing("70", "building", 1, 2, 800, 1500);
  const where = { city: "Fairrentville", state: "TX", looking_to: "rent" } as const;
  const found = await load.search(where, { must_have: { max_price_usd: 1800, min_bedrooms: 2 } }, 10);
  const budget = Object.fromEntries(found.homes.map((h) => [h.home_id, [h.price_note, h.criteria[0]!.result]]));
  expect(budget["10"]).toEqual(["may be for a room, or for people under an income limit: $475 for 1 bedroom, where $1520 is a fair rent", "not_known"]);
  expect(budget["20"]).toEqual([null, "met"]);
  // from $800 is a fair price for the building's one-bedrooms, and says nothing of the two-bedrooms asked for
  expect(budget["70"]).toEqual([null, "not_known"]);
  expect(found.homes.map((h) => h.home_id)).toEqual(["20", "70", "10"]);
  const cheap = found.homes.find((h) => h.home_id === "10")!;
  expect(words.doubtShort(cheap)).toBe("May be for a room, or for people under an income limit");
  // a studio at three quarters of the fair rent for a studio is just cheap
  const studios = await load.search(where, { must_have: { max_price_usd: 1000 } }, 10);
  expect(studios.homes.find((h) => h.home_id === "30")).toMatchObject({ price_note: null, criteria: [{ result: "met" }] });
});

// Review of 2026-12-22, item 3: with no place to be near, the lowest price decided the order, so the least believable homes led.
test("homes that fit alike come by how much is known and how near the typical price they are, unless a sort is asked for", async () => {
  const load = new Homes(await database());
  await load.query("INSERT INTO zip_rents BY NAME SELECT '00007' AS zip_code, 1600 AS rent, 400000 AS home_value, [1200, 1520, 1800, 2280, 2680]::DOUBLE[] AS fair");
  const home = (id: string, kind: "rent" | "sale", price: number, more: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${kind}${id}' AS home_id, '${kind === "rent" ? "rentable" : "xome"}' AS source,
    'https://o/${kind}${id}' AS source_url, now() AS fetched_at, '${kind === "rent" ? "for_rent" : "for_sale"}' AS status, 'unit' AS listing_level, '${id} ${kind === "rent" ? "Order" : "Sale"} St' AS address, 'Orderville' AS city, 'TX' AS state,
    '00007' AS zip_code, ${price} AS price_usd, '${kind === "rent" ? "rent_monthly" : "list"}' AS price_kind, ${more}`);
  const placed = "30.0 AS latitude, -97.0 AS longitude", photo = "'https://o/p.jpg' AS photo_url";
  // for rent, two bedrooms, fair rent $1,800: 1 near it with everything known; 2 the same but dearer by a step; 3 cheap; 4 near it with no photo;
  // 5 near it with neither photo nor place; 6 a range of sizes; 7 with no size; 8 under half the fair rent
  await home("1", "rent", 1750, `2 AS bedrooms, ${placed}, ${photo}`); await home("2", "rent", 2100, `2 AS bedrooms, ${placed}, ${photo}`); await home("3", "rent", 1100, `2 AS bedrooms, ${placed}, ${photo}`);
  await home("4", "rent", 1790, `2 AS bedrooms, ${placed}`); await home("5", "rent", 1800, "2 AS bedrooms"); await home("6", "rent", 1700, `1 AS bedrooms, 3::DOUBLE AS bedrooms_max, ${placed}, ${photo}`);
  await home("7", "rent", 1650, `${placed}, ${photo}`); await home("8", "rent", 700, `2 AS bedrooms, ${placed}, ${photo}`);
  const rent = { city: "Orderville", state: "TX", looking_to: "rent" } as const, ids = async (where: typeof rent | typeof buy, wants: Wants) => (await load.search(where, wants, 10)).homes.map((h) => h.home_id.slice(-1)).join("");
  expect(await ids(rent, {})).toBe("12346758");
  expect(await ids(rent, { sort: "lowest_price" })).toBe("37614528"); // the order before: the price alone, the doubted one last
  // for sale, where $400,000 is typical: the same eight, at a thousand times the rent, and 8 at a twentieth of the typical price
  for (const [id, price, more] of [["1", 390, `3 AS bedrooms, ${placed}, ${photo}`], ["2", 520, `3 AS bedrooms, ${placed}, ${photo}`], ["3", 240, `3 AS bedrooms, ${placed}, ${photo}`], ["4", 395, `3 AS bedrooms, ${placed}`], ["5", 400, "3 AS bedrooms"],
    ["6", 380, `1 AS bedrooms, 3::DOUBLE AS bedrooms_max, ${placed}, ${photo}`], ["7", 600, `3 AS bedrooms, ${placed}, ${photo}`], ["8", 20, `3 AS bedrooms, ${placed}, ${photo}`]] as const) await home(id, "sale", price * 1000, more);
  const buy = { city: "Orderville", state: "TX", looking_to: "buy" } as const;
  expect(await ids(buy, {})).toBe("12734658");
  expect(await ids(buy, { sort: "lowest_price" })).toBe("36145278");
});

test("what is outside a door comes from the map, nearest first, and is said in a sentence", async () => {
  const at = (home_id: string, latitude: number | null, longitude: number | null) => ({ home_id, latitude, longitude }) as Home;
  const found = await walks(await openPlaces(), [at("austin", 30.2652, -97.729), at("sea", 40, -50), at("unplaced", null, null)]);
  expect(Object.keys(found)).toEqual(["austin"]); // nothing within a mile at sea
  const steps = found.austin!;
  expect(steps.length).toBeLessThanOrEqual(9);
  expect(steps.map((s) => s.miles)).toEqual(steps.map((s) => s.miles).toSorted((a, b) => a - b));
  expect(steps).toContainEqual(expect.objectContaining({ kind: "train_station", name: "Plaza Saltillo Station", miles: 0.22, latitude: expect.closeTo(30.263, 2) }));
  expect(new Set(steps.map((s) => s.kind)).size).toBe(steps.length); // one of each kind
  expect(await walks(undefined, [at("austin", 30.2652, -97.729)])).toEqual({});

  const step = (kind: string, miles: number) => ({ kind, name: null, miles });
  expect(words.outside([step("restaurant", 0), step("park", 0.15), step("train_station", 0.22), step("grocery", 0.29)])).toBe("A restaurant and a park around the corner, a train within a quarter mile.");
  expect(words.outside([step("grocery", 0.8)])).toBe("Not much on foot: the nearest is groceries, within a mile.");
  expect(words.outside([])).toBe("");
});

test("each thing asked comes with the search that is left without it, wishes too", () => {
  const asked = { must_have: { min_bedrooms: 2, features: ["pets_allowed", "garage"] }, nice_to_have: { features: ["garage"] }, nearby: [{ kind: "park", max_miles: 1 }], other_wishes: ["quiet"] } as Wants;
  const left = Object.fromEntries(needsOf(asked).map((n) => [`${n.must_have ? "must" : "nice"} ${n.ask}`, n.wants]));
  expect(Object.keys(left)).toHaveLength(6);
  expect(left["must garage"]).toEqual({ ...asked, must_have: { min_bedrooms: 2, features: ["pets_allowed"] } });
  expect(left["nice garage"]).toEqual({ ...asked, nice_to_have: {} });
  expect(left["nice quiet"]).toEqual({ ...asked, other_wishes: [] });
});

test("an open home gets what only its own listing says: photos, days on the market, a tour", async () => {
  const load = new Homes(await database());
  await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, concat(source, ':', url) AS home_id, source, concat('https://', url) AS source_url, now() AS fetched_at, photo_url, facts::JSON::VARIANT AS facts FROM (VALUES
    ('apartmentlist', 'a', 'https://cdn.example/web/1f.jpg', '{"listing":{"all_photos":[{"id":"1f"},{"id":"2e"},{"id":"../x"}]}}'),
    ('rentable', 'r', 'https://img.example/r.webp', '{"texts":["22","Deal"]}'), ('rentable', 'r0', NULL, '{"texts":["$3,000"]}'),
    ('coldwellbanker', 'c', NULL, '{"daysOnMarket":71,"virtualTour":"https://tour.example/1","threeDTour":"javascript:alert(1)"}'), ('rentable', 'own', 'https://img.example/card.webp', '{"texts":["3"]}')) t(source, url, photo_url, facts)`);
  await load.query(`INSERT INTO details BY NAME SELECT 'https://own' AS source_url, 'rentable' AS source, now() AS read_at, '{"photos":["https://img.example/1.jpg","https://img.example/2.jpg","http://img.example/3.jpg"]}'::JSON::VARIANT AS facts`);
  const none = { photos: null, photos_there: null, days_listed: null, tour: null }, homes = ["a", "r", "r0", "c", "own", "unknown"].map((url) => ({ listed_on: [{ url: `https://${url}` }] })) as Parameters<Homes["told"]>[0];
  expect(await load.told(homes)).toEqual({
    "https://a": { ...none, photos: ["https://cdn.example/web/1f.jpg", "https://cdn.example/web/2e.jpg"] },
    "https://r": { ...none, photos_there: 22 }, "https://r0": none, "https://c": { ...none, days_listed: 71, tour: "https://tour.example/1" },
    "https://own": { ...none, photos: ["https://img.example/1.jpg", "https://img.example/2.jpg"], photos_there: 3 },
  });
});

// Review of 2026-12-22, item 15: the map knows what owners pay in tax, insurance and power in most ZIP codes, and none of it reached a home.
test("a home for sale says what owning it typically costs each month, names what is not known, and a rental says nothing", async () => {
  const load = new Homes(await database());
  // 00008: tax of $4,800 a year on a $400,000 home (1.2 percent), insurance $1,800 a year, power $150 a month. 00009: the tax bill is past what is counted, and no power bill.
  await load.query("INSERT INTO zip_rents BY NAME SELECT '00008' AS zip_code, 1600 AS rent, 400000 AS home_value, {'tax_rate': 0.012, 'insurance': 1800, 'power': 150} AS owning");
  await load.query("INSERT INTO zip_rents BY NAME SELECT '00009' AS zip_code, 1600 AS rent, 400000 AS home_value, {'tax_rate': NULL, 'insurance': 2400, 'power': NULL} AS owning");
  const home = (id: string, zip_code: string, status: "for_rent" | "for_sale", price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'cost${id}' AS home_id, '${status === "for_rent" ? "rentable" : "xome"}' AS source,
    'https://o/cost${id}' AS source_url, now() AS fetched_at, '${status}' AS status, 'unit' AS listing_level, '${id} Cost St' AS address, 'Costville' AS city, 'TX' AS state, '${zip_code}' AS zip_code, ${price} AS price_usd,
    '${status === "for_rent" ? "rent_monthly" : "list"}' AS price_kind, 3 AS bedrooms`);
  await home("1", "00008", "for_sale", 500000); await home("2", "00009", "for_sale", 500000); await home("3", "00008", "for_rent", 2000); await home("4", "00010", "for_sale", 500000);
  const sale = (await load.search({ city: "Costville", state: "TX", looking_to: "buy" }, {}, 10)).homes, by = (id: string, homes: Home[]) => homes.find((h) => h.home_id === `cost${id}`)!;
  // 1.2 percent of $500,000 is $6,000 a year: $500 a month, with $150 of insurance and $150 of power
  expect(by("1", sale).monthly_costs).toEqual({ property_tax_usd: 500, home_insurance_usd: 150, electricity_usd: 150 });
  expect(words.costs(by("1", sale))).toBe("About $800 a month in property tax, insurance and electricity, as is typical there, before any mortgage");
  // Its own page says $13,200 of tax a year: $1,100 a month takes the place of the area's $500.
  expect(words.costs({ ...by("1", sale), sale: { tax_usd_year: 13200 } as Home["sale"] })).toBe("About $1,400 a month in property tax, insurance and electricity, with its own tax and the rest as is typical there, before any mortgage");
  expect(words.monthly({ ...by("1", sale), sale: { tax_usd_year: 13200 } as Home["sale"] })).toBeCloseTo(1400);
  // The open home's own sum: $400,000 at 7.15% over 30 years is $2,701.63, by any loan table. The same as work_out_costs gives.
  const month = words.byTheMonth(by("1", sale), 0.2, 7.15)!;
  expect([Math.round(month.parts[0]!.usd!), Math.round(month.total), month.whole, month.cash]).toEqual([2702, 3352, true, 115_000]);
  expect(words.byTheMonth(by("2", sale), 0.2, 7.15)!.whole).toBe(false); // no tax known: said to be at least that
  expect(words.byTheMonth({ ...by("1", sale), property_type: "condo" }, 0.2, 7.15)!.parts.at(-1)).toEqual({ name: "HOA fee", usd: null }); // a condo nearly always has one
  const sized = [1000, 1250, 2000, 2500, 5000].map((sqft) => ({ ...by("1", sale), sqft }));
  expect(words.sheet(sized[0]!, sized)[0]).toEqual({ name: "Price per sq ft", text: "$500", note: "100% over the middle of this list" });
  expect(words.sheet(sized[2]!, sized)[0]!.note).toBe("about the middle of this list");
  expect(words.sheet(sized[0]!, sized.slice(0, 3))[0]!.note).toBeUndefined(); // three homes have no middle worth naming
  expect(by("2", sale).monthly_costs).toEqual({ property_tax_usd: null, home_insurance_usd: 200, electricity_usd: null });
  expect(words.costs(by("2", sale))).toBe("About $200 a month in insurance, as is typical there (property tax and electricity not known), before any mortgage");
  expect(by("4", sale).monthly_costs).toBeNull(); // a ZIP code the map has no figures for
  expect(words.costs(by("4", sale))).toBe("");
  const rent = (await load.search({ city: "Costville", state: "TX", looking_to: "rent" }, {}, 10)).homes;
  expect(by("3", rent).monthly_costs).toBeNull();
  // for someone buying to let: the fair rent for three bedrooms there, and a year of it against the price
  await load.query("UPDATE zip_rents SET fair = [1000, 1200, 1500, 2000, 2400]::DOUBLE[] WHERE zip_code = '00008'");
  await home("5", "00008", "for_sale", 300000); await home("6", "00008", "for_sale", 100000);
  await load.query("UPDATE listings SET property_type = 'multi-family' WHERE home_id = 'cost6'"); // its bedrooms are the whole building's
  const let_ = (await load.search({ city: "Costville", state: "TX", looking_to: "buy" }, { sort: "highest_yield" }, 10)).homes;
  expect(by("1", let_).as_rental).toEqual({ fair_rent_usd: 2000, yield_percent: 4.8 });
  expect(words.letting(by("1", let_))).toBe("A home this size rents for about $2,000 a month there with utilities (HUD's fair rent for the area, not this home's): 4.8% of the price a year, before costs");
  expect(by("2", let_).as_rental).toBeNull(); // no fair rent on file for its ZIP code
  expect(let_[0]!.home_id).toBe("cost5"); // 8% a year: the highest yield first
  expect(by("3", rent).as_rental).toBeNull();
  expect(by("6", let_).as_rental).toBeNull();
  // opened by id, the same figures
  expect((await load.byIds(["cost1"]))[0]!.monthly_costs).toEqual({ property_tax_usd: 500, home_insurance_usd: 150, electricity_usd: 150 });
});

test("a place is read the way people write it", () => {
  expect(["Boise, ID", "boise idaho", "Kansas City, MO", "New York, New York", "Charleston West Virginia", "83702", "Boise, ID 83702-1234"].map((t) => placeIn(t))).toEqual([
    { city: "Boise", state: "ID" }, { city: "boise", state: "ID" }, { city: "Kansas City", state: "MO" }, { city: "New York", state: "NY" }, { city: "Charleston", state: "WV" }, { zip_code: "83702", state: "US" }, { zip_code: "83702", state: "US" }]);
  // A town with a state's name in it is not cut in two; with a comma, or a real town before the state, it still is.
  expect([placeIn("Port Washington"), placeIn("Port Washington", "NY"), placeIn("Fort Washington, MD"), placeIn("Port Angeles Washington"), placeIn("Newport, Oregon"), placeIn("Mount Vernon Washington"), placeIn("West Texas"), placeIn("North SC"), placeIn("Port WA")])
    .toEqual([null, { city: "Port Washington", state: "NY" }, { city: "Fort Washington", state: "MD" }, { city: "Port Angeles", state: "WA" }, { city: "Newport", state: "OR" }, { city: "Mount Vernon", state: "WA" }, { city: "West", state: "TX" }, { city: "North", state: "SC" }, { city: "Port", state: "WA" }]);
  expect([placeIn("Round Rock", "TX"), placeIn("Round Rock"), placeIn("12 Main", "TX"), placeIn("")]).toEqual([{ city: "Round Rock", state: "TX" }, null, null, null]);
});

test("the last eight searches are remembered, each once, whatever order it was asked in", () => {
  forget();
  const ask = (n: number) => ({ search: { city: "Austin", state: "TX" }, wants: { must_have: { min_bedrooms: n, max_price_usd: 2000 } }, title: "t", about: "", at: n });
  for (let n = 1; n <= 10; n++) remember(ask(n));
  remember({ ...ask(5), wants: { must_have: { max_price_usd: 2000, min_bedrooms: 5 } } });
  expect(past().map((p) => p.at)).toEqual([5, 10, 9, 8, 7, 6, 4, 3]);
});

// Submission review of 2026-12-23: Raleigh's twelve best homes to buy all came from one ZIP code, within $5,000 of each other, because
// its typical price happened to be what was asked for. 921 homes fit.
test("homes that are as good as each other take turns by ZIP code, the best of each first; cheapest first stays cheapest first", async () => {
  const load = new Homes(await database());
  await load.query("INSERT INTO zip_rents BY NAME SELECT unnest(['00011', '00012', '00013']) AS zip_code, 1600 AS rent, unnest([300000, 400000, 500000]) AS home_value");
  const home = (id: string, zip_code: string, price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'turn${id}' AS home_id, 'xome' AS source, 'https://o/turn${id}' AS source_url, now() AS fetched_at,
    'for_sale' AS status, 'unit' AS listing_level, '${id} Turn St' AS address, 'Turnville' AS city, 'TX' AS state, '${zip_code}' AS zip_code, ${price} AS price_usd, 'list' AS price_kind, 3 AS bedrooms`);
  // five in 00011 at what is typical there; two in each of the others, further from what is typical there
  for (const [id, price] of [["1", 300000], ["2", 301000], ["3", 302000], ["4", 303000], ["5", 304000]] as const) await home(id, "00011", price);
  await home("6", "00012", 330000); await home("7", "00012", 340000); await home("8", "00013", 380000); await home("9", "00013", 390000);
  const where = { city: "Turnville", state: "TX", looking_to: "buy" } as const, zips = (homes: Home[]) => homes.map((h) => h.zip_code);
  const best = (await load.search(where, {}, 6)).homes;
  expect(zips(best)).toEqual(["00011", "00012", "00013", "00011", "00012", "00013"]);
  expect(best.map((h) => h.home_id)).toEqual(["turn1", "turn6", "turn9", "turn2", "turn7", "turn8"]); // within a ZIP code, nearest to what is typical there: $390,000 before $380,000 where $500,000 is
  expect((await load.search(where, { sort: "lowest_price" }, 6)).homes.map((h) => h.price_usd)).toEqual([300000, 301000, 302000, 303000, 304000, 330000]);
});

// Submission review of 2026-12-23: Nashville's rentals led with "4 bedrooms at $950", counted as within budget. None had a ZIP code yet,
// so there was no fair rent to hold it against.
test("a rental whose ZIP code is not known yet is held against its city's fair rent", async () => {
  const load = new Homes(await database());
  await load.query("INSERT INTO city_rents BY NAME SELECT 'fairville' AS city_key, 'TX' AS state, 1500 AS rent, [1100, 1300, 1600, 2000, 2300]::DOUBLE[] AS fair");
  const listing = (id: string, bedrooms: number, price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'fair${id}' AS home_id, 'rentable' AS source, 'https://r/fair${id}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'unit' AS listing_level, '${id} Fair St' AS address, 'Fairville' AS city, 'TX' AS state, ${bedrooms} AS bedrooms, ${price} AS price_usd, 'rent_monthly' AS price_kind`);
  await listing("1", 4, 950); await listing("2", 1, 1200);
  const found = (await load.search({ city: "Fairville", state: "TX", looking_to: "rent" }, { must_have: { max_price_usd: 2200 } }, 10)).homes;
  expect(found.map((h) => [h.home_id, h.price_note, h.criteria[0]!.result])).toEqual([["fair2", null, "met"],
    ["fair1", "may be for a room, or for people under an income limit: $950 for 4 bedrooms, where $2300 is a fair rent", "not_known"]]);
});

// Live, 2026-12-23: Little Rock's 72204 has ten homes on Coldwell Banker whose address is "Address Withheld By Seller", and they came out as one.
test("homes whose seller hides the address stay apart, and have no address rather than the site's words for that", async () => {
  const load = new Homes(await database());
  const home = (id: string, source: string, address: string, price: number) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${source}:hid${id}' AS home_id, '${source}' AS source, 'https://o/hid${id}' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, '${address}' AS address, 'Hideville' AS city, 'TX' AS state, '00021' AS zip_code, ${price} AS price_usd, 'list' AS price_kind, 3 AS bedrooms`);
  await home("1", "coldwellbanker", "Address Withheld By Seller", 200000); await home("2", "coldwellbanker", "Address Withheld By Seller", 210000);
  await home("3", "xome", "Address not provided", 220000); await home("4", "xome", "Address Not Available", 230000);
  const found = await load.search({ city: "Hideville", state: "TX", looking_to: "buy" }, { sort: "lowest_price" }, 10);
  expect(found.homes.map((h) => [h.price_usd, h.address])).toEqual([[200000, null], [210000, null], [220000, null], [230000, null]]);
  expect(found.total_matches).toBe(4);
});

// Seen on the live server, 2026-12-23: a home read from two sites was "1742 Westland", with its heating twice and two tax bills a dollar apart.
test("a home two sites list has its fullest address, and each thing said of it once", async () => {
  const load = new Homes(await database());
  const home = (source: string, address: string, said: string[]) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${source}:w1' AS home_id, '${source}' AS source, 'https://${source}/w1' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, '${address}' AS address, 'Twiceville' AS city, 'TX' AS state, '00022' AS zip_code, 300000 AS price_usd, 'list' AS price_kind, 3 AS bedrooms,
    ${JSON.stringify(said).replaceAll('"', "'")} AS features`);
  await home("coldwellbanker", "1742 Westland", ["Heating: Forced Air", "Property Tax: $2,541", "Roof: Shingle"]);
  await home("xome", "1742 N Westland Dr", ["Heating: Forced Air, Natural Gas", "Property Tax: $2,542", "View: Mountain"]);
  const found = await load.search({ city: "Twiceville", state: "TX", looking_to: "buy" }, {}, 10);
  expect(found.homes.map((h) => [h.address, h.listed_on.length, h.features])).toEqual([["1742 N Westland Dr", 2,
    ["Heating: Forced Air, Natural Gas", "Property Tax: $2,542", "Roof: Shingle", "View: Mountain"]]]);
  const [opened] = await load.byIds([found.homes[0]!.home_id]);
  expect(opened!.features).toEqual(found.homes[0]!.features);
});

// In ChatGPT, 2026-12-23: "best return" in Indianapolis led with a vacant lot shown as "4 bed, 1,527 sq ft", and in Cleveland with a
// $15,000 house at "85.6%".
test("land is not a home, and a price a year's fair rent is over a quarter of is doubted and comes after the rest", async () => {
  const load = new Homes(await database());
  await load.query("CREATE OR REPLACE TABLE zip_rents AS SELECT * REPLACE ('00023' AS zip_code) FROM zip_rents LIMIT 1");
  const rent = (await load.query<{ rent: number }>("SELECT fair_rent(fair, 3)::INTEGER AS rent FROM zip_rents"))[0]!.rent;
  const home = (id: string, price: number, type: string) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'xome:r${id}' AS home_id, 'xome' AS source, 'https://o/r${id}' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, '${id} Rent Rd' AS address, 'Yieldville' AS city, 'TX' AS state, '00023' AS zip_code, ${price} AS price_usd, 'list' AS price_kind,
    3 AS bedrooms, '${type}' AS property_type`);
  await home("1", rent * 12 * 2, "single-family"); await home("2", rent * 12 * 20, "single-family"); await home("3", rent * 12 * 10, "single-family"); await home("4", rent * 12 * 2, "land");
  const found = await load.search({ city: "Yieldville", state: "TX", looking_to: "buy" }, { sort: "highest_yield" }, 10);
  expect(found.homes.map((h) => [h.home_id, h.as_rental?.yield_percent ?? null, h.price_note?.slice(0, 40) ?? null])).toEqual([
    ["xome:r3", 10, null], ["xome:r2", 5, null], ["xome:r1", null, "priced far below what it could rent for:"]]);
  expect(found.homes[2]!.price_note).toBe(`priced far below what it could rent for: $${rent * 24}, where a fair rent for its size is $${rent} a month. It may need major repairs, or not be what it seems`);
});

// Mended 2027-01-01 in db/7_criteria.sql (pets_refused): a line that refuses an animal says not_<name>, and only as much as it says.
// Due 2027-01-08. A bet of the slow loop (loop/ledger.jsonl, 2027-01-01-seeker-1): "No pets allowed" names nothing (features_named in
// db/7_criteria.sql), so a listing that refuses pets is shown to somebody with a dog as one that does not say. home_meets knows a way to say no:
// not_<name>. A line may refuse one animal and take the other, or speak only of a fee or of size: that refuses nobody more than it says.
test("a listing that refuses pets, dogs or cats misses the wish for them", async () => {
  const load = new Homes(await database()), wishes = ["pets_allowed", "dogs_allowed", "cats_allowed"] as const;
  const M = "missed", MET = "met", NO = "not missed"; // what each line says of a wish for pets, for dogs and for cats
  const lines: Record<string, [string, string, string]> = {
    "No pets allowed": [M, M, M], "No pets": [M, M, M], "Pets not allowed": [M, M, M], "Pets allowed: no": [M, M, M], "Pet policy: no pets allowed": [M, M, M], "Sorry, no pets allowed": [M, M, M],
    "Pets are not allowed": [M, M, M], "Pets not permitted": [M, M, M], "Pets: No": [M, M, M], "No dogs or cats": [NO, M, M],
    "No dogs allowed": [NO, M, NO], "Dogs allowed: no": [NO, M, NO], "Dogs not allowed": [NO, M, NO], "No cats": [NO, NO, M], "Cats Allowed: No": [NO, NO, M],
    "Cats allowed, no dogs": [NO, M, NO], "Dogs not allowed, cats allowed": [NO, M, NO], "Dogs allowed, no cats": [NO, NO, M],
    "No pet fee": [NO, NO, NO], "No pet deposit": [NO, NO, NO], "No dogs over 50 lbs": [NO, NO, NO],
    "Dogs not allowed over 50 lbs": [NO, NO, NO], "Pets not allowed in pool area": [NO, NO, NO],
    "Pet fee: none": [NO, NO, NO], "No pet rent": [NO, NO, NO], "No pet restrictions": [NO, NO, NO], "No pet limit": [NO, NO, NO],
    "No smoking": [NO, NO, NO], Pool: [NO, NO, NO],
    "Pets allowed": [MET, NO, NO], "Dogs allowed": [MET, MET, NO], "Cats allowed": [MET, NO, MET],
  };
  for (const [i, line] of Object.keys(lines).entries()) await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'a:${i}' AS home_id, 'a' AS source, 'https://a/${i}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'unit' AS listing_level, '${100 + i} Elm St' AS address, 'Petville' AS city, 'TX' AS state, '00003' AS zip_code, 1500 AS price_usd, 'rent_monthly' AS price_kind, [?] AS features`, [line]);
  const ask = async (wants: Wants) => new Map((await load.search({ city: "Petville", state: "TX", looking_to: "rent" }, wants, 50)).homes.map((h) => [Object.keys(lines)[Number(h.home_id.slice(2))]!, h.criteria[0]!.result]));
  const wrong: string[] = [];
  for (const [i, wish] of wishes.entries()) {
    const nice = await ask({ nice_to_have: { features: [wish] } }), must = await ask({ must_have: { features: [wish] } });
    expect(nice.size).toBe(Object.keys(lines).length);
    for (const [line, says] of Object.entries(lines)) {
      const result = nice.get(line)!, due = says[i]!;
      if (due === NO ? result === M : result !== due) wrong.push(`${wish}, "${line}": ${result}`);
      if (must.has(line) !== (due !== M)) wrong.push(`${wish} as a must, "${line}": ${must.has(line) ? "shown" : "left out"}`);
    }
  }
  expect(wrong).toEqual([]);
}, 60_000);

// Found by the reader of the change above. A refusal is its whole part of the line: words before it make it about something else. Plain refusals
// come with a full stop, in capitals, after a semicolon or a slash. And where one site refuses pets and another takes them, nobody knows about dogs.
test("a refusal of animals is a whole part of a line, however it is written, and two sites that disagree leave it open", async () => {
  const load = new Homes(await database()), M = "missed", NO = "not missed";
  const lines: Record<string, [string, string, string]> = {
    "Large dogs: No": [NO, NO, NO], "Aggressive dogs: no": [NO, NO, NO], "Restrictions on pets: No": [NO, NO, NO], "Deposit required for pets: No": [NO, NO, NO],
    "Fee for dogs: no": [NO, NO, NO], "Exotic pets: No": [NO, NO, NO], "Weight limit for pets: no": [NO, NO, NO], "Hypoallergenic unit - previously no pets": [NO, NO, NO],
    "No pets without approval": [NO, NO, NO], "No pets allowed over 25 lbs": [NO, NO, NO], "No large dogs": [NO, NO, NO],
    "No Pets Allowed.": [M, M, M], "NO PETS!": [M, M, M], "No pets.": [M, M, M], "Pets: Not allowed": [M, M, M], "Pets: None": [M, M, M], "Pets Allowed: False": [M, M, M],
    "Pet Friendly: No": [M, M, M], "No Pets / No Smoking": [M, M, M], "No pets; no smoking": [M, M, M], "No smoking, no pets": [M, M, M], "No pets please": [M, M, M],
    "No pets are allowed": [M, M, M], "No  pets": [M, M, M], "No\u00a0pets": [M, M, M], "Absolutely no pets": [M, M, M], "Dogs: No": [NO, M, NO],
    "Cats OK - no dogs": [NO, NO, NO], "No cats or dogs allowed": [NO, M, M], "Small dogs only, no cats": [NO, NO, NO],
    // found by the second reader: a comma cut the exception off its refusal, and a slash cut two animals apart
    "No pets, unless approved by owner": [NO, NO, NO], "No pets, negotiable": [NO, NO, NO], "Pets: No, but negotiable": [NO, NO, NO],
    "No pets, small dogs considered": [NO, NO, NO], "No pets; dogs allowed with deposit": [NO, NO, NO], "No pets, except service animals": [NO, NO, NO],
    // found by the third reader: hedges in other words, and "cat" inside "location"
    "No pets, will consider with deposit": [NO, NO, NO], "No pets, owner may consider": [NO, NO, NO], "No pets, may be allowed with deposit": [NO, NO, NO],
    "No pets, without owner consent": [NO, NO, NO], "Pets: No, call for details": [NO, NO, NO], "No pets, great location": [NO, NO, NO],
    "No dogs / cats": [NO, M, M], "Cats/dogs not allowed": [NO, M, M],
    // found by the fourth reader: a line refuses only when every part of it refuses, since nobody can list every way to take a refusal back
    "No pets, on a case-by-case basis": [NO, NO, NO], "No pets, ask about exceptions": [NO, NO, NO], "No pets, pet fee $300": [NO, NO, NO],
    "No pets, open to discussion": [NO, NO, NO], "No pets, kittens welcome": [NO, NO, NO],
    "Dogs/cats: no": [NO, M, M], "No dogs/cats": [NO, M, M], "No pets, no smoking, no parties": [M, M, M],
  };
  const land = (id: string, features: string[]) => load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'b:${id}' AS home_id, 'b' AS source, 'https://b/${id}' AS source_url,
    now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '${id} Oak St' AS address, 'Dogtown' AS city, 'TX' AS state, '00004' AS zip_code, 1500 AS price_usd,
    'rent_monthly' AS price_kind, [${features.map(() => "?").join(", ")}] AS features`, features);
  for (const [i, line] of Object.keys(lines).entries()) await land(String(100 + i), [line]);
  await land("901", ["No pets", "Pets allowed"]);
  await land("902", ["No pets allowed", "Pet friendly"]);
  await land("903", ["Pets allowed", "No dogs"]);
  await land("904", ["No pets", "Dog fee: $25"]); // the two disagree about dogs, so of pets nothing is known either
  // found by the third reader: a home that says nothing refuses nothing, and a line that speaks of pets otherwise disagrees with a refusal
  await land("905", []);
  await land("906", ["Pets: No", "Pets: Yes"]);
  await land("907", ["No pets", "Pet deposit: $300"]);
  await land("908", ["No pets", "Great location"]);
  // found by the fourth reader: a refusal is believed for an animal only where no other line speaks of that animal
  await land("909", ["No pets", "Cats allowed, no dogs"]);
  await land("910", ["Dogs: No", "Dogs: Yes"]);
  await land("911", ["No pets", "Pet-deposit: $300"]);
  await land("912", ["No cats", "Cats: Yes", "No dogs"]);
  // found by the fifth reader: an animal is seen whatever character stands beside its name
  await land("913", ["No pets", "Pets\u00a0allowed"]);
  await land("914", ["No pets", "Dog's welcome", "Cats\u2013negotiable"]);
  await land("915", ["No pets", "Pets\twelcome"]);
  await land("916", ["No pets", "Carpet in a great location"]);
  const ask = async (wish: "pets_allowed" | "dogs_allowed" | "cats_allowed") => new Map((await load.search({ city: "Dogtown", state: "TX", looking_to: "rent" },
    { nice_to_have: { features: [wish] } }, 100)).homes.map((h) => [h.home_id.slice(2), h.criteria[0]!.result]));
  const wrong: string[] = [], said = { pets_allowed: await ask("pets_allowed"), dogs_allowed: await ask("dogs_allowed"), cats_allowed: await ask("cats_allowed") };
  for (const [i, wish] of (["pets_allowed", "dogs_allowed", "cats_allowed"] as const).entries()) for (const [n, [line, due]] of Object.entries(lines).entries()) {
    const result = said[wish].get(String(100 + n));
    if ((result === M) !== (due[i] === M)) wrong.push(`${wish}, "${line}": ${result}`);
  }
  expect(wrong).toEqual([]);
  expect([said.pets_allowed.get("901"), said.dogs_allowed.get("901"), said.cats_allowed.get("901")]).toEqual(["met", "not_known", "not_known"]);
  expect([said.pets_allowed.get("902"), said.dogs_allowed.get("902"), said.cats_allowed.get("902")]).toEqual(["met", "not_known", "not_known"]);
  expect([said.pets_allowed.get("903"), said.dogs_allowed.get("903"), said.cats_allowed.get("903")]).toEqual(["met", M, "not_known"]);
  expect([said.pets_allowed.get("904"), said.dogs_allowed.get("904"), said.cats_allowed.get("904")]).toEqual(["not_known", "met", "not_known"]);
  for (const id of ["905", "906", "907"]) expect([id, said.pets_allowed.get(id), said.dogs_allowed.get(id), said.cats_allowed.get(id)]).toEqual([id, "not_known", "not_known", "not_known"]);
  expect([said.pets_allowed.get("908"), said.dogs_allowed.get("908"), said.cats_allowed.get("908")]).toEqual([M, M, M]);
  expect([said.pets_allowed.get("909"), said.dogs_allowed.get("909"), said.cats_allowed.get("909")]).toEqual(["not_known", M, "not_known"]);
  expect([said.pets_allowed.get("912"), said.dogs_allowed.get("912"), said.cats_allowed.get("912")]).toEqual(["not_known", M, "not_known"]);
  for (const id of ["910", "911", "913", "914", "915"]) expect([id, said.pets_allowed.get(id), said.dogs_allowed.get(id), said.cats_allowed.get(id)]).toEqual([id, "not_known", "not_known", "not_known"]);
  expect([said.pets_allowed.get("916"), said.dogs_allowed.get("916"), said.cats_allowed.get("916")]).toEqual([M, M, M]);
  expect(await load.query("SELECT has_settled(NULL::VARCHAR[]) IS NULL AS nothing, has_settled(['pool', 'pets_spoken', 'dogs_spoken', 'cats_spoken']) AS rest")).toEqual([
    { nothing: true, rest: ["pool"] },
  ]);
  // a home no site lists is read by the same rule as a listed one
  await load.query(`INSERT INTO records BY NAME SELECT 'pets1' AS record_id, '1 Cat St' AS street, 'Dogtown' AS city, 'TX' AS state, '00004' AS zip_code,
    'dogtown' AS city_key, ['No pets'] AS features`);
  expect(await load.query("SELECT list_sort(has) AS has FROM record_features WHERE features = ['No pets']")).toEqual([{ has: ["not_cats_allowed", "not_dogs_allowed", "not_pets_allowed"] }]);
}, 60_000);
