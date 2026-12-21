// Everything the tools ask of the homes table. All matching happens here, in SQL.
import { DuckDBInstance, type DuckDBConnection, type DuckDBValue } from "@duckdb/node-api";
import { z } from "zod";

export const criteriaShape = {
  max_price_usd: z.number().positive().optional().describe("Most they will pay: monthly rent when renting, asking price when buying."),
  min_price_usd: z.number().positive().optional(),
  min_bedrooms: z.number().min(0).optional().describe("0 means a studio is fine."),
  min_bathrooms: z.number().min(0).optional(),
  min_sqft: z.number().positive().optional(),
  min_year_built: z.number().int().optional(),
  property_types: z.array(z.enum(["single-family", "condo", "townhouse", "multi-family", "apartment"])).optional(),
  features: z.array(z.string()).optional().describe("Things the home itself has, e.g. garage, pets allowed, in-unit laundry."),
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
  }).optional().describe("A place the home should be close to. Straight-line distance. Use a place the person named, never their own location."),
  other_wishes: z.array(z.string()).max(10).optional().describe("Anything else they asked for that no other field covers, in their words, e.g. 'quiet street'. Reported as not_known, so nothing they asked for is lost."),
};
const wants = z.object(wantsShape);
export type Wants = z.infer<typeof wants>;

export const areaShape = {
  city: z.string().optional().describe("City to search, e.g. Austin."),
  state: z.string().length(2).optional().describe("Two-letter state code. Required with city."),
  zip_code: z.string().regex(/^\d{5}$/).optional(),
  looking_to: z.enum(["rent", "buy"]),
};
const area = z.object(areaShape);
export type Area = z.infer<typeof area>;

export const criterionResult = z.object({
  ask: z.string(),
  result: z.enum(["met", "missed", "not_known"]),
  must_have: z.boolean(),
});
export const home = z.object({
  home_id: z.string(),
  source: z.string(),
  source_url: z.string().nullable(),
  as_of: z.string(),
  status: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  zip_code: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  property_type: z.string().nullable(),
  bedrooms: z.number().nullable(),
  bathrooms: z.number().nullable(),
  sqft: z.number().nullable(),
  lot_sqft: z.number().nullable(),
  year_built: z.number().nullable(),
  price_usd: z.number().nullable(),
  price_kind: z.string().nullable(),
  photo_url: z.string().nullable(),
  features: z.array(z.string()),
  miles_away: z.number().nullable(),
  criteria: z.array(criterionResult),
});
export type Home = z.infer<typeof home>;

type Criterion = { ask: string; must_have: boolean; sql: string; values: DuckDBValue[] };

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

// A comparison with a missing fact is NULL in SQL, which is exactly "not known".
function compare(ask: string, must_have: boolean, column: string, operator: ">=" | "<=", value: number): Criterion {
  return { ask, must_have, sql: `${column} ${operator} ?`, values: [value] };
}

function requirementCriteria(asked: z.infer<typeof requirements> | undefined, must: boolean): Criterion[] {
  if (!asked) return [];
  const found: Criterion[] = [];
  if (asked.max_price_usd !== undefined) found.push(compare(`up to ${money(asked.max_price_usd)}`, must, "price_usd", "<=", asked.max_price_usd));
  if (asked.min_price_usd !== undefined) found.push(compare(`at least ${money(asked.min_price_usd)}`, must, "price_usd", ">=", asked.min_price_usd));
  if (asked.min_bedrooms !== undefined) found.push(compare(asked.min_bedrooms === 0 ? "studio or larger" : `${asked.min_bedrooms}+ bedrooms`, must, "bedrooms", ">=", asked.min_bedrooms));
  if (asked.min_bathrooms !== undefined) found.push(compare(`${asked.min_bathrooms}+ bathrooms`, must, "bathrooms", ">=", asked.min_bathrooms));
  if (asked.min_sqft !== undefined) found.push(compare(`${asked.min_sqft.toLocaleString("en-US")}+ sq ft`, must, "sqft", ">=", asked.min_sqft));
  if (asked.min_year_built !== undefined) found.push(compare(`built ${asked.min_year_built} or later`, must, "year_built", ">=", asked.min_year_built));
  if (asked.property_types?.length) {
    found.push({
      ask: asked.property_types.join(" or "), must_have: must,
      sql: `property_type IN (${asked.property_types.map(() => "?").join(", ")})`, values: asked.property_types,
    });
  }
  for (const feature of asked.features ?? []) {
    // Listings name what a home has, not what it lacks, so an unlisted feature is unknown, not missing.
    found.push({
      ask: feature, must_have: must,
      sql: "CASE WHEN list_contains(list_transform(features, lambda f: lower(f)), lower(?)) THEN true END", values: [feature],
    });
  }
  return found;
}

const MILES = "3958.8 * 2 * asin(sqrt(pow(sin(radians(latitude - ?) / 2), 2) + cos(radians(?)) * cos(radians(latitude)) * pow(sin(radians(longitude - ?) / 2), 2)))";

