// Everything the tools ask of the homes table. All matching happens here, in SQL.
import { DuckDBInstance, type DuckDBConnection, type DuckDBValue } from "@duckdb/node-api";
import { z } from "zod";
import { siteLoader, type Load } from "./loader.js";

// How long a search waits for sources that are still answering before it replies with what it has.
const WAIT_MS = Number(process.env.SEARCH_WAIT_MS ?? 6000);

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
    kind: z.enum(["school", "train_station", "park", "grocery", "hospital"]),
    max_miles: z.number().positive().max(5).default(1),
  })).optional().describe("Kinds of place the home must have close by, whether or not its listing says so. Straight-line distance."),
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
const area = z.object(areaShape);
export type Area = z.infer<typeof area>;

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
function checkedHomes(criteria: Criterion[], asked: Wants, where: string, whereValues: DuckDBValue[]) {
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
      FROM homes WHERE ${where}`,
    values: [
      ...(near ? [near.latitude, near.longitude] : []),
      ...criteria.flatMap((c) => c.values),
      ...whereValues,
    ],
  };
}

const passes = (criteria: Criterion[], skip?: number) =>
  criteria.flatMap((c, i) => (c.must_have && i !== skip ? [`checks[${i + 1}] IS DISTINCT FROM false`] : [])).join(" AND ") || "true";

function detail(criterion: Criterion, row: Record<string, any>): string | null {
  const nearest = criterion.nearby && row.nearby.find((n: { kind: string }) => n.kind === criterion.nearby);
  return nearest ? `${nearest.name ?? "unnamed"}, ${nearest.miles} mi` : null;
}

export type SearchResult = {
  homes: Home[];
  total_matches: number;
  homes_in_area: number;
  if_you_drop: { ask: string; homes: number }[];
  still_loading: string[];
  could_not_read: string[];
};

export class Homes {
  constructor(private readonly db: DuckDBConnection, private readonly load?: Load) {}

  // `live` reads listing sites when a city is asked for; without it only the homes already in the file are searched.
  static async open(path: string, live = false): Promise<Homes> {
    const instance = await DuckDBInstance.create(path);
    return new Homes(await instance.connect(), live ? await siteLoader(instance) : undefined);
  }

  run(sql: string) {
    return this.db.run(sql);
  }

  async query(sql: string, values: DuckDBValue[] = []): Promise<Record<string, any>[]> {
    return (await this.db.runAndReadAll(sql, values)).getRowObjectsJson() as Record<string, any>[];
  }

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

  async search(where: Area, asked: Wants, limit: number): Promise<SearchResult> {
    const wantsMap = Boolean(asked.nearby?.length);
    const loading = this.load?.(where, where.looking_to === "buy" ? "sale" : where.looking_to, wantsMap);
    // Sources answer side by side. Whatever is not in by then is named in the reply and arrives for the next search.
    if (loading) await Promise.race([loading.ready, new Promise((done) => setTimeout(done, WAIT_MS))]);
    const criteria = criteriaFor(asked);
    const places = ["lower(city) = lower(?)", "state = upper(?)"];
    const placeValues: DuckDBValue[] = [where.city, where.state];
    if (where.looking_to !== "any") { places.push("status = ?"); placeValues.push(where.looking_to === "rent" ? "for_rent" : "for_sale"); }
    if (where.zip_code) { places.push("zip_code = ?"); placeValues.push(where.zip_code); }
    const checked = checkedHomes(criteria, asked, places.join(" AND "), placeValues);
    const candidates = `WITH candidates AS (${checked.sql})`;
    const count = (condition: string) => `count(DISTINCT place_id) FILTER (WHERE ${condition})::INTEGER`;
    const musts = criteria.flatMap((c, i) => (c.must_have ? [i] : []));
    const [totals] = await this.query(
      `${candidates} SELECT ${count("true")} AS homes_in_area, ${count(passes(criteria))} AS total_matches,
         [${musts.map((i) => count(passes(criteria, i))).join(", ")}]::INTEGER[] AS without FROM candidates`, checked.values);
    // On the market first, then fewest unknowns, most wishes met, nearest, cheapest. A place shows its best home.
    const order = `status = 'not_listed', len(list_filter([${musts.map((i) => `checks[${i + 1}]`).join(", ")}]::BOOLEAN[], lambda c: c IS NULL)),
      len(list_filter(checks, lambda c: c)) DESC, miles_away NULLS LAST, price_usd NULLS LAST, home_id`;
    const found = await this.query(
      `${candidates} SELECT * FROM candidates WHERE ${passes(criteria)}
       QUALIFY row_number() OVER (PARTITION BY place_id ORDER BY ${order}) = 1 ORDER BY ${order} LIMIT ${limit}`, checked.values);
    const total_matches = Number(totals!.total_matches);
    return {
      homes: found.map((row) => this.toHome(row, criteria)),
      total_matches,
      homes_in_area: Number(totals!.homes_in_area),
      if_you_drop: total_matches > 0 ? [] : musts
        .map((i, n) => ({ ask: criteria[i]!.ask, homes: Number(totals!.without[n]) }))
        .filter((drop) => drop.homes > 0)
        .sort((a, b) => b.homes - a.homes),
      still_loading: loading?.pending() ?? [],
      could_not_read: loading?.failed() ?? [],
    };
  }

  // The homes asked for, in the order asked. An id we do not hold is simply absent.
  async byIds(ids: string[], asked: Wants = {}): Promise<Home[]> {
    const criteria = criteriaFor(asked);
    const checked = checkedHomes(criteria, asked, `home_id IN (${ids.map(() => "?").join(", ")})`, ids);
    const found = new Map((await this.query(checked.sql, checked.values)).map((row) => [row.home_id, this.toHome(row, criteria)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
}
