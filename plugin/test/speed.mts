// How long every step of the plugin takes, and how often a search repeats it. For looking at, never read by the server.
//   npx tsx test/speed.mts          the steps that need no network, on made-up homes
//   npx tsx test/speed.mts live     whole searches on the live sites, each from an empty database; run it with UV_THREADPOOL_SIZE=128
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Homes, type Wants } from "../src/homes.js";
import { Places } from "../src/query.js";
import { walks } from "../src/walk.js";
import type { Where } from "../src/plan.js";

const now = () => performance.now(), ms = (n: number) => Math.round(n);
const median = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
type Row = Record<string, string | number | null>;
const show = (title: string, rows: Row[]) => { console.log(`\n## ${title}`); console.table(rows); };

// The first time, and the middle of a few more.
async function time(step: string, doing: () => Promise<unknown>, again = 4): Promise<Row> {
  const took: number[] = [];
  for (let i = 0; i <= again; i++) { const began = now(); await doing(); took.push(now() - began); }
  return { step, first_ms: ms(took[0]!), usual_ms: again ? ms(median(took.slice(1))) : null };
}

// Counts and times the private steps of a search, without the code having to know.
type Counted = Record<string, { n: number; total: number; longest: number }>;
function count(homes: Homes): Counted {
  const counted: Counted = {};
  for (const step of ["rank", "look", "askRecords"]) {
    const was = (homes as any)[step].bind(homes), about = (counted[step] = { n: 0, total: 0, longest: 0 });
    (homes as any)[step] = async (...given: unknown[]) => { const began = now(); try { return await was(...given); } finally { const took = now() - began; about.n++; about.total += took; about.longest = Math.max(about.longest, took); } };
  }
  return counted;
}

const AUSTIN: Where = { city: "Austin", state: "TX", looking_to: "rent" };
const WANTS: Wants = { must_have: { min_bedrooms: 2, max_price_usd: 2400, features: ["pets_allowed"] }, nearby: [{ kind: "park", max_miles: 1 }] };