function criteriaFor(asked: Wants): Criterion[] {
  const near = asked.near;
  return [
    ...requirementCriteria(asked.must_have, true),
    ...(near ? [{
      ask: `within ${near.max_miles} mi of ${near.label}`, must_have: true,
      sql: `${MILES} <= ?`, values: [near.latitude, near.latitude, near.longitude, near.max_miles],
    }] : []),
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
             address, city, state, zip_code, latitude, longitude, property_type, bedrooms, bathrooms,
             sqft, lot_sqft, year_built, price_usd::DOUBLE AS price_usd, price_kind, photo_url,
             coalesce(features, []) AS features,
             ${near ? `round(${MILES}, 2)` : "NULL::DOUBLE"} AS miles_away,
             [${criteria.map((c) => `(${c.sql})::BOOLEAN`).join(", ")}]::BOOLEAN[] AS checks
      FROM homes WHERE ${where}`,
    values: [
      ...(near ? [near.latitude, near.latitude, near.longitude] : []),
      ...criteria.flatMap((c) => c.values),
      ...whereValues,
    ],
  };
}

const passes = (criteria: Criterion[], skip?: number) =>
  criteria.flatMap((c, i) => (c.must_have && i !== skip ? [`checks[${i + 1}] IS DISTINCT FROM false`] : [])).join(" AND ") || "true";

export type SearchResult = {
  homes: Home[];
  total_matches: number;
  homes_in_area: number;
  if_you_drop: { ask: string; homes: number }[];
};

export class Homes {
  private constructor(private readonly db: DuckDBConnection) {}

  static async open(path: string): Promise<Homes> {
    return new Homes(await (await DuckDBInstance.create(path)).connect());
  }

  run(sql: string) {
    return this.db.run(sql);
  }

  private async rows(sql: string, values: DuckDBValue[] = []): Promise<Record<string, any>[]> {
    return (await this.db.runAndReadAll(sql, values)).getRowObjectsJson() as Record<string, any>[];
  }

  private toHome(row: Record<string, any>, criteria: Criterion[]): Home {
    return home.parse({
      ...row,
      criteria: criteria.map((c, i) => ({
        ask: c.ask, must_have: c.must_have,
        result: row.checks[i] === null ? "not_known" : row.checks[i] ? "met" : "missed",
      })),
    });
  }

  async search(where: Area, asked: Wants, limit: number): Promise<SearchResult> {
    const criteria = criteriaFor(asked);
    const places = ["status = ?"];
    const placeValues: DuckDBValue[] = [where.looking_to === "rent" ? "for_rent" : "for_sale"];
    if (where.city) { places.push("lower(city) = lower(?)"); placeValues.push(where.city); }
    if (where.state) { places.push("state = upper(?)"); placeValues.push(where.state); }
    if (where.zip_code) { places.push("zip_code = ?"); placeValues.push(where.zip_code); }
    const checked = checkedHomes(criteria, asked, places.join(" AND "), placeValues);
    // The same home is often on several sites: keep the copy with a photo and the most facts.
    const candidates = `
      WITH checked AS (${checked.sql}), candidates AS (
        SELECT * FROM checked
        QUALIFY row_number() OVER (
          PARTITION BY coalesce(regexp_replace(lower(address), '[^a-z0-9]', '', 'g'), home_id), zip_code, bedrooms
          ORDER BY (photo_url IS NOT NULL) DESC, (sqft IS NOT NULL)::INT + (year_built IS NOT NULL)::INT + len(features) DESC, home_id) = 1)`;
    const count = (condition: string) => `count(*) FILTER (WHERE ${condition})::INTEGER`;
    const musts = criteria.flatMap((c, i) => (c.must_have ? [i] : []));
    const [totals] = await this.rows(
      `${candidates} SELECT ${count("true")} AS homes_in_area, ${count(passes(criteria))} AS total_matches,
         [${musts.map((i) => count(passes(criteria, i))).join(", ")}]::INTEGER[] AS without FROM candidates`, checked.values);
    const niceMet = "len(list_filter(checks, lambda c: c))";
    const mustUnknown = `len(list_filter([${musts.map((i) => `checks[${i + 1}]`).join(", ")}]::BOOLEAN[], lambda c: c IS NULL))`;
    const found = await this.rows(
      `${candidates} SELECT * FROM candidates WHERE ${passes(criteria)}
       ORDER BY ${mustUnknown}, ${niceMet} DESC, miles_away NULLS LAST, price_usd NULLS LAST, home_id LIMIT ${limit}`, checked.values);
    const total_matches = Number(totals!.total_matches);
    return {
      homes: found.map((row) => this.toHome(row, criteria)),
      total_matches,
      homes_in_area: Number(totals!.homes_in_area),
      if_you_drop: total_matches > 0 ? [] : musts
        .map((i, n) => ({ ask: criteria[i]!.ask, homes: Number(totals!.without[n]) }))
        .filter((drop) => drop.homes > 0)
        .sort((a, b) => b.homes - a.homes),
    };
  }

  // The homes asked for, in the order asked. An id we do not hold is simply absent.
  async byIds(ids: string[], asked: Wants = {}): Promise<Home[]> {
    const criteria = criteriaFor(asked);
    const checked = checkedHomes(criteria, asked, `home_id IN (${ids.map(() => "?").join(", ")})`, ids);
    const found = new Map((await this.rows(checked.sql, checked.values)).map((row) => [row.home_id, this.toHome(row, criteria)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  async coverage(): Promise<string[]> {
    const rows = await this.rows("SELECT DISTINCT city || ', ' || state AS place FROM homes WHERE city IS NOT NULL ORDER BY 1 LIMIT 50");
    return rows.map((row) => row.place);
  }
}
