// The view in a stand-in for ChatGPT, for looking at it and for test/view.check.ts. Made-up homes in Austin land in three
// steps; the map's places are the real ones. npx tsx test/view.mts, then http://127.0.0.1:3200/?scene=list
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { NoPlace, versionOf, type Coverage } from "../src/homes.js";
import { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { MadeUpHomes } from "../evals/homes.js";
import { database, Homes } from "./database.js";

const ROWS = `
  ('x:1', 'Larkspur Flats', '78 Navasota St', 30.2652, -97.7290, 2, 2, 1.0, 860, 2250, 2250, 'multi-family', 2016, true, ['Pet Friendly', 'Washer and dryer in unit', 'Fitness center'], 1),
  ('x:2', NULL, '1912 Holly St', 30.2528, -97.7245, 2, 2, 1.0, 780, 2195, 2195, 'multi-family', 1948, true, ['In-unit laundry', 'Yard'], 1),
  ('x:3', NULL, '1407 Cherrywood Rd', 30.2878, -97.7152, 2, 2, 1.0, 815, 2050, 2050, 'single-family', 1952, false, ['Hardwood floors'], 1),
  ('x:4', 'Medina House', '78 Medina St', 30.2572, -97.7325, 2, 2, 2.0, 960, 2395, 2395, 'apartment', 2021, true, ['Pets allowed', 'In-unit laundry', 'Garage'], 2),
  ('x:5', '**Rosewood Court', '2300 Rosewood Ave', 30.2712, -97.7155, 1, 2, 1.0, 640, 1890, 2610, 'apartment', 1988, true, ['Pet Friendly'], 2),
  ('x:6', 'Comal Yard', '1103 Comal St', 30.2694, -97.7262, 2, 2, 1.5, 1040, 2380, 2380, 'townhouse', 2009, true, ['Pets allowed', 'Garage'], 3),
  ('x:7', 'Red River Lofts', '610 Red River St', 30.2674, -97.7362, 2, 2, 1.0, 720, 2400, 2400, 'apartment', 2014, true, ['Pet Friendly', 'Elevator'], 3),
  ('x:8', '<img src=x onerror=alert(1)>', '2110 E 14th St', 30.2782, -97.7190, 2, 2, 1.0, 760, 790, 790, 'single-family', 1955, true, ['In-unit laundry'], 3)`;
const NAMES = ["Apartment List", "Rentable"];

// Lands the rows of one step at each call for updates. `fail` makes a site not answer, as when one is down.
class Landing extends Homes {
  constructor(instance: ConstructorParameters<typeof Homes>[0], private readonly mode: string) { super(instance); }
  private coverage(step: number): Coverage {
    const partial = step >= 3;
    if (this.mode === "crowd") return { sites: ["Coldwell Banker", "FSBO.com", "Xome"].map((name, i) => ({ name, kind: "sale", reported: 700, read: step * [91, 10, 212][i]!, complete: false, why_not: null, leaves_out: null })), records: null, looks_wrong: [], partial, summary: partial ? "Xome says 700 homes for sale match and 636 were read." : "" };
    return { sites: NAMES.map((name, i) => ({ name, kind: "rent", reported: 40, read: step > i && !(this.mode === "partial" && i === 1) && this.mode !== "nothing" ? 12 * step : 0, complete: false, why_not: null, leaves_out: null })), records: null, looks_wrong: [], partial, summary: partial ? "Apartment List says 40 homes to rent match and 36 were read (we stop at 40 pages of one list)." : "" };
  }
  // Off the market takes longer than anything on its way for the list before, as it does live.
  override search: Homes["search"] = async (where, ...rest) => {
    if (this.mode === "busy" && rest[1] === 12) throw new NoPlace("too_many_cities", "Too many new cities.", "Many people are searching new cities right now. Try this one again in a minute."); // the view's own searches, not what fills the list
    if (where.looking_to === "off_market") await new Promise((resume) => setTimeout(resume, 1200)); return Homes.prototype.search.call(this, where, ...rest);
  };
  override updates: Homes["updates"] = async (where, asked, limit, marker, shown, { round = 1 } = {}) => {
    const step = Math.min(3, marker + 1), further = this.mode === "further" && round === 1;
    await new Promise((resume) => setTimeout(resume, this.mode === "slow" ? 600_000 : 500));
    if (this.mode === "broken") throw new Error("cut off");
    const all = await this.search(where, asked, Math.max(25, limit)), ids = await this.query<{ home_id: string }>(`SELECT home_id FROM listings WHERE page::INTEGER <= ${further ? Math.min(step, 2) : step}`);
    const now = all.homes.filter((h) => h.status === "not_listed" || this.mode !== "none" && ids.some((i) => i.home_id === h.home_id) && !(this.mode === "swap" && step >= 2 && h.home_id === "x:3")).slice(0, limit), done = step === 3;
    // Far more fit than a list holds, and all of it has been read: ?scene=many.
    if (this.mode === "many") return { replaced: "m:0" in shown && all.homes.some((h) => h.home_id === "n:0") ? { "m:0": "n:0" } : {}, homes: all.homes.slice(0, limit).filter((h) => shown[h.home_id] !== versionOf(h)), order: all.homes.slice(0, limit).map((h) => h.home_id), total_matches: all.total_matches, known_matches: all.known_matches, marker: 3, done: true, next_round: null, still_loading: [], could_not_read: [], coverage: this.coverage(3) };
    const replaced: Record<string, string> = this.mode === "swap" && step >= 2 ? { "x:3": "x:4" } : {}; // a better listing of the third home
    return { replaced, homes: now.filter((h) => shown[h.home_id] !== versionOf(h)), order: now.map((h) => h.home_id).reverse(), total_matches: now.length, known_matches: now.filter((h) => h.criteria.every((c) => !c.must_have || c.result === "met")).length, marker: step, done, next_round: further ? 2 : null,
      still_loading: done ? [] : this.mode === "partial" && step === 2 ? [`${NAMES[0]} (2 pages)`] : [`${NAMES[1]} (3 pages)`, ...(step < 2 ? [`${NAMES[0]} (2 pages)`] : [])], could_not_read: step >= 2 && ["partial", "nothing"].includes(this.mode) ? ["Rentable (1 page)"] : [], coverage: this.coverage(step) };
  };
}

export async function serve(port = 3200) {
  const instance = await database(true), places = await Places.open(instance, "..");
  await new Homes(instance).query(`INSERT INTO listings BY NAME SELECT home_id, building_name, address, latitude, longitude, bedrooms, bedrooms_max, bathrooms, sqft, price_usd, price_max_usd, property_type, year_built, features,
      CASE WHEN has_photo THEN concat('https://cdn.apartmentlist.com/', split_part(home_id, ':', 2), '.png') END AS photo_url, step::VARCHAR AS page, 'apartmentlist' AS source, 'https://www.apartmentlist.com/' || home_id AS source_url,
      'for_rent' AS status, CASE WHEN price_max_usd > price_usd THEN 'building' ELSE 'unit' END AS listing_level, 'Austin' AS city, 'TX' AS state, '78702' AS zip_code, 'rent_monthly' AS price_kind, now() AS fetched_at,
      {'listing': {'all_photos': [{'id': split_part(home_id, ':', 2)}, {'id': 'kitchen'}, {'id': 'garden'}, {'id': '../no'}]}}::JSON::VARIANT AS facts
    FROM (VALUES ${ROWS}) t(home_id, building_name, address, latitude, longitude, bedrooms, bedrooms_max, bathrooms, sqft, price_usd, price_max_usd, property_type, year_built, has_photo, features, step)`);
  // What the switch above the list leads to: one home for sale, and one on record that no site lists.
  await new Homes(instance).query(`INSERT INTO listings BY NAME SELECT 'x:9' AS home_id, '901 Chicon St' AS address, 30.2690 AS latitude, -97.7215 AS longitude, 3 AS bedrooms, 2.0 AS bathrooms, 1540 AS sqft, 589000 AS price_usd,
      'single-family' AS property_type, 1961 AS year_built, ['Pets allowed', 'Yard'] AS features, '1' AS page, 'xome' AS source, 'https://www.xome.com/x9' AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Austin' AS city, 'TX' AS state,
      '78702' AS zip_code, 'list' AS price_kind, now() AS fetched_at`);
  await new Homes(instance).query(`INSERT INTO records BY NAME SELECT 'r1' AS record_id, now() AS fetched_at, '1505 Garden St' AS street, 'Austin' AS city, 'TX' AS state, '78702' AS zip_code, 30.2560 AS latitude, -97.7270 AS longitude, 3 AS bedrooms,
      2.0 AS bathrooms, 1320 AS sqft, 1938 AS year_built, 'single-family' AS property_type, [] AS features, 412000 AS last_sold_usd, DATE '2019-05-02' AS last_sold_date, '1505 garden st|78702' AS address_key, 'austin' AS city_key`);
  // ?scene=crowd: a list as long as a real one to buy, half of it close together, which is when the head of the list and the map fill up.
  await new Homes(instance).query(`INSERT INTO listings BY NAME SELECT 'c:' || i AS home_id, (1200 + i * 37) || ' Pecan St' AS address, 30.268 + CASE WHEN i % 2 = 0 THEN 0.012 ELSE 0.09 END * sin(i * 2.4) * (i % 7 + 1) / 7 AS latitude,
      -97.727 + CASE WHEN i % 2 = 0 THEN 0.012 ELSE 0.07 END * cos(i * 2.4) * (i % 7 + 1) / 7 AS longitude, 3 AS bedrooms, 2.0 AS bathrooms, 1200 + i * 11 AS sqft, 450000 - i * 4100 AS price_usd, 'single-family' AS property_type, 1960 + i AS year_built,
      ['Garage'] AS features, (1 + i // 9)::VARCHAR AS page, ['xome', 'coldwellbanker', 'fsbo'][i % 3 + 1] AS source, 'https://www.xome.com/c' || i AS source_url, 'https://cdn.apartmentlist.com/c.png' AS photo_url, 'for_sale' AS status, 'unit' AS listing_level,
      'Manor' AS city, 'TX' AS state, '78653' AS zip_code, 'list' AS price_kind, now() AS fetched_at FROM range(26) t(i)`);
  // ?scene=many: 160 houses all over a town, a tower with 14 condos at one point, and a house that a second site gives another size.
  await new Homes(instance).query(`INSERT INTO listings BY NAME SELECT 'm:' || i AS home_id, (300 + i * 7) || CASE WHEN i >= 160 THEN ' Main St Apt ' || i ELSE ' Heather St' END AS address, 30.4400 + CASE WHEN i < 160 THEN 0.032 * sin(i * 2.399) * sqrt(i / 160) ELSE 0 END AS latitude,
      -97.6200 + CASE WHEN i < 160 THEN 0.036 * cos(i * 2.399) * sqrt(i / 160) ELSE 0.004 END AS longitude, 2 + i % 4 AS bedrooms, 2.0 AS bathrooms, 1100 + i * 9 AS sqft, 239000 + (i * 37 % 160) * 3100 AS price_usd, CASE WHEN i >= 160 THEN 'condo' ELSE 'single-family' END AS property_type,
      1970 + i % 50 AS year_built, ['Garage'] AS features, '1' AS page, 'xome' AS source, 'https://www.xome.com/m' || i AS source_url, 'https://cdn.apartmentlist.com/c.png' AS photo_url, 'for_sale' AS status, 'unit' AS listing_level, 'Pflugerville' AS city, 'TX' AS state,
      '78660' AS zip_code, 'list' AS price_kind, now() AS fetched_at FROM range(174) t(i)`);
  await new Homes(instance).query(`INSERT INTO listings BY NAME SELECT 'n:0' AS home_id, '300 Heather Street' AS address, 30.44 AS latitude, -97.62 AS longitude, 3 AS bedrooms, 2.0 AS bathrooms, 1350 AS sqft, 245000 AS price_usd, '1' AS page, 'coldwellbanker' AS source,
      'https://www.coldwellbankerhomes.com/n0' AS source_url, 'for_sale' AS status, 'unit' AS listing_level, 'Pflugerville' AS city, 'TX' AS state, '78660' AS zip_code, 'list' AS price_kind, now() AS fetched_at`);
  await new Homes(instance).query("CREATE OR REPLACE MACRO placed_address(p_address) AS TABLE SELECT 30.2672 AS latitude, -97.7431 AS longitude, p_address AS matched"); // the Census Bureau is not asked
  const script = async (from: string) => (await build({ entryPoints: [from], bundle: true, format: "esm", target: "es2022", write: false })).outputFiles[0]!.text;
  const [page, chat] = await Promise.all([script("test/view.host.ts"), script("test/chat.host.ts")]);
  const anywhere = await MadeUpHomes.create(); // for whole chats (test/chat.check.ts): made-up homes in whatever place is asked for
  const app = createMcpExpressApp({ host: "127.0.0.1" });
  app.post("/mcp/:mode", async (req, res) => {
    const server = createServer(req.params.mode === "chat" ? anywhere : new Landing(instance, req.params.mode!), undefined, places), transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp/:mode", (_req, res) => { res.status(405).end(); });
  app.get("/host.js", (_req, res) => { res.type("js").send(page); });
  app.get("/chat.js", (_req, res) => { res.type("js").send(chat); });
  app.get(["/chat", "/c/:id"], (_req, res) => { res.type("html").send(readFileSync("test/chat.html", "utf8")); });
  app.get("/sandbox", (_req, res) => { res.type("html").send(readFileSync("test/sandbox.html", "utf8")); });
  app.get("/", (_req, res) => { res.type("html").send(`<!doctype html><meta name="viewport" content="width=device-width"><title>Stand-in</title><style>body{margin:0;font:16px system-ui}body.dark{background:#212121}#chat{max-width:720px;margin:0 auto;padding:16px}iframe{width:100%;border:1px solid #8884;border-radius:16px;display:block}body.full #chat{max-width:none;padding:0}body.full iframe{height:100vh!important;border:0;border-radius:0}</style><div id="chat"></div><script type="module" src="/host.js"></script>`); });
  return new Promise<{ close: () => void }>((ready, no) => { const http = app.listen(port, "127.0.0.1", (taken?: Error) => taken ? no(taken) : ready({ close: () => { http.closeAllConnections(); http.close(); } })); });
}
if (process.argv[1]?.endsWith("view.mts")) { await serve(); console.log("http://127.0.0.1:3200/?scene=list"); }
