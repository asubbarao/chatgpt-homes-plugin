// Everything the tools ask of the homes table. All matching happens here, in SQL.
import { createHash } from "node:crypto";
import { DuckDBInstance, type DuckDBValue } from "@duckdb/node-api";
import { z } from "zod";
import { liveRunner } from "./fetch.js";
import { plan, zipTasks, type Area, type Filters, type Plan } from "./plan.js";
import { reader, withConnection, type Runner } from "./runner.js";

// What people ask for, and how listing sites word it. Sites use hundreds of phrasings for the same thing.
const FEATURES = {
  pets_allowed: "pet[- ]?friendly|pets? (allowed|welcome|ok)|dogs? (allowed|ok)|cats? (allowed|ok)|(dog|bark|pet) parks?",
  in_unit_laundry: "in[- ]?unit (laundry|washer)|washer (and|&) dryer in|in[- ]home washer",
  garage: "garage",
  parking: "parking|garage|carport",
  pool: "\\bpool\\b",
  gym: "gym|fitness",
  air_conditioning: "air condition|central air|\\ba/?c\\b",
  dishwasher: "dishwasher",
  balcony_or_patio: "balcon|patio",
  hardwood_floors: "hardwood",
  walk_in_closet: "walk[- ]?in closet",
  fireplace: "fireplace",
  elevator: "elevator",
  furnished: "^furnished",
  ev_charging: "\\bev\\b|electric (vehicle|car)",
  yard: "\\byard|backyard",
} as const;
// The kinds of place in the static layer (db/static) a home can be asked to be near.
const KINDS = ["school", "college", "grocery", "small_grocery", "pharmacy", "hospital", "library", "park", "nature_reserve", "playground", "dog_park",
  "train_station", "bus_stop", "ferry_terminal", "airport"] as const;
const featureNames = Object.keys(FEATURES) as (keyof typeof FEATURES)[];

export const criteriaShape = {
  max_price_usd: z.number().positive().optional().describe("Most they will pay: monthly rent when renting, asking price when buying."),
  min_price_usd: z.number().positive().optional(),
  min_bedrooms: z.number().min(0).optional().describe("0 means a studio is fine."),
  min_bathrooms: z.number().min(0).optional(),
  min_sqft: z.number().positive().optional(),
  min_year_built: z.number().int().optional(),
  property_types: z.array(z.enum(["single-family", "condo", "townhouse", "multi-family", "apartment"])).optional(),
  features: z.array(z.enum(featureNames as [keyof typeof FEATURES, ...(keyof typeof FEATURES)[]])).optional().describe("Put anything not in this list in other_wishes."),
};
const requirements = z.object(criteriaShape);

export const wantsShape = {
  must_have: requirements.optional().describe("Requirements. A home that fails one is left out. A home with no data on one is kept and marked not_known."),
  nice_to_have: requirements.optional().describe("Preferences. They affect the order and are reported, but never remove a home."),
  near: z.object({
    label: z.string().describe("The place as the person named it, e.g. 'Penn Station'."),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    max_miles: z.number().positive().max(100),
  }).optional().describe("One named place the home should be close to. Straight-line distance. Use a place the person named, never their own location."),
  nearby: z.array(z.object({
    kind: z.enum(KINDS),
    max_miles: z.number().positive().max(5).default(1),
  })).optional().describe("Kinds of place the home must have close by, whether or not its listing says so. Straight-line distance. school is where a school is, not which one a home is assigned to; having no bus_stop on file is weaker evidence than having one."),
  other_wishes: z.array(z.string()).max(10).optional().describe("Anything else they asked for that no other field covers, in their words, e.g. 'quiet street'. Reported as not_known, so nothing they asked for is lost."),
};
const wants = z.object(wantsShape);
export type Wants = z.infer<typeof wants>;

export const areaShape = {
  city: z.string().min(1).describe("City to search, e.g. Austin. If they gave only a ZIP code, the city it is in."),
  state: z.string().length(2).describe("Two-letter state code."),
  zip_code: z.string().regex(/^\d{5}$/).optional().describe("Only homes in this ZIP code."),
  looking_to: z.enum(["rent", "buy", "any"]).describe("rent or buy: only homes a listing site shows for that today. any: every home on record in the area, listed or not; ones not on the market have no price."),
};

