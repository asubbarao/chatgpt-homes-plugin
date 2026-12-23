// Many kinds of question asked of a running server one after another, each followed as the list in the chat does: how long until
// the first homes, until all is in, and the longest the list stood still. Not a test: the listing sites are asked.
//   MCP_URL=http://127.0.0.1:3978/mcp npx tsx test/stress.mts [words in a question's name...]
import { connect } from "./follow.mjs";
import type { SearchResult, Update } from "../src/homes.js";

type Args = Record<string, unknown>;
type Case = [name: string, args: Args];
const must = (must_have: Args) => ({ must_have });
const buy = (city: string, state: string, more: Args = {}): Args => ({ city, state, looking_to: "buy", ...more });
const rent = (city: string, state: string, more: Args = {}): Args => ({ city, state, looking_to: "rent", ...more });
const by = (kind: string, max_miles: number, more: Args = {}) => ({ kind, max_miles, ...more });
const CASES: Case[] = [
  ["buy, huge city", buy("Los Angeles", "CA")],
  ["buy, big city, budget and size", buy("Charlotte", "NC", must({ max_price_usd: 450000, min_bedrooms: 3, min_bathrooms: 2 }))],
  ["buy, README: school and park", buy("Austin", "TX", { ...must({ min_bedrooms: 3, max_price_usd: 450000, property_types: ["single-family"] }), nearby: [by("school", 1, { detail: "public elementary" }), by("park", 1)] })],
  ["buy, big city, cheapest first", buy("San Antonio", "TX", { sort: "lowest_price" })],
  ["buy, big city, 3 bedrooms, cheapest first", buy("Jacksonville", "FL", { sort: "lowest_price", ...must({ min_bedrooms: 3 }) })],
  ["rent, big city, cheapest first", rent("Dallas", "TX", { sort: "lowest_price" })],
  ["buy, big city, newest first", buy("Nashville", "TN", { sort: "newest_built", ...must({ min_year_built: 2015 }) })],
  ["buy, middle city, pool and garage", buy("Tucson", "AZ", must({ features: ["pool"], min_garage_spaces: 2 }))],
  ["buy, small town", buy("Decorah", "IA")],
  ["buy, tiny town", buy("Medora", "ND")],
  ["buy, one ZIP code", { state: "CO", zip_code: "80205", looking_to: "buy" }],
  ["buy, neighborhood", buy("Capitol Hill", "WA")],
  ["buy, near an address", buy("Chicago", "IL", { near: { address: "233 S Wacker Dr, Chicago, IL", max_minutes: 30, by: "bike" }, ...must({ min_bedrooms: 2 }) })],
  ["buy, hardly possible", buy("San Francisco", "CA", must({ max_price_usd: 300000, min_bedrooms: 4 }))],
  ["investor: yield, multi-family", buy("Cleveland", "OH", { sort: "highest_yield", ...must({ property_types: ["multi-family"], max_price_usd: 250000 }) })],
  ["investor: cheap to let", buy("Memphis", "TN", { sort: "highest_yield", ...must({ max_price_usd: 150000 }) })],
  ["rent, huge city, budget", rent("Brooklyn", "NY", must({ max_price_usd: 3500 }))],
  ["rent, README: pets", rent("Austin", "TX", must({ min_bedrooms: 2, max_price_usd: 2500, features: ["pets_allowed"] }))],
  ["rent, laundry and gym", rent("Atlanta", "GA", must({ features: ["in_unit_laundry", "gym"] }))],
  ["rent, size and baths", rent("Phoenix", "AZ", must({ min_bathrooms: 2, min_sqft: 1000 }))],
  ["rent, near a station", rent("Boston", "MA", { near: { label: "South Station", latitude: 42.3519, longitude: -71.0552, max_miles: 1.5 }, ...must({ max_price_usd: 4000 }) })],
  ["rent, small town", rent("Bozeman", "MT", must({ min_bedrooms: 2 }))],
  ["off market, big city", { city: "Denver", state: "CO", looking_to: "off_market", ...must({ min_bedrooms: 3 }) }],
  ["off market, small town", { city: "Sandpoint", state: "ID", looking_to: "off_market" }],
  ["off market, one ZIP code", { state: "TX", zip_code: "78704", looking_to: "off_market", ...must({ min_bedrooms: 3 }) }],
  ["off market, huge city, with a garage", { city: "Houston", state: "TX", looking_to: "off_market", ...must({ min_bedrooms: 3, features: ["garage"] }) }],
  ["off market, near an address", { city: "Chicago", state: "IL", looking_to: "off_market", near: { address: "233 S Wacker Dr, Chicago, IL", max_miles: 2 } }],
  ["any, middle city", { city: "Boise", state: "ID", looking_to: "any", ...must({ min_bedrooms: 3 }) }],
  ["any, six ZIP codes", { state: "OR", zip_codes: ["97202", "97206", "97214", "97215", "97211", "97212"], looking_to: "any" }],
  ["buy, six ZIP codes", { state: "PA", zip_codes: ["19103", "19104", "19125", "19147", "19130", "19146"], looking_to: "buy" }],
];