async function offline() {
  const { database } = await import("./database.js");
  const instance = await database(true), homes = new Homes(instance);
  const areas: Row[] = [];
  areas.push(await time("find_areas: city, 2 kinds of place", () => homes.findAreas({ state: "TX", city: "Austin" }, [{ kind: "park", min_count: 3 }, { kind: "train_station" }], 6)));
  areas.push(await time("find_areas: a whole state, 4 kinds of place", () => homes.findAreas({ state: "TX" }, [{ kind: "school", detail: "high" }, { kind: "park", min_count: 3 }, { kind: "grocery" }, { kind: "hospital", max_miles: 5 }], 6)));
  areas.push(await time("find_areas: a whole state, 3 facts", () => homes.findAreas({ state: "CA" }, [], 6, [{ fact: "rent_usd", max: 2500 }, { fact: "walkability", min: 12 }, { fact: "flood_risk", max: 40 }])));
  let map!: Places;
  areas.push(await time("open the map's process", async () => { map = await Places.open(undefined, undefined, ".."); }, 0));
  areas.push(await time("query_places: tags, whole country", () => map.ask("SELECT zip_code, city, state, home_value FROM areas WHERE kind = 'zip' AND list_has_all(tags, ['walkable', 'by_the_train']) AND list_has_any(tags, ['near_beach', 'near_lake']) ORDER BY home_value LIMIT 20")));
  areas.push(await time("query_places: areas like 78704", () => map.ask("SELECT * FROM alike WHERE zip_code = '78704' LIMIT 10")));
  areas.push(await time("query_places: the nearest of a kind, whole country", () => map.ask("SELECT zip_code, miles FROM nearby WHERE kind = 'hospital' ORDER BY miles DESC NULLS LAST LIMIT 10")));
  show("The map", areas);

  // Made-up homes around Austin, three to a street number so that some merge.
  const homes_ = async (n: number) => {
    await homes.query("DELETE FROM listings");
    await homes.query(`INSERT INTO listings BY NAME SELECT concat('a:', i) AS home_id, 'p' AS page, CASE WHEN i % 2 = 0 THEN 'apartmentlist' ELSE 'rentable' END AS source, concat('https://a.example/', i) AS source_url, 'for_rent' AS status, 'unit' AS listing_level,
      concat(100 + i // 2, ' ', ['Alder', 'Birch', 'Cedar', 'Elm', 'Fir'][1 + i % 5], ' Street') AS address, 'Austin' AS city, 'TX' AS state, ['78701', '78702', '78703', '78704', '78745'][1 + (i // 2) % 5] AS zip_code,
      30.2 + (hash(i // 2) % 1000) / 5000 AS latitude, -97.8 + (hash(i // 2 + 7) % 1000) / 5000 AS longitude, 1 + i % 4 AS bedrooms, 1 + i % 4 AS bedrooms_max, (1200 + (hash(i) % 2500))::INTEGER AS price_usd, (1200 + (hash(i) % 2500))::INTEGER AS price_max_usd,
      ['Pet Friendly', 'Dishwasher', 'Garage'] AS features, 'rent_monthly' AS price_kind, now() AS fetched_at FROM range(${n}) t(i)`);
  };
  const records = (n: number) => homes.query(`INSERT INTO records BY NAME SELECT concat('r', i) AS record_id, concat(1 + i // 8, ' ', ['Oak', 'Pine', 'Ash', 'Maple', 'Olive', 'Lake', 'Hill', 'Mill'][1 + i % 8], ' Avenue') AS street, 'Austin' AS city, 'TX' AS state, ['78701', '78702', '78703', '78704', '78745'][1 + i % 5] AS zip_code, city_key('Austin') AS city_key,
      concat(street_key(concat(1 + i // 8, ' ', ['Oak', 'Pine', 'Ash', 'Maple', 'Olive', 'Lake', 'Hill', 'Mill'][1 + i % 8], ' Avenue')), '|', ['78701', '78702', '78703', '78704', '78745'][1 + i % 5]) AS address_key, 30.2 + (hash(i) % 1000) / 5000 AS latitude, -97.8 + (hash(i + 7) % 1000) / 5000 AS longitude, 1 + i % 5 AS bedrooms, 1000 + i % 2000 AS sqft, 1990 AS year_built, now() AS fetched_at FROM range(${n}) t(i)`);
  const merge: Row[] = [];
  for (const n of [300, 1000, 2000]) { await homes_(n); merge.push(await time(`merge and rank ${n} listings, no wishes`, () => homes.search(AUSTIN, {}, 12))); merge.push(await time(`merge and rank ${n} listings, 3 wishes and a park`, () => homes.search(AUSTIN, WANTS, 12))); }
  const { homes: found } = await homes.search(AUSTIN, WANTS, 12), ids = found.map((h) => h.home_id);
  merge.push(await time("show_homes: 12 homes by id, every kind of place", () => homes.byIds(ids, WANTS)));
  merge.push(await time("what is outside 12 doors", () => walks(map, found)));
  for (const n of [50_000, 150_000]) { await homes.query("DELETE FROM records"); await records(n); merge.push(await time(`any home on record: ${n.toLocaleString("en-US")} records and 2,000 listings`, () => homes.search({ ...AUSTIN, looking_to: "any" }, WANTS, 12), 2)); }
  show("Merging homes", merge);
  show("Size", [{ step: "widget page, KB", size: ms(statSync("dist/widget.html").size / 1000) }, { step: "12 homes in full, KB", size: ms(JSON.stringify(found).length / 1000) }]);
  map.close();
}

const SEARCHES: Record<string, [Where, Wants, Wants]> = {
  "Austin rent, 2+ beds, $2,400, pets, park": [AUSTIN, WANTS, { ...WANTS, must_have: { ...WANTS.must_have, max_price_usd: 2000 } }],
  "Austin rent, nothing else": [AUSTIN, {}, { must_have: { min_bedrooms: 2 } }],
  "78704 buy, up to $900,000": [{ state: "TX", zip_code: "78704", looking_to: "buy" }, { must_have: { max_price_usd: 900_000 } }, { must_have: { max_price_usd: 700_000 } }],
  "4 Chicago ZIP codes, rent, by a station": [{ state: "IL", zip_codes: ["60614", "60657", "60647", "60622"], looking_to: "rent" }, { nearby: [{ kind: "train_station", max_miles: 0.5 }] }, { must_have: { max_price_usd: 2500 }, nearby: [{ kind: "train_station", max_miles: 0.5 }] }],
  "Tulsa, any home on record, 3+ beds": [{ city: "Tulsa", state: "OK", looking_to: "any" }, { must_have: { min_bedrooms: 3 } }, { must_have: { min_bedrooms: 3, features: ["garage"] } }],
  "Marfa, buy": [{ city: "Marfa", state: "TX", looking_to: "buy" }, {}, { must_have: { max_price_usd: 300_000 } }],
};