export const criterionResult = z.object({
  ask: z.string(),
  result: z.enum(["met", "missed", "not_known"]),
  must_have: z.boolean(),
  detail: z.string().nullable(),
});
export const home = z.object({
  home_id: z.string(),
  source: z.string(),
  source_url: z.string().nullable(),
  as_of: z.string(),
  status: z.string().nullable().describe("for_rent, for_sale, or not_listed: on record but no listing site we read shows it."),
  building_name: z.string().nullable(),
  unit: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  zip_code: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  property_type: z.string().nullable(),
  bedrooms: z.number().nullable(),
  bedrooms_max: z.number().nullable(),
  bathrooms: z.number().nullable(),
  bathrooms_max: z.number().nullable(),
  sqft: z.number().nullable(),
  sqft_max: z.number().nullable(),
  lot_sqft: z.number().nullable(),
  year_built: z.number().nullable(),
  price_usd: z.number().nullable(),
  price_max_usd: z.number().nullable(),
  price_kind: z.string().nullable(),
  price_includes_fees: z.boolean().nullable(),
  last_sold_usd: z.number().nullable(),
  last_sold_date: z.string().nullable(),
  photo_url: z.string().nullable(),
  features: z.array(z.string()),
  miles_away: z.number().nullable(),
  nearby: z.array(z.object({ kind: z.string(), name: z.string().nullable(), miles: z.number() })),
  listed_on: z.array(z.object({ source: z.string(), url: z.string(), price_usd: z.number().nullable(), price_max_usd: z.number().nullable(), as_of: z.string() })),
  criteria: z.array(criterionResult),
});
export type Home = z.infer<typeof home>;

type Criterion = { ask: string; must_have: boolean; sql: string; values: DuckDBValue[]; nearby?: string };

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

// A missing fact makes a comparison NULL, which is exactly "not known". Some sites list a whole building
// as a range. It has a home this large if its largest one is, but if only its cheapest home is in
// budget we cannot tell whether that is the one they want, so that is "not known" too.
function atLeast(ask: string, must_have: boolean, column: string, value: number): Criterion {
  return {
    ask, must_have, values: [value, value],
    sql: `CASE WHEN ${column} >= ? THEN true WHEN coalesce(${column}_max, ${column}) < ? THEN false WHEN listing_level = 'building' AND ${column} IS NOT NULL THEN true END`,
  };
}

function requirementCriteria(asked: z.infer<typeof requirements> | undefined, must: boolean): Criterion[] {
  if (!asked) return [];
  const found: Criterion[] = [];
  if (asked.max_price_usd !== undefined) found.push({
    ask: `up to ${money(asked.max_price_usd)}`, must_have: must,
    sql: "CASE WHEN coalesce(price_max_usd, price_usd) <= ? THEN true WHEN price_usd > ? THEN false END", values: [asked.max_price_usd, asked.max_price_usd],
  });
  if (asked.min_price_usd !== undefined) found.push({
    ask: `at least ${money(asked.min_price_usd)}`, must_have: must,
    sql: "CASE WHEN price_usd >= ? THEN true WHEN coalesce(price_max_usd, price_usd) < ? THEN false END", values: [asked.min_price_usd, asked.min_price_usd],
  });
  if (asked.min_bedrooms !== undefined) found.push(atLeast(asked.min_bedrooms === 0 ? "studio or larger" : `${asked.min_bedrooms}+ bedrooms`, must, "bedrooms", asked.min_bedrooms));
  if (asked.min_bathrooms !== undefined) found.push(atLeast(`${asked.min_bathrooms}+ bathrooms`, must, "bathrooms", asked.min_bathrooms));
  if (asked.min_sqft !== undefined) found.push(atLeast(`${asked.min_sqft.toLocaleString("en-US")}+ sq ft`, must, "sqft", asked.min_sqft));
  if (asked.min_year_built !== undefined) found.push({ ask: `built ${asked.min_year_built} or later`, must_have: must, sql: "year_built >= ?", values: [asked.min_year_built] });
  if (asked.property_types?.length) {
    found.push({
      ask: asked.property_types.join(" or "), must_have: must,
      sql: `property_type IN (${asked.property_types.map(() => "?").join(", ")})`, values: asked.property_types,
    });
  }
  for (const feature of asked.features ?? []) {
    // Listings name what a home has, not what it lacks, so an unlisted feature is unknown, not missing.
    found.push({
      ask: feature.replaceAll("_", " "), must_have: must,
      sql: "CASE WHEN len(list_filter(features, lambda f: regexp_matches(f, ?, 'i'))) > 0 THEN true END", values: [FEATURES[feature]],
    });
  }
  return found;
}