const only = process.argv.slice(2), secs = (ms: number) => (ms / 1000).toFixed(1).padStart(6);
const client = await connect(), slow: string[] = [];
async function call(name: string, args: Args) {
  const began = Date.now(), answer = await client.callTool({ name, arguments: args }, { timeout: 240_000 });
  return { ms: Date.now() - began, answer, said: answer.isError ? JSON.stringify(answer.content).slice(0, 220) : "" };
}
async function step(what: string, name: string, args: Args) {
  const { ms, answer, said } = await call(name, args);
  if (ms > 3000 || said) slow.push(`${what}: ${secs(ms).trim()} s ${said}`);
  return { ms, answer };
}

console.log("  first  sites   done  still  upd  read  fit(known)  question");
for (const [name, args] of CASES.filter(([name]) => !only.length || only.some((word) => name.includes(word)))) {
  try {
    const began = Date.now(), one = await call("search_homes", args);
    if (one.said) { console.log(secs(one.ms), name, one.said); continue; }
    const first = one.answer.structuredContent as SearchResult, { city, state, zip_code, zip_codes, looking_to, ...asked } = args, where = { city, state, zip_code, zip_codes, looking_to };
    // what ChatGPT does next, while the rest is loading
    const ids = first.homes.slice(0, 6).map((h) => h.home_id), shows = await step(`${name}: show_homes while loading`, "show_homes", { home_ids: ids, search: { ...where, marker: first.marker }, ...asked });
    let last: Update | undefined, shown: Record<string, string> = { ...(shows.answer._meta?.versions as Record<string, string>) }, updates = 0, still = 0, listsIn = 0, marker = first.marker;
    do {
      const next = await call("homes_updates", { ...asked, search: { ...where, marker }, shown });
      if (next.said) throw new Error(next.said);
      last = next.answer.structuredContent as Update;
      marker = last.marker; shown = { ...shown, ...(next.answer._meta?.versions as Record<string, string>) }; updates++; still = Math.max(still, next.ms);
      if (!listsIn && !last.still_loading.some((text) => !/home records|own pages|where some/.test(text))) listsIn = Date.now() - began;
    } while (!last.done && Date.now() - began < 240_000);
    const done = Date.now() - began, best = last.order.slice(0, 3);
    const again = await step(`${name}: the same again`, "search_homes", args), end = again.answer.structuredContent as SearchResult;
    if (best.length > 1) await step(`${name}: compare`, "compare_homes", { home_ids: best, search: where, ...asked });
    if (best.length) await step(`${name}: open one`, "home_details", { home_ids: best.slice(0, 1), search: where, ...asked });
    if (best.length && looking_to === "buy") await step(`${name}: costs`, "work_out_costs", { home_ids: best, search: where, down_percent: 20, rate_percent: 6.5 });
    const tighter = { ...args, must_have: { ...(args.must_have as Args), min_bedrooms: 4 } };
    if (looking_to !== "rent") await step(`${name}: then 4+ bedrooms`, "search_homes", tighter);
    console.log(secs(one.ms), secs(listsIn), secs(done), secs(still), String(updates).padStart(4), String(end.homes_in_area).padStart(6), `${end.total_matches}(${end.known_matches})`.padStart(11), "", name, "| first:", first.homes_in_area, "read,", first.total_matches, "fit,", first.homes.length, "shown");
    if (end.could_not_read.length || end.coverage.looks_wrong.length) console.log("        ", [...end.could_not_read.map((what) => `could not read ${what}`), ...end.coverage.looks_wrong].join("; ").slice(0, 400));
    const missed = end.homes.filter((h) => h.criteria?.some((c) => c.must_have && c.result === "missed")).length;
    if (missed) console.log("         homes that miss a must-have:", missed);
    if (end.coverage.partial || /sort|off|any,/.test(name) || args.sort) console.log("         says:", end.coverage.summary.slice(0, 330), "| next round:", end.next_round);
    if (args.sort === "lowest_price") console.log("         prices:", end.homes.map((h) => h.price_usd).join(" "));
    const top = end.homes[0];
    if (top) console.log("         best:", JSON.stringify({ price: top.price_usd, bd: top.bedrooms, ba: top.bathrooms, ft: top.sqft, type: top.property_type, address: top.address, asks: top.criteria?.map((c) => `${c.ask}=${c.result}`) }).slice(0, 330));
  } catch (error) { console.log("  FAILED", name, String(error).slice(0, 300)); }
}
// questions that fetch nothing
const say = (what: string, r: { ms: number; answer: { structuredContent?: unknown } }) => console.log(secs(r.ms), what, "|", JSON.stringify(r.answer.structuredContent).slice(0, 160));
if (!only.length) {
  say("areas: Denver, train and park, rent under 2000", await step("find_areas", "find_areas", { state: "CO", city: "Denver", places: [{ kind: "train_station" }, { kind: "park" }], facts: [{ fact: "rent_usd", max: 2000 }] }));
  say("areas: all of Texas, high school and grocery", await step("find_areas TX", "find_areas", { state: "TX", places: [{ kind: "school", detail: "high" }, { kind: "grocery" }, { kind: "hospital", max_miles: 5 }], facts: [{ fact: "flood_risk", max: 40 }, { fact: "school_rank", min: 70 }] }));
  say("areas: all of California, beach", await step("find_areas CA", "find_areas", { state: "CA", places: [{ kind: "beach", max_miles: 3 }, { kind: "coffee_shop", min_count: 3 }] }));
  say("areas: within 30 mi of Manhattan", await step("find_areas around", "find_areas", { around: { label: "Midtown", latitude: 40.7549, longitude: -73.984, within_miles: 30 }, places: [{ kind: "train_station" }], facts: [{ fact: "home_value_usd", max: 600000 }] }));
  say("map SQL: count by state", await step("query_places", "query_places", { sql: "SELECT state, count(*) AS n FROM places GROUP BY ALL ORDER BY n DESC LIMIT 5" }));
  say("show areas", await step("show_areas", "show_areas", { areas: ["80205", "80211", "80218", "Austin, TX"], looking_to: "rent" }));
  say("highest price they can pay", await step("work_out_costs", "work_out_costs", { city: "Raleigh", state: "NC", monthly_budget_usd: 2500, down_percent: 10, rate_percent: 6.5 }));
}
console.log(slow.length ? `slower than 3 s, or failed:\n${slow.join("\n")}` : "every follow-up answered within 3 s");
await client.close();