async function search(homes: Homes, where: Where, wants: Wants) {
  const began = now(), first = await homes.search(where, wants, 12), first_ms = now() - began;
  let marker = first.marker, shown: Record<string, string> = {}, updates = 0, loading = first.still_loading.length > 0;
  while (loading) { const next = await homes.updates(where, wants, 12, marker, shown); marker = next.marker; loading = !next.done; updates++; for (const h of next.homes) shown[h.home_id] = "seen"; }
  return { first_ms: ms(first_ms), done_ms: ms(now() - began), updates, first_fit: first.total_matches, last: await homes.search(where, wants, 12) };
}

async function live() {
  mkdirSync("data", { recursive: true });
  const fresh = async (name: string) => { const path = `data/speed-${name}.duckdb`; for (const file of [path, `${path}.wal`]) if (existsSync(file)) rmSync(file); return Homes.open(path, true); };
  const whole: Row[] = [], steps: Row[] = [], tasks: Row[] = [];
  let n = 0;
  for (const [name, [where, wants, narrower]] of Object.entries(SEARCHES)) {
    const opened = now(), homes = await fresh(`${n++}`), open_ms = ms(now() - opened), counted = count(homes);
    const { last, ...took } = await search(homes, where, wants), spent = structuredClone(counted);
    let began = now(); await homes.search(where, wants, 12); const again_ms = ms(now() - began);
    began = now(); const cheaper = await homes.search(where, narrower, 12); const narrower_ms = ms(now() - began);
    whole.push({ search: name, open_ms, ...took, places: last.homes_in_area, fit: last.total_matches, again_ms, narrower_ms, narrower_loads: cheaper.still_loading.length, not_read: last.could_not_read.join("; ") || "-", partial: last.coverage.partial ? "yes" : "no" });
    for (const [step, s] of Object.entries(spent)) steps.push({ search: name, step, times: s.n, total_ms: ms(s.total), each_ms: s.n ? ms(s.total / s.n) : 0, longest_ms: ms(s.longest) });
    tasks.push(...(await homes.query<Row>(`SELECT ? AS search, source, split_part(task, '|', 1) AS kind, count(*)::INTEGER AS tasks, count(*) FILTER (state = 'failed')::INTEGER AS failed,
      median(date_diff('millisecond', asked_at, started_at))::INTEGER AS wait_ms, median(date_diff('millisecond', started_at, finished_at))::INTEGER AS usual_ms, max(date_diff('millisecond', started_at, finished_at))::INTEGER AS longest_ms,
      max(date_diff('millisecond', (SELECT min(asked_at) FROM fetch_tasks), finished_at))::INTEGER AS last_landed_ms FROM fetch_tasks GROUP BY ALL ORDER BY source, kind`, [name])));
    const errors = await homes.query<Row>("SELECT source, left(error, 90) AS error, count(*)::INTEGER AS n FROM fetch_tasks WHERE state = 'failed' GROUP BY ALL ORDER BY n DESC LIMIT 5");
    if (errors.length) show(`${name}: what failed`, errors);
  }
  show("Whole searches", whole); show("What a search does over and over", steps); show("Fetching", tasks);
  // Three people at once, on one server.
  const homes = await fresh("together"), three = Object.entries(SEARCHES).slice(1, 4);
  show("Three searches at once", await Promise.all(three.map(async ([name, [where, wants]]) => { const { last, ...took } = await search(homes, where, wants); return { search: name, ...took, fit: last.total_matches }; })));
}

const wanted = process.argv[2];
if (wanted === "live") { process.chdir(fileURLToPath(new URL("../..", import.meta.url))); await live(); } else await offline();
process.exit(0);