// What a listing site may be asked for: requirements only, never a preference. A budget for renting or buying says nothing
// about the other, so with looking_to any no price is sent.
export function filtersFor(where: Area, { must_have: must }: Wants): Filters {
  const priced = where.looking_to !== "any";
  return {
    zip_code: where.zip_code,
    min_price: priced && must?.min_price_usd !== undefined ? Math.floor(must.min_price_usd) : undefined,
    max_price: priced && must?.max_price_usd !== undefined ? Math.ceil(must.max_price_usd) : undefined,
    min_bedrooms: must?.min_bedrooms ? Math.ceil(must.min_bedrooms) : undefined,
    property_types: must?.property_types?.length ? must.property_types : undefined,
  };
}

const MILES = "miles_between(latitude, longitude, ?::DOUBLE, ?::DOUBLE)";

function criteriaFor(asked: Wants): Criterion[] {
  const near = asked.near;
  return [
    ...requirementCriteria(asked.must_have, true),
    ...(near ? [{
      ask: `within ${near.max_miles} mi of ${near.label}`, must_have: true,
      sql: `${MILES} <= ?`, values: [near.latitude, near.longitude, near.max_miles],
    }] : []),
    ...(asked.nearby ?? []).map(({ kind, max_miles }) => ({
      ask: `${kind.replaceAll("_", " ")} within ${max_miles} mi`, must_have: true, nearby: kind,
      sql: "CASE WHEN map_known THEN coalesce(list_filter(nearby, lambda n: n.kind = ?)[1].miles <= ?, false) END", values: [kind, max_miles],
    })),
    ...requirementCriteria(asked.nice_to_have, false),
    ...(asked.other_wishes ?? []).map((ask) => ({ ask, must_have: false, sql: "NULL::BOOLEAN", values: [] })),
  ];
}

// One row per home with `checks`, a list of true / false / NULL in the order of `criteria`.
function checkedHomes(criteria: Criterion[], asked: Wants, from: string, fromValues: DuckDBValue[]) {
  const near = asked.near;
  return {
    sql: `
      SELECT home_id, source, source_url, strftime(fetched_at, '%Y-%m-%d') AS as_of, status,
             building_name, unit, address, city, state, zip_code, latitude, longitude, property_type,
             bedrooms, bedrooms_max, bathrooms, bathrooms_max, sqft, sqft_max, lot_sqft, year_built,
             price_usd, price_max_usd, price_kind, price_includes_fees, last_sold_usd, strftime(last_sold_date, '%Y-%m-%d') AS last_sold_date, photo_url,
             features, nearby, listed_on, place_id,
             ${near ? `round(${MILES}, 2)` : "NULL::DOUBLE"} AS miles_away,
             [${criteria.map((c) => `(${c.sql})::BOOLEAN`).join(", ")}]::BOOLEAN[] AS checks
      FROM ${from}`,
    values: [
      ...(near ? [near.latitude, near.longitude] : []),
      ...criteria.flatMap((c) => c.values),
      ...fromValues,
    ],
  };
}

const passes = (criteria: Criterion[], skip?: number) =>
  criteria.flatMap((c, i) => (c.must_have && i !== skip ? [`checks[${i + 1}] IS DISTINCT FROM false`] : [])).join(" AND ") || "true";

function detail(criterion: Criterion, row: Record<string, any>): string | null {
  const nearest = criterion.nearby && row.nearby.find((n: { kind: string }) => n.kind === criterion.nearby);
  return nearest ? `${nearest.name ?? "unnamed"}, ${nearest.miles} mi` : null;
}

// How much of what there is this answer has read.
export const coverageShape = z.object({
  sites: z.array(z.object({
    name: z.string(), kind: z.enum(["rent", "sale"]),
    reported: z.number().nullable().describe("Listings the site itself says match, by the requirements it can filter on. Null: it does not say."),
    read: z.number(), complete: z.boolean().describe("Every page was read, and they held about as many homes as the site says."),
    why_not: z.string().nullable(), leaves_out: z.string().nullable().describe("Homes that could fit but that this site was not asked for."),
  })),
  records: z.object({ expected: z.number().nullable(), read: z.number(), complete: z.boolean() }).nullable().describe("Home records read, against the homes the Census Bureau counts in the same ZIP codes."),
  looks_wrong: z.array(z.string()).describe("Numbers that cannot be right, so part of this answer is probably missing."),
  partial: z.boolean().describe("True: this is not everything there is. Tell the person."),
  summary: z.string(),
});
export type Coverage = z.infer<typeof coverageShape>;
type Site = Coverage["sites"][number] & { whole_city: boolean };

