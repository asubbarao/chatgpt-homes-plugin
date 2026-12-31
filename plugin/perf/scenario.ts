// What the speed tests do: every tool the way a conversation uses it, then every route no tool reached. The searches are the ones of the
// use cases (docs/requirements.md). A route left out fails the run, so a new one cannot go in unmeasured.
import { mkdirSync, readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { fetchWith, readPage, zip } from "../src/fetch.js";
import { Homes } from "../src/homes.js";
import type { Page } from "../src/plan.js";
import { Places } from "../src/query.js";
import { taskRunner } from "../src/runner.js";
import { createServer } from "../src/server.js";
import { bodyTypes, Watched, type Call, type Profile } from "./profiler.js";

export type Seen = { calls: Call[]; steps: { step: string; ms: number }[]; profiles: Profile[]; missed: string[]; unprofiled: string[] };
const AUSTIN = { city: "Austin", state: "TX" };
const WANTS = { must_have: { min_bedrooms: 2, max_price_usd: 2400, features: ["pets_allowed"] }, nearby: [{ kind: "park", max_miles: 1 }, { kind: "school", detail: "high", max_miles: 3 }] };

// What the README tells people to try, as ChatGPT asks it. They come first, so that they meet a server that has only just started.
const README: Record<string, [string, Record<string, unknown>]> = {
  "Find a 3 bedroom house in Austin under $450,000 near a public elementary school and a park": ["search_homes", { ...AUSTIN, looking_to: "buy", must_have: { min_bedrooms: 3, max_price_usd: 450000, property_types: ["single-family"] }, nearby: [{ kind: "school", detail: "elementary", max_miles: 1 }, { kind: "park", max_miles: 1 }] }],
  "Find a 2 bedroom rental in Austin under $2,500 that allows pets": ["search_homes", { ...AUSTIN, looking_to: "rent", must_have: { min_bedrooms: 2, max_bedrooms: 2, max_price_usd: 2500, features: ["pets_allowed"] } }],
  "Where in Denver should I live, near a train and a park, with rent under $2,000?": ["find_areas", { city: "Denver", state: "CO", places: [{ kind: "train_station" }, { kind: "park" }], facts: [{ fact: "rent_usd", max: 2000 }] }],
};
export function readme(root: string): [string, string, Record<string, unknown>][] {
  const said = /Good first messages:\n\n((?:- .*\n)+)/.exec(readFileSync(`${root}/README.md`, "utf8"))?.[1];
  if (!said) throw new Error("the README no longer lists its good first messages: perf/scenario.ts measures them");
  return said.trim().split("\n").map((line) => {
    const prompt = line.slice(2), asked = README[prompt];
    if (!asked) throw new Error(`the README promises "${prompt}", and perf/scenario.ts does not measure it`);
    return [prompt, ...asked];
  });
}

export async function scenario(plans: boolean, root = ".."): Promise<Seen> {
  for (const folder of ["raw", "records", "addresses"]) mkdirSync(`${root}/data/${folder}`, { recursive: true });
  mkdirSync(`${root}/plugin/dist/perf`, { recursive: true });
  const types = bodyTypes(`${root}/db/routes`);
  const data = new Watched(plans, types, "plugin/perf/serve_homes.sql", { root });
  const sql = new Watched(plans, types, "plugin/perf/serve_sql.sql", { root, megabytes: 3000 });
  const steps: Seen["steps"] = [];
  try {
    await Promise.all([data.routes(), sql.routes()]);
    const homes = new Homes(data, taskRunner(data, async () => undefined)); // what a search asks the sites for has always just been read
    const places = await Places.over(data, sql);
    const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "perf", version: "0" });
    await createServer(homes, undefined, places).connect(far);
    await client.connect(near);

    const step = async <T>(name: string, doing: () => Promise<T>): Promise<T> => {
      data.step = sql.step = name;
      const began = performance.now(), answer = await doing();
      steps.push({ step: name, ms: performance.now() - began });
      return answer;
    };
    const tool = (say: string, name: string, args: Record<string, unknown>) => step(`${name}: ${say}`, async () => {
      const answer = await client.callTool({ name, arguments: args }, { timeout: 300_000 });
      if (answer.isError) throw new Error(`${name} (${say}): ${JSON.stringify(answer.content).slice(0, 500)}`);
      return answer.structuredContent as any;
    });

    const prompts = readme(root);
    for (const [prompt, name, args] of prompts) await tool(`README, first time: ${prompt}`, name, args);
    for (const [prompt, name, args] of prompts) await tool(`README, second time: ${prompt}`, name, args);

    // the map
    await tool("the dictionary", "describe_places", { tables: ["areas", "nearby"] });
    await tool("labels, whole country", "query_places", { sql: "SELECT zip_code, city, state, home_value FROM areas WHERE kind = 'zip' AND list_has_all(tags, ['walkable', 'by_the_train']) AND list_has_any(tags, ['near_beach', 'near_lake']) ORDER BY home_value LIMIT 20" });
    await tool("areas like one", "query_places", { sql: "SELECT * FROM alike WHERE zip_code = '78704' LIMIT 10" });
    await tool("the nearest of a kind, whole country", "query_places", { sql: "SELECT zip_code, miles FROM nearby WHERE kind = 'hospital' ORDER BY miles DESC NULLS LAST LIMIT 10" });
    await tool("a drive and the areas it reaches", "query_places", { sql: "SELECT a.zip_code, a.rent, d.minutes FROM drive_times d JOIN areas a ON a.zip_code = d.to_zip_code AND a.kind = 'zip' WHERE d.from_zip_code = '78701' AND d.minutes <= 30 ORDER BY a.rent LIMIT 20" });
    await tool("three ZIP codes and a city", "show_areas", { areas: ["78704", "78745", "78702", "Austin, TX"], looking_to: "rent", tags: ["walkable"] });
    await tool("a city, 2 kinds of place", "find_areas", { ...AUSTIN, places: [{ kind: "park", min_count: 3 }, { kind: "train_station" }] });
    await tool("a state, 4 kinds of place", "find_areas", { state: "TX", places: [{ kind: "school", detail: "high" }, { kind: "park", min_count: 3 }, { kind: "grocery" }, { kind: "hospital", max_miles: 5 }] });
    await tool("a state, 3 facts", "find_areas", { state: "CA", facts: [{ fact: "rent_usd", max: 2500 }, { fact: "walkability", min: 12 }, { fact: "flood_risk", max: 40 }] });
    await tool("around a spot", "find_areas", { around: { label: "the Capitol", latitude: 30.2747, longitude: -97.7404, within_miles: 15 }, places: [{ kind: "grocery" }] });
    await tool("inside the edges of a map", "map_places", { box: { south: 30.2, west: -97.85, north: 30.4, east: -97.65 }, kinds: ["school", "park", "grocery", "train_station"] });

    await tool("places of a name", "map_places", { box: { south: 30.2, west: -97.85, north: 30.4, east: -97.65 }, kinds: [], called: "austin" });

    // the homes
    const rent = await tool("a city to rent, first time", "search_homes", { ...AUSTIN, looking_to: "rent" });
    const found = await tool("the same with 3 wishes and 2 places", "search_homes", { ...AUSTIN, looking_to: "rent", ...WANTS });
    await tool("the same again", "search_homes", { ...AUSTIN, looking_to: "rent", ...WANTS });
    await tool("a city to buy", "search_homes", { city: "Dallas", state: "TX", looking_to: "buy", must_have: { max_price_usd: 600_000, min_bedrooms: 3 } });
    await tool("four ZIP codes by a station", "search_homes", { state: "IL", zip_codes: ["60614", "60657", "60647", "60622"], looking_to: "rent", nearby: [{ kind: "train_station", max_miles: 0.5 }] });
    await tool("near an address", "search_homes", { ...AUSTIN, looking_to: "rent", near: { address: "1100 Congress Ave, Austin", max_miles: 3 } });
    await tool("any home on record in a city", "search_homes", { ...AUSTIN, looking_to: "any", must_have: { min_bedrooms: 3 } });
    const off = await tool("homes no site lists, in two ZIP codes", "search_homes", { state: "TX", zip_codes: ["78704", "78745"], looking_to: "off_market", must_have: { min_bedrooms: 3 }, nearby: WANTS.nearby });
    if (off.homes_in_area < 1000) throw new Error(`the made-up records no longer fill a search: ${off.homes_in_area} homes`);
    await tool("every home no site lists", "homes_on_map", { search: { state: "TX", zip_codes: ["78704", "78745"], looking_to: "off_market" }, shown: (off.homes as { home_id: string }[]).map((h) => h.home_id), must_have: { min_bedrooms: 3 }, nearby: WANTS.nearby });
    await tool("one that no site lists", "home_details", { home_ids: [(off.homes as { home_id: string }[])[0]!.home_id], ...WANTS });
    await tool("a budget in a city", "work_out_costs", { city: "Dallas", state: "TX", monthly_budget_usd: 2900, cash_usd: 30_000, rate_percent: 7 });
    await tool("within reach of two places", "search_homes", { ...AUSTIN, looking_to: "buy", near: { label: "the Capitol", latitude: 30.2747, longitude: -97.7404, max_miles: 8 }, also_near: [{ label: "the airport", latitude: 30.1975, longitude: -97.6664, max_miles: 10 }] });
    const ids = (found.homes as { home_id: string }[]).map((h) => h.home_id);
    if (ids.length < 12 || rent.homes_in_area < 1000) throw new Error(`the made-up homes no longer fill a search: ${rent.homes_in_area} homes, ${ids.length} fit`);
    await tool("twelve with their search", "show_homes", { home_ids: ids, search: { ...AUSTIN, looking_to: "rent", marker: 0 }, ...WANTS });
    await tool("every one that fits", "homes_on_map", { search: { ...AUSTIN, looking_to: "rent" }, shown: ids, ...WANTS });
    await tool("every one on a street", "homes_on_map", { search: { ...AUSTIN, looking_to: "rent" }, shown: ids, must_have: { street: "Duval" } });
    await tool("every home to rent in a city", "homes_on_map", { search: { ...AUSTIN, looking_to: "rent" }, shown: [] });
    await tool("a question about the homes that fit", "query_places", { homes_table: found.homes_table, sql: "SELECT h.zip_code, count(h.home_id) AS homes, median(h.price_usd) AS rent, max(a.rent) AS typical FROM homes h JOIN areas a ON a.zip_code = h.zip_code AND a.kind = 'zip' GROUP BY ALL ORDER BY rent, h.zip_code" });
    await tool("three", "compare_homes", { home_ids: ids.slice(0, 3), ...WANTS });
    await tool("one", "get_home", { home_id: ids[0]! });
    await tool("twelve in full", "home_details", { home_ids: ids, ...WANTS });

    // a page lands, the home records of a ZIP code, and where some addresses are; then the list on screen asks what is new
    const page: Page = { page: 2, url: "https://www.rentable.co/austin-tx?page=2", ...AUSTIN, kind: "rent", area: "austin|TX|rent", filters: "{}" } as Page;
    await step("a page of a site lands", async () => {
      const [saved] = await data.rows<{ file: string }>("/fetch/page", { source: "rentable", url: page.url, city: page.city, state: page.state, kind: page.kind });
      await readPage(data, "rentable", "austin|TX|rent|rentable|{}", page, saved!.file, async () => undefined);
    });
    const url = "https://www.rentable.co/austin-tx/b1";
    await step("a building's own page lands", () => fetchWith(data)({ task: `detail|${url}`, source: "rentable", area: null, detail: { url } }, async () => undefined));
    for (const [source, url] of [["xome", "https://www.xome.com/realestate/12-Test-LN-Austin-TX-78700-L1"], ["coldwellbanker", "https://www.coldwellbanker.com/tx/austin/12-test-ln/lid-P1"]] as const)
      await step(`the own page of a home for sale lands, ${source}`, () => fetchWith(data)({ task: `detail|${url}`, source, area: null, detail: { url } }, async () => undefined));
    await step("the home records of a ZIP code land", () => zip(data, "78704", "plugin/dist/perf", "data/records"));
    await step("addresses are placed", () => fetchWith(data)({ task: "locate|abc123", source: "census", area: null, detail: {} }, async () => undefined));
    await tool("after a landing", "homes_updates", { search: { ...AUSTIN, looking_to: "rent", marker: 0 }, shown: Object.fromEntries(ids.map((id) => [id, "old"])), ...WANTS });

    // what only happens when something goes wrong, or for whoever looks after the server
    const until = "2030-01-01T00:00:00Z", readings = ["austin|TX|rent|rentable|{}"], filters = "{}";
    const rest: [string, unknown?][] = [
      ["/fetch/again", { readings }], ["/fetch/unread", { readings, upto: 9 }], ["/fetch/later_pages", { asks: Array.from({ length: 39 }, (_, i) => ({ ...AUSTIN, kind: "rent", filters, source: "rentable", page: i + 2 })) }], ["/fetch/site_says", { reading: "perf", area: "perf", source: "rentable", filters, reported: 1, pages: 1 }],
      ["/fetch/give_up", { task: "zip|78704", error: "none" }], ["/fetch/close", { source: "fsbo", until, why: "none" }], ["/fetch/refuse", { source: "fsbo", until, why: "none" }],
      ["/fetch/no_answer", { asked: ["nowhere"] }], ["/fetch/none_lost", {}],
      ["/fetch/times"], ["/fetch/errors"], ["/homes/settings"], ["/server/monitor"], ["/server/settings"], ["/homes/give_back", {}], ["/homes/areas_of", { ids: ids.slice(0, 3) }], ["/homes/drop", { table: "merged.homes_1" }],
      ["/places/zips_of", { ...AUSTIN, zip_codes: null, latitude: null, longitude: null }], ["/places/zips_around", { latitude: 30.27, longitude: -97.74, miles: 10, most: 13 }],
    ];
    await step("routes no tool reached", async () => { for (const [path, body] of rest) await data.rows(path, body); });

    const reached = new Set([...data.calls, ...sql.calls].map((c) => c.path));
    const missed = [...await data.routes(), ...await sql.routes()].map(([path]) => path).filter((path) => !/^\/healthz?$/.test(path) && !reached.has(path));
    return { calls: [...data.calls, ...sql.calls], steps, profiles: [...data.profiles, ...sql.profiles], missed, unprofiled: [...data.unprofiled, ...sql.unprofiled] };
  } finally { data.close(); sql.close(); }
}