const count = (n: number) => n.toLocaleString("en-US");
// Judged only once nothing more is coming: until then every number is low.
export function judge(sites: Site[], records: Coverage["records"], addresses: number, city: string, done: boolean): Coverage {
  const looks_wrong: string[] = [], read = sites.reduce((sum, s) => sum + s.read, 0);
  if (done) {
    for (const s of sites) if (s.why_not?.startsWith("every page") && s.reported! >= 10 && s.read < s.reported! / 2) looks_wrong.push(`${s.name} says ${count(s.reported!)} homes and every page was read, but only ${count(s.read)} were on them`);
    if (records?.complete && records.expected !== null && records.expected >= 200 && records.read < records.expected / 4) looks_wrong.push(`only ${count(records.read)} home records were found for about ${count(records.expected)} homes`);
    if (sites.length && sites.every((s) => s.whole_city) && addresses >= 20_000 && read < addresses / 10_000) looks_wrong.push(`only ${count(read)} listings were found in ${city}, which has about ${count(addresses)} homes`);
  }
  const short = sites.filter((s) => !s.complete);
  const say = (s: Site) => `${s.name} ${s.reported === null ? "did not say how many homes match" : `says ${count(s.reported)} homes ${s.kind === "rent" ? "to rent" : "for sale"} match`} and ${count(s.read)} ${s.read === 1 ? "was" : "were"} read (${s.why_not})`;
  const parts = [...short.map(say), ...(records && !records.complete ? [done ? "home records of some ZIP codes could not be read" : "home records are still loading"] : []),
    ...sites.filter((s) => s.leaves_out).map((s) => `${s.name} was not asked for ${s.leaves_out}`), ...looks_wrong.map((why) => `something looks wrong: ${why}`)];
  return {
    sites: sites.map(({ whole_city: _, ...s }) => s), records, looks_wrong, partial: parts.length > 0,
    summary: parts.length ? `${parts.join("; ")}.` : "Everything the sites list for this was read.",
  };
}

export type Loading = { marker: number; still_loading: string[]; could_not_read: string[]; coverage: Coverage; done: boolean; first_round: boolean };
export type SearchResult = Omit<Loading, "done" | "first_round"> & {
  homes: Home[];
  total_matches: number;
  homes_in_area: number;
  if_you_drop: { ask: string; homes: number }[];
};
export type Update = Omit<Loading, "first_round"> & {
  homes: Home[];    // the ones that are new or changed
  order: string[];  // every home to show now, best first
  total_matches: number;
};
// A short stamp of what a home says, so that a list on screen is only sent what changed.
export const versionOf = (h: Home) => createHash("md5").update(JSON.stringify(h)).digest("base64url").slice(0, 8);

const HOMES_NEAR = "homes_near(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::JSON::VARCHAR[], ?::JSON::VARCHAR[])";

export class Homes {
  // Without a runner, only the homes already in the file are searched.
  constructor(private readonly instance: DuckDBInstance, private readonly runner?: Runner) {}

  static async open(path: string, live = false): Promise<Homes> {
    const instance = await DuckDBInstance.create(path, live ? { memory_limit: process.env.HOMES_MEMORY ?? "3GB" } : {});
    return new Homes(instance, live ? await liveRunner(instance) : undefined);
  }

  query = <T = Record<string, any>>(sql: string, values: DuckDBValue[] = []) => withConnection(this.instance, (db) => reader(db)<T>(sql, values));

  private toHome(row: Record<string, any>, criteria: Criterion[]): Home {
    return home.parse({
      ...row,
      criteria: criteria.map((c, i) => ({
        ask: c.ask, must_have: c.must_have,
        result: row.checks[i] === null ? "not_known" : row.checks[i] ? "met" : "missed",
        detail: detail(c, row),
      })),
    });
  }

  // Every home in the area, best first: the best `limit`, and any already on screen.
  private async rank(where: Area, asked: Wants, limit: number, shown: string[] = []) {
    const criteria = criteriaFor(asked), kinds = [...new Set((asked.nearby ?? []).map((n) => n.kind))];
    const values: DuckDBValue[] = [where.city, where.state, where.zip_code ?? null, JSON.stringify(kinds), null];
    const status = where.looking_to === "any" ? "" : `WHERE status = '${where.looking_to === "rent" ? "for_rent" : "for_sale"}'`;
    const checked = checkedHomes(criteria, asked, `${HOMES_NEAR} ${status}`, values);
    const count = (condition: string) => `count(DISTINCT place_id) FILTER (WHERE ${condition})::INTEGER`;
    const musts = criteria.flatMap((c, i) => (c.must_have ? [i] : []));
    // On the market first, then fewest unknowns, most wishes met, nearest, cheapest. A place shows its best home.
    const order = `NOT fits, status = 'not_listed', len(list_filter([${musts.map((i) => `checks[${i + 1}]`).join(", ")}]::BOOLEAN[], lambda c: c IS NULL)),
      len(list_filter(checks, lambda c: c)) DESC, miles_away NULLS LAST, price_usd NULLS LAST, home_id`;
    // One statement, so the counts and the homes agree even while more homes are landing.
    const [totals] = await this.query(
      `WITH candidates AS MATERIALIZED (SELECT *, ${passes(criteria)} AS fits FROM (${checked.sql})), best AS (
         SELECT *, row_number() OVER (ORDER BY ${order}) AS rank FROM candidates WHERE fits
         QUALIFY row_number() OVER (PARTITION BY place_id ORDER BY ${order}) = 1 ORDER BY ${order} LIMIT ${limit}),
       showing AS (SELECT * EXCLUDE (rank) FROM best UNION FROM candidates WHERE list_contains(?::JSON::VARCHAR[], home_id)),
       counts AS (
         SELECT ${count("true")} AS homes_in_area, ${count("fits")} AS total_matches,
           [${musts.map((i) => count(passes(criteria, i))).join(", ")}]::INTEGER[] AS without FROM candidates)
       SELECT counts.*, (SELECT list(showing ORDER BY ${order}) FROM showing) AS found FROM counts`, [...checked.values, JSON.stringify(shown)]);
    const total_matches = Number(totals!.total_matches);
    return {
      homes: ((totals!.found ?? []) as Record<string, any>[]).map((row) => this.toHome(row, criteria)),
      total_matches,
      homes_in_area: Number(totals!.homes_in_area),
      if_you_drop: total_matches > 0 ? [] : musts
        .map((i, n) => ({ ask: criteria[i]!.ask, homes: Number(totals!.without[n]) }))
        .filter((drop) => drop.homes > 0)
        .sort((a, b) => b.homes - a.homes),
    };
  }

  // How the question's tasks stand, and how much of what there is they have brought.
  private async look(where: Area, { readings, zips, named }: Plan, addresses: number): Promise<Loading> {
    const rows = this.runner!.rows, ids = JSON.stringify(readings);
    const mine = await rows<{ label: string; source: string; state: string; n: number; landed: string | null; first_round: boolean }>(
      `SELECT label, source, CASE WHEN state IN ('due', 'running') THEN 'loading' ELSE state END AS state, count(*)::INTEGER AS n, max(landed) AS landed, bool_or(area IS NOT NULL AND place <= 1) AS first_round
       FROM fetch_tasks WHERE list_contains(?::JSON::VARCHAR[], area) OR task IN (SELECT unnest(?::JSON::VARCHAR[])) GROUP BY ALL ORDER BY min(place), label`,
      [ids, JSON.stringify([...named])]);
    const [sites, [records]] = await Promise.all([
      rows<Site>("SELECT * EXCLUDE (source) FROM site_coverage(?::JSON::VARCHAR[])", [ids]),
      zips.length ? rows<NonNullable<Coverage["records"]>>("FROM record_coverage(?::JSON::VARCHAR[])", [JSON.stringify(zips)]) : [],
    ]);
    const say = (state: string) => mine.filter((t) => t.state === state).map((t) =>
      t.source === "realestatedataset" ? `home records for ${t.n} ZIP code${t.n === 1 ? "" : "s"}` : t.source === "census" ? t.label : `${t.label} (${t.n} page${t.n === 1 ? "" : "s"})`);
    const loading = mine.filter((t) => t.state === "loading"), done = !loading.length;
    return {
      marker: Math.max(0, ...mine.map((t) => Number(t.landed ?? 0))), still_loading: say("loading"), could_not_read: say("failed"), done,
      first_round: !loading.some((t) => t.first_round), coverage: judge(sites, records ?? null, addresses, where.city, done),
    };
  }

  // Asks for everything the question needs, then reads again each time some of it lands, until `enough` says so.
  private async follow<T>(where: Area, asked: Wants, enough: (loading: Loading) => Promise<T | undefined>, signal?: AbortSignal): Promise<T> {
    if (!this.runner) return (await enough({ marker: 0, still_loading: [], could_not_read: [], done: true, first_round: true, coverage: judge([], null, 0, where.city, true) }))!;
    const { rows, ask } = this.runner, planned = await plan(rows, where, filtersFor(where, asked));
    const [city] = await rows<{ addresses: number }>("SELECT coalesce(sum(homes.total), 0)::INTEGER AS addresses FROM static_zips WHERE zip_code IN (FROM zips_of(?::VARCHAR, ?::VARCHAR))", [where.city, where.state]);
    await ask(planned.tasks);
    for (;;) {
      const landing = this.runner.next(planned.mine, signal); // listens before looking, so nothing lands unheard in between
      try {
        if (where.looking_to !== "any") await this.askRecords(where, planned);
        const answer = await enough(await this.look(where, planned, city!.addresses));
        if (answer !== undefined) return answer;
        await landing.heard;
      } finally { landing.stop(); }
    }
  }

  // The home records of each ZIP code where a listing has landed since last time.
  private async askRecords(where: Area, { zips, named }: Plan) {
    const found = await this.runner!.rows<{ zip_code: string }>("SELECT zip_code FROM listings_in(?::VARCHAR, ?::VARCHAR, ?::VARCHAR) WHERE status = ? AND zip_code IS NOT NULL AND NOT list_contains(?::JSON::VARCHAR[], zip_code) GROUP BY zip_code ORDER BY count(*) DESC, zip_code",
      [where.city, where.state, where.zip_code ?? null, where.looking_to === "rent" ? "for_rent" : "for_sale", JSON.stringify(zips)]);
    const tasks = zipTasks(found.map((row) => row.zip_code));
    zips.push(...found.map((row) => row.zip_code));
    for (const { task } of tasks) named.add(task);
    await this.runner!.ask(tasks);
  }

  // Answers as soon as there is a home that fits, and one we can place if they asked what is near it; or when every site
  // has answered once and none has one; or when nothing more is coming.
  search(where: Area, asked: Wants, limit: number, { signal, heard }: { signal?: AbortSignal; heard?: (loading: Loading) => void } = {}): Promise<SearchResult> {
    const placed = asked.near !== undefined || (asked.nearby ?? []).length > 0;
    return this.follow(where, asked, async (loading) => {
      heard?.(loading);
      const { done, first_round, ...rest } = loading, found = await this.rank(where, asked, limit);
      const enough = found.homes.some((h) => !placed || h.latitude !== null) || (first_round && found.homes_in_area > 0) || done;
      return enough ? { ...found, ...rest } : undefined;
    }, signal);
  }

  // What a list on screen is missing: answers at the next landing after `marker`. `shown` maps each home on screen to its version.
  updates(where: Area, asked: Wants, limit: number, marker: number, shown: Record<string, string>, signal?: AbortSignal): Promise<Update> {
    return this.follow(where, asked, async ({ first_round: _, ...loading }) => {
      if (loading.marker <= marker && !loading.done) return undefined;
      const { homes, total_matches } = await this.rank(where, asked, limit, Object.keys(shown));
      return { ...loading, total_matches, order: homes.map((h) => h.home_id), homes: homes.filter((h) => shown[h.home_id] !== versionOf(h)) };
    }, signal);
  }

  // The homes asked for, in the order asked. An id we do not hold is simply absent.
  async byIds(ids: string[], asked: Wants = {}): Promise<Home[]> {
    const criteria = criteriaFor(asked), wanted = JSON.stringify(ids);
    const areas = await this.query<{ city: string; state: string; zip_code: string | null }>("FROM areas_of(?::JSON::VARCHAR[])", [wanted]);
    const found = new Map((await Promise.all(areas.map(async (a) => {
      const checked = checkedHomes(criteria, asked, HOMES_NEAR, [a.city, a.state, a.zip_code, JSON.stringify(KINDS), wanted]);
      return this.query(checked.sql, checked.values);
    }))).flat().map((row) => [row.home_id, this.toHome(row, criteria)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
}
