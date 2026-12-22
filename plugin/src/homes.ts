// Everything the tools ask of the homes table. All matching happens here, in SQL.
import { createHash } from "node:crypto";
import { DuckDBInstance, type DuckDBValue } from "@duckdb/node-api";
import { z } from "zod";
import { liveRunner } from "./fetch.js";
import { log } from "./log.js";
import { planAll, zipTasks, type Area, type Filters, type Plan, type Where } from "./plan.js";
import { reader, withConnection, type Runner } from "./runner.js";

// What people ask for, and how listing sites word it. Sites use hundreds of phrasings for the same thing.
const FEATURES = {
  pets_allowed: "(pet|dog|cat)s?[- ]?friendly|(pets?|dogs?|cats?) (allowed|welcome|ok)|(dog|bark|pet) parks?",
  in_unit_laundry: "in[- ]?unit (laundry|washer)|(washer\\s*(and|&|/)\\s*dryer|\\bw/d|laundry) in[- ]?(unit|home)|washer (and|&) dryer in|in[- ]home washer",
  laundry_in_building: "(laundry|washer|dryer)[^,;]* (in|on)[- ]?(the )?(building|site|premises)|on[- ]?site laundry|laundry (room|facilit)|shared laundry|coin[- ]?op",
  short_lease: "short[- ]term|month[- ]to[- ]month|\\b[1-6][- ]month lease|flexible lease",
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
  furnished: "\\bfurnished",
  ev_charging: "\\bev\\b|electric (vehicle|car)",
  yard: "\\byard|backyard",
} as const;
// A line that names a feature and does not mean the home has it: 'No pets', 'Garage: None', 'Dogs allowed: no', 'Pool table',
// 'Washer and dryer in building'.
// 'Washer and dryer in building', 'No pets allowed', 'Garage not included', 'Washer/dryer hookups', 'Unfurnished'.
const NOT_A_FEATURE = "^\\s*(no|not)\\b|:\\s*(no|none|n/?a|false)\\b|\\bno (pets?|dogs?|cats?|garage|parking|pool|laundry)\\b|\\bnot (included|allowed|available|permitted)\\b|\\bpool table|hook-?ups?\\b|\\bunfurnished";
// A washer in the building is not one in the home, and the other way round.
const NOT_IN_UNIT = "(laundry|washer|dryer)[^,;]* in (the )?building";
export const featureTest = (feature: string): [string, string] => [FEATURES[feature as keyof typeof FEATURES], feature === "in_unit_laundry" ? `${NOT_A_FEATURE}|${NOT_IN_UNIT}` : NOT_A_FEATURE];
// What was asked cannot be searched as it stands: an ordinary answer to the person, not a fault of the server.
export class NoPlace extends Error {}
export type Neighborhood = { name: string; city: string; zip_codes: string[]; outline: boolean };

// The kinds of place in the static layer (db/static) a home can be asked to be near.
const HOME_KINDS = ["school", "college", "grocery", "small_grocery", "pharmacy", "hospital", "library", "park", "nature_reserve", "playground", "dog_park",
  "train_station", "bus_stop", "ferry_terminal", "airport"] as const;
// More that a search can ask for by name. They are not looked up for every home that is opened, as the ones above are.
const KINDS = [...HOME_KINDS, "coffee_shop", "restaurant", "bar", "gym", "beach", "lake", "daycare", "urgent_care", "emergency_room", "veterinarian", "farmers_market", "golf_course", "hiking_trail", "swimming_pool",
  "movie_theater", "museum", "community_center"] as const;
const featureNames = Object.keys(FEATURES) as (keyof typeof FEATURES)[];

export const criteriaShape = {
  max_price_usd: z.number().positive().max(1e9).optional().describe("Most they will pay: monthly rent when renting, asking price when buying."),
  min_price_usd: z.number().positive().max(1e9).optional(),
  min_bedrooms: z.number().min(0).max(20).optional().describe("0 means a studio is fine."),
  max_bedrooms: z.number().min(0).max(20).optional().describe("With min_bedrooms set to the same number: exactly that many."),
  min_bathrooms: z.number().min(0).max(20).optional(),
  max_bathrooms: z.number().min(0).max(20).optional(),
  min_sqft: z.number().positive().max(1e6).optional(),
  max_sqft: z.number().positive().max(1e6).optional().describe("'About 1,500 sq ft' is min_sqft 1300 and max_sqft 1700."),
  min_year_built: z.number().int().min(1600).max(2100).optional(),
  max_year_built: z.number().int().min(1600).max(2100).optional().describe("'Built in the 1960s' is min_year_built 1960 and max_year_built 1969; 'prewar' is max_year_built 1939."),
  street: z.string().regex(/[a-z0-9]/i).optional().describe("The street the home must be on, with the house number if they gave one, e.g. 'Lake Shore Drive' or '400 Elm'. Spelled either way: Drive or Dr."),
  property_types: z.array(z.enum(["single-family", "condo", "townhouse", "multi-family", "apartment"])).optional(),
  features: z.array(z.enum(featureNames as [keyof typeof FEATURES, ...(keyof typeof FEATURES)[]])).optional().describe("Every one of these. Put anything not in this list in other_wishes."),
  any_features: z.array(z.enum(featureNames as [keyof typeof FEATURES, ...(keyof typeof FEATURES)[]])).min(2).optional().describe("At least one of these: 'a pool or a gym, either one'."),
  min_lot_sqft: z.number().positive().max(1e9).optional().describe("The land the home stands on. An acre is 43,560 sq ft."),
  max_lot_sqft: z.number().positive().max(1e9).optional(),
};
const requirements = z.object(criteriaShape);

export const wantsShape = {
  must_have: requirements.optional().describe("Requirements. A home that fails one is left out. A home with no data on one is kept and marked not_known."),
  nice_to_have: requirements.optional().describe("Preferences. They affect the order and are reported, but never remove a home."),
  near: z.object({
    label: z.string().optional().describe("The place as the person named it, e.g. 'Penn Station'."),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    address: z.string().min(5).max(200).optional().describe("In place of latitude and longitude when you only have a street address, with city and state: '233 S Wacker Dr, Chicago, IL'. The server finds where it is."),
    max_miles: z.number().positive().max(100).optional(),
    max_minutes: z.number().positive().max(120).optional().describe("In place of max_miles: 'a 25 minute bike ride'. An estimate from straight-line distance at an ordinary pace, without traffic; say so."),
    by: z.enum(["foot", "bike", "car"]).optional().describe("How they travel, with max_minutes. Left out: car."),
  }).refine((n) => (n.latitude !== undefined && n.longitude !== undefined) || n.address !== undefined, "Give latitude and longitude, or an address.")
    .refine((n) => n.max_miles !== undefined || n.max_minutes !== undefined, "Give max_miles or max_minutes.")
    .optional().describe("One named place the home should be close to. Straight-line distance. Use a place the person named, never their own location. In a city, homes in the ZIP codes around the place are searched, across the city line too."),
  nearby: z.array(z.object({
    kind: z.enum(KINDS),
    detail: z.string().optional().describe("As in find_areas: a word its description must contain, e.g. 'high', 'public', 'elementary'."),
    name: z.string().optional().describe("Words its name must contain, e.g. 'whole foods'."),
    min_students: z.number().int().min(1).max(100_000).optional().describe("Schools only, as in find_areas: pass the same numbers here, so that the distance is to a school of that size."),
    max_students: z.number().int().min(1).max(100_000).optional(),
    max_miles: z.number().positive().max(5).default(1),
  })).optional().describe("Kinds of place the home must have close by, whether or not its listing says so. Straight-line distance. school is where a school is, not which one a home is assigned to; having no bus_stop on file is weaker evidence than having one."),
  other_wishes: z.array(z.string()).max(10).optional().describe("Anything else they asked for that no other field covers, in their words, e.g. 'quiet street'. Reported as not_known, so nothing they asked for is lost."),
};
const wants = z.object(wantsShape);
export type Wants = z.infer<typeof wants>;

export const areaShape = {
  city: z.string().min(1).optional().describe("City to search, e.g. Austin. If they gave only a ZIP code, the city it is in. Not needed with zip_codes."),
  state: z.string().length(2).describe("Two-letter state code."),
  zip_code: z.string().regex(/^\d{5}$/).optional().describe("Only homes in this ZIP code."),
  zip_codes: z.array(z.string().regex(/^\d{5}$/)).min(1).max(12).optional().describe("The ZIP codes find_areas returned. Only these are fetched and searched; they may lie in more than one city or state."),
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
  price_note: z.string().nullable().describe("Set when the price looks too low to be the whole home's: a rent that may be for one bedroom, or a sale price that may be an opening bid. Say it with the price, and never call the budget met."),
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

type Criterion = { ask: string; must_have: boolean; sql: string; values: DuckDBValue[]; nearby?: number; trip?: Trip };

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

// The other direction: a building has a home this small if its smallest one is.
function atMost(ask: string, must_have: boolean, column: string, value: number): Criterion {
  return { ask, must_have, values: [value, value], sql: `CASE WHEN coalesce(${column}_max, ${column}) <= ? THEN true WHEN ${column} > ? THEN false WHEN listing_level = 'building' AND ${column} IS NOT NULL THEN true END` };
}

function requirementCriteria(asked: z.infer<typeof requirements> | undefined, must: boolean): Criterion[] {
  if (!asked) return [];
  const found: Criterion[] = [];
  if (asked.max_price_usd !== undefined) found.push({
    ask: `up to ${money(asked.max_price_usd)}`, must_have: must,
    // over the budget is over it; under it, a rent that may be for one bedroom tells us nothing about the home: not known
    // and a building whose homes of the size asked for are all over it does not fit, whatever its smaller ones cost
    sql: `CASE WHEN price_usd > ? THEN false WHEN price_note IS NOT NULL THEN NULL WHEN coalesce(price_max_usd, price_usd) <= ? THEN true
      WHEN len(list_filter(unit_prices, lambda u: u.bedrooms BETWEEN ? AND ?)) > 0 AND len(list_filter(unit_prices, lambda u: u.bedrooms BETWEEN ? AND ? AND u.price_usd <= ?)) = 0 THEN false END`,
    values: [asked.max_price_usd, asked.max_price_usd, asked.min_bedrooms ?? 0, asked.max_bedrooms ?? 99, asked.min_bedrooms ?? 0, asked.max_bedrooms ?? 99, asked.max_price_usd],
  });
  if (asked.min_price_usd !== undefined) found.push({
    ask: `at least ${money(asked.min_price_usd)}`, must_have: must,
    sql: "CASE WHEN price_usd >= ? THEN true WHEN coalesce(price_max_usd, price_usd) < ? THEN false END", values: [asked.min_price_usd, asked.min_price_usd],
  });
  if (asked.min_bedrooms !== undefined) found.push(atLeast(asked.min_bedrooms === 0 ? "studio or larger" : `${asked.min_bedrooms}+ bedrooms`, must, "bedrooms", asked.min_bedrooms));
  if (asked.min_bathrooms !== undefined) found.push(atLeast(`${asked.min_bathrooms}+ bathrooms`, must, "bathrooms", asked.min_bathrooms));
  if (asked.min_sqft !== undefined) found.push(atLeast(`${asked.min_sqft.toLocaleString("en-US")}+ sq ft`, must, "sqft", asked.min_sqft));
  if (asked.min_year_built !== undefined) found.push({ ask: `built ${asked.min_year_built} or later`, must_have: must, sql: "year_built >= ?", values: [asked.min_year_built] });
  if (asked.max_bedrooms !== undefined) found.push(atMost(`${asked.max_bedrooms} bedrooms or fewer`, must, "bedrooms", asked.max_bedrooms));
  if (asked.max_bathrooms !== undefined) found.push(atMost(`${asked.max_bathrooms} bathrooms or fewer`, must, "bathrooms", asked.max_bathrooms));
  if (asked.max_sqft !== undefined) found.push(atMost(`up to ${asked.max_sqft.toLocaleString("en-US")} sq ft`, must, "sqft", asked.max_sqft));
  if (asked.max_year_built !== undefined) found.push({ ask: `built ${asked.max_year_built} or earlier`, must_have: must, sql: "year_built <= ?", values: [asked.max_year_built] });
  if (asked.street !== undefined) found.push({ ask: `on ${asked.street}`, must_have: must, sql: "CASE WHEN address IS NOT NULL THEN on_street(street_key(address), street_key(?)) END", values: [asked.street] });
  if (asked.property_types?.length) {
    found.push({
      ask: asked.property_types.join(" or "), must_have: must,
      // a listing of a whole building, with homes of several sizes, is not a house or a townhouse even when no site names its kind
      sql: `CASE WHEN property_type IS NOT NULL THEN property_type IN (${asked.property_types.map(() => "?").join(", ")}) WHEN listing_level = 'building' AND bedrooms_max > bedrooms THEN ${asked.property_types.some((t) => ["apartment", "condo", "multi-family"].includes(t)) ? "NULL" : "false"} END`, values: asked.property_types,
    });
  }
  if (asked.min_lot_sqft !== undefined) found.push({ ask: `a lot of ${asked.min_lot_sqft.toLocaleString("en-US")}+ sq ft`, must_have: must, sql: "lot_sqft >= ?", values: [asked.min_lot_sqft] });
  if (asked.max_lot_sqft !== undefined) found.push({ ask: `a lot up to ${asked.max_lot_sqft.toLocaleString("en-US")} sq ft`, must_have: must, sql: "lot_sqft <= ?", values: [asked.max_lot_sqft] });
  if (asked.any_features?.length) found.push({
    ask: asked.any_features.map((f) => f.replaceAll("_", " ")).join(" or "), must_have: must,
    sql: `CASE WHEN ${asked.any_features.map(() => "len(list_filter(features, lambda f: regexp_matches(f, ?, 'i') AND NOT regexp_matches(f, ?, 'i'))) > 0").join(" OR ")} THEN true END`, values: asked.any_features.flatMap(featureTest),
  });
  for (const feature of asked.features ?? []) {
    // Listings name what a home has, not what it lacks, so an unlisted feature is unknown, not missing.
    found.push({
      ask: feature.replaceAll("_", " "), must_have: must,
      sql: "CASE WHEN len(list_filter(features, lambda f: regexp_matches(f, ?, 'i') AND NOT regexp_matches(f, ?, 'i'))) > 0 THEN true END", values: featureTest(feature),
    });
  }
  return found;
}

// What a listing site may be asked for: requirements only, never a preference. A budget for renting or buying says nothing
// about the other, so with looking_to any no price is sent.
export function filtersFor(where: Where, { must_have: must }: Wants): Filters {
  const priced = where.looking_to !== "any";
  return {
    zip_code: where.zip_code,
    min_price: priced && must?.min_price_usd !== undefined ? Math.floor(must.min_price_usd) : undefined,
    max_price: priced && must?.max_price_usd !== undefined ? Math.ceil(must.max_price_usd) : undefined,
    min_bedrooms: must?.min_bedrooms ? Math.ceil(must.min_bedrooms) : undefined,
    max_bedrooms: must?.max_bedrooms !== undefined && must.min_bedrooms ? Math.floor(must.max_bedrooms) : undefined,
    property_types: must?.property_types?.length ? must.property_types : undefined,
  };
}

const MILES = "miles_between(latitude, longitude, ?::DOUBLE, ?::DOUBLE)";
// Miles in an hour door to door, and how much longer a street is than a straight line: minutes become a straight-line distance.
const PACE = { foot: 3, bike: 10, car: 28 }, DETOUR = 1.3;
type Trip = { label: string; by: keyof typeof PACE; most: number };
type Spot = { label: string; latitude: number; longitude: number; max_miles: number; ask: string; trip?: Trip };
const BY = { foot: "on foot", bike: "by bike", car: "by car" };
// The place to be near, once it is known where it is (Homes.settle): undefined when nothing was asked.
function spot({ near }: Wants): Spot | undefined {
  if (!near) return undefined;
  if (near.latitude === undefined || near.longitude === undefined) throw new NoPlace(`Nobody has looked up where ${near.address} is.`);
  const label = near.label ?? near.address ?? "that place", by = near.by ?? "car";
  const max_miles = near.max_miles ?? Math.round(near.max_minutes! / 60 * PACE[by] / DETOUR * 10) / 10;
  const ask = near.max_miles !== undefined ? `within ${max_miles} mi of ${label}` : `about ${near.max_minutes} min ${BY[by]} from ${label} (${max_miles} mi in a straight line)`;
  return { label, latitude: near.latitude, longitude: near.longitude, max_miles, ask, ...(near.max_minutes !== undefined && near.max_miles === undefined ? { trip: { label, by, most: near.max_minutes } } : {}) };
}

// "public high school", and the asks as db/3_homes.sql numbers them.
const called = ({ kind, detail, name, min_students: min, max_students: max }: { kind: string; detail?: string; name?: string; min_students?: number; max_students?: number }) =>
  [name, detail, kind.replaceAll("_", " "), min && max ? `of ${min} to ${max} students` : min ? `of ${min}+ students` : max ? `of up to ${max} students` : ""].filter(Boolean).join(" ");
const nearbyAsks = (asked: Wants) => (asked.nearby ?? []).map(({ kind, detail, name, min_students, max_students }) => ({ kind: kind as string, detail: detail ?? null, name: name ?? null, min_students: min_students ?? null, max_students: max_students ?? null }));

function criteriaFor(asked: Wants): Criterion[] {
  const near = spot(asked);
  return [
    ...requirementCriteria(asked.must_have, true),
    ...(near ? [{
      ask: near.ask, must_have: true,
      sql: `${MILES} <= ?`, values: [near.latitude, near.longitude, near.max_miles], trip: near.trip,
    }] : []),
    ...(asked.nearby ?? []).map((place, i) => ({
      ask: `${called(place)} within ${place.max_miles} mi`, must_have: true, nearby: i + 1,
      sql: "CASE WHEN map_known THEN coalesce(list_filter(nearby, lambda n: n.ask = ?)[1].miles <= ?, false) END", values: [i + 1, place.max_miles],
    })),
    ...requirementCriteria(asked.nice_to_have, false),
    ...(asked.other_wishes ?? []).map((ask) => ({ ask, must_have: false, sql: "NULL::BOOLEAN", values: [] })),
  ];
}

// The same search with one thing given up, for the view to run when the person says so.
export function without(asked: Wants, ask: string, must_have = true): Wants | undefined {
  const { must_have: must = {}, nice_to_have: nice = {}, nearby = [], other_wishes: wishes = [] } = asked;
  const fewerOf = (of: Record<string, unknown>) => Object.entries(of).flatMap(([key, value]) => [
    ...(Array.isArray(value) && value.length > 1 ? value.map((one) => ({ ...of, [key]: value.filter((other) => other !== one) })) : []),
    Object.fromEntries(Object.entries(of).filter(([other]) => other !== key)),
  ]);
  const fewer = [
    ...fewerOf(must).map((must_have) => ({ ...asked, must_have })), ...fewerOf(nice).map((nice_to_have) => ({ ...asked, nice_to_have })),
    { ...asked, near: undefined },
    ...nearby.map((_, i) => ({ ...asked, nearby: nearby.filter((_, other) => other !== i) })), ...wishes.map((_, i) => ({ ...asked, other_wishes: wishes.filter((_, other) => other !== i) })),
  ] as Wants[];
  const asks = (wants: Wants) => criteriaFor(wants).map((c) => `${c.must_have} ${c.ask}`), all = asks(asked), one = `${must_have} ${ask}`;
  return fewer.find((wants) => { const left = asks(wants); return left.length === all.length - 1 && left.filter((a) => a === one).length < all.filter((a) => a === one).length; });
}
// Everything asked, each with the search that is left without it.
export const needsOf = (asked: Wants) => criteriaFor(asked).map((c) => ({ ask: c.ask, must_have: c.must_have, wants: without(asked, c.ask, c.must_have) }));

// One row per home with `checks`, a list of true / false / NULL in the order of `criteria`.
function checkedHomes(criteria: Criterion[], asked: Wants, from: string, fromValues: DuckDBValue[]) {
  const near = spot(asked);
  return {
    sql: `
      SELECT home_id, source, source_url, strftime(fetched_at, '%Y-%m-%d') AS as_of, status,
             building_name, unit, address, city, state, zip_code, latitude, longitude, property_type,
             bedrooms, bedrooms_max, bathrooms, bathrooms_max, sqft, sqft_max, lot_sqft, year_built,
             price_usd, price_max_usd, price_kind, price_includes_fees, price_note, last_sold_usd, strftime(last_sold_date, '%Y-%m-%d') AS last_sold_date, photo_url,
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

function detail(criterion: Criterion, row: Record<string, any>, met: boolean): string | null {
  if (criterion.trip && row.miles_away !== null) {
    const { label, by, most } = criterion.trip, minutes = Math.max(1, Math.round(row.miles_away * DETOUR / PACE[by] * 60));
    return `About ${met ? Math.min(minutes, most) : Math.max(minutes, most + 1)} min ${BY[by]} to ${label}`; // at the edge, rounding must not contradict the mark
  }
  const nearest = criterion.nearby && row.nearby.find((n: { ask: number }) => n.ask === criterion.nearby);
  return nearest ? `${nearest.name ?? "unnamed"}, ${nearest.miles} mi` : null;
}

// A question about places, asked of the static layer before any home is fetched.
export const placeAsk = z.object({
  kind: z.enum(KINDS),
  detail: z.string().optional().describe("A word the place's description must contain. Schools say public, private or public charter; elementary, middle or high; and their grades, e.g. 'high', 'charter', 'grades 9-12'. Hospitals say general, critical access, children, women, or military or veterans."),
  name: z.string().optional().describe("Words the place's name must contain, e.g. 'montessori', 'whole foods'."),
  max_miles: z.number().positive().max(5).default(1).describe("How far from the ZIP code's homes the place may be, if it is not in the ZIP code itself."),
  min_count: z.number().int().min(1).max(50).default(1).describe("How many such places there must be, e.g. 3 for 'several parks'."),
  min_students: z.number().int().min(1).max(100_000).optional().describe("Schools only: the fewest students it may have. 'A high school of about 1,000' is min_students 800 and max_students 1200. Known for public schools, not private ones."),
  max_students: z.number().int().min(1).max(100_000).optional(),
});
// What the map knows about a ZIP code as a whole. All measured things; nothing about who lives there.
export const factAsk = z.object({
  fact: z.enum(["people", "home_value_usd", "rent_usd", "property_tax_usd", "commute_minutes", "homes_built_year", "walkability", "violent_crime_per_1000", "property_crime_per_1000", "share_in_flood_zone", "flood_risk", "wildfire_risk", "hurricane_risk", "tornado_risk", "earthquake_risk", "winter_low_f", "summer_high_f", "snow_inches", "rain_inches", "school_rank"]).describe("school_rank: 0 to 100, how the five public schools nearest to where people live did in the state's reading and math tests of 2018-19, against schools of the same level in that state; 'good schools' is min 70. Say the year, that it compares within one state only, and that it is not the school an address is assigned to. people: how many live there. home_value_usd, rent_usd (a month), property_tax_usd (a year): what is typical there, from the Census Bureau. commute_minutes: the usual way to work. homes_built_year: the typical year. walkability: 1 to 20, EPA. Crime: reported a year per 1,000 people, where the police report it. It is one figure for a whole police force, so every ZIP code of one city has the same number: it compares towns, never parts of a city, and must not be presented as a comparison of neighborhoods. share_in_flood_zone: 0 to 1, FEMA. The risks: 0 to 100 against the rest of the country, FEMA. Climate: a usual winter night and summer afternoon in F, and inches a year."),
  min: z.number().optional(), max: z.number().optional(),
});
export type FactAsk = z.infer<typeof factAsk>;
const TOP: Partial<Record<FactAsk["fact"], number>> = { home_value_usd: 2_000_001, rent_usd: 3_501 };
export type PlaceAsk = z.input<typeof placeAsk>;
const area_ = z.object({
  zip_code: z.string(), state: z.string(), city: z.string().nullable(), county: z.string().nullable(),
  miles_from_spot: z.number().nullable(),
  homes: z.number().nullable().describe("Homes of every kind the Census Bureau counts there."),
  for_rent: z.number().nullable().describe("Empty homes that were on offer to rent when the Census Bureau asked: the size of the market, not today's count."),
  for_sale: z.number().nullable(),
  school_district: z.string().nullable(),
  facts: z.array(z.object({ fact: z.string(), value: z.number().nullable() })).describe("The ZIP code's own value for each fact asked for."),
  why: z.array(z.object({ ask: z.string(), places: z.number(), nearest: z.string().nullable(), detail: z.string().nullable(), students: z.number().nullable().describe("Of the nearest, if it is a school that reports them."), miles: z.number() })).describe("For each thing asked: how many such places, and the nearest to where the ZIP code's addresses are."),
});
export const areaFound = area_;
export type AreasFound = { areas: z.infer<typeof area_>[]; zip_codes_fitting: number; zip_codes_looked_at: number };

// How much of what there is this answer has read.
export const coverageShape = z.object({
  sites: z.array(z.object({
    name: z.string(), kind: z.enum(["rent", "sale"]),
    reported: z.number().nullable().describe("Listings the site itself says match, by the requirements it can filter on. Null: it does not say."),
    read: z.number(), complete: z.boolean().describe("Every page was read, and they held about as many homes as the site says."),
    why_not: z.string().nullable(), leaves_out: z.string().nullable().describe("Homes that could fit but that this site was not asked for."),
  })),
  records: z.object({ expected: z.number().nullable(), read: z.number(), complete: z.boolean() }).nullable().describe("Home records read, against the homes the Census Bureau counts in the same ZIP codes. complete: every ZIP code's file was read, not that the two numbers agree; read is usually the lower, as an apartment building is often one record."),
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
  replaced: Record<string, string>; // home on screen to the better listing of the same place that takes its row
  total_matches: number;
};
// A short stamp of what a home says, so that a list on screen is only sent what changed.
export const versionOf = (h: Home) => createHash("md5").update(JSON.stringify(h)).digest("base64url").slice(0, 8);

const AREAS = "?::JSON::STRUCT(city VARCHAR, state VARCHAR, zip_code VARCHAR)[]";
const ASKS = "?::JSON::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, min_students INTEGER, max_students INTEGER)[]";

// The merged homes kept for each open database (Homes.merged): attached once, however many first searches come together.
type Store = { attached: Promise<unknown>; kept: Map<string, { areas: string; listed: boolean; stamp: string; table: Promise<string> }>; near: Map<string, { name: string; filled: Promise<unknown>; has: Set<string> }>; tables: number };
const STORES = new WeakMap<DuckDBInstance, Store>();

export class Homes {
  // Without a runner, only the homes already in the file are searched.
  constructor(private readonly instance: DuckDBInstance, private readonly runner?: Runner) {}

  static async open(path: string, live = false): Promise<Homes> {
    // A question gone wrong fails when it has filled this much of the disk, not when it has filled the disk.
    const instance = await DuckDBInstance.create(path, live ? { memory_limit: process.env.HOMES_MEMORY ?? "3GB", max_temp_directory_size: "2GB", temp_directory: "data/landed.duckdb.tmp", ...(process.env.HOMES_THREADS ? { threads: process.env.HOMES_THREADS } : {}) } : {}); // on a shared host DuckDB may count processors that are not ours
    return new Homes(instance, live ? await liveRunner(instance) : undefined);
  }

  // The merged homes of some areas, kept as a table until anything they are made from changes. Merging a big city takes
  // seconds and gigabytes; everybody who looks at the same areas meanwhile shares one merge, and afterwards reads the table.
  private async merged(areas: string, listed: boolean): Promise<string> {
    let store = STORES.get(this.instance);
    if (!store) {
      const made = store = { attached: this.query("ATTACH IF NOT EXISTS ':memory:' AS merged").then(() => this.query("CREATE TABLE IF NOT EXISTS merged.no_squares (square BIGINT, spots STRUCT(ask INTEGER, kind VARCHAR, \"name\" VARCHAR, lat DOUBLE, lon DOUBLE)[])")), kept: new Map(), near: new Map(), tables: 0 };
      STORES.set(this.instance, made);
      made.attached.catch(() => { if (STORES.get(this.instance) === made) STORES.delete(this.instance); }); // the next search tries again
    }
    const { kept } = store;
    await store.attached;
    // What these areas' homes are made from, in one number (merge_stamp): a landing elsewhere does not move it. Ten minutes at most, since a listing also grows too old to show.
    const [now] = await this.query<{ stamp: string }>(`FROM merge_stamp(${AREAS})`, [areas]);
    const key = `${areas}|${listed}`, stamp = `${now!.stamp} ${Math.floor(Date.now() / 600_000)}`;
    const held = kept.get(key);
    if (held?.stamp === stamp) return held.table;
    const name = `merged.homes_${++store.tables}`;
    const table = this.query(`CREATE TABLE ${name} AS FROM homes_among(${AREAS}, ${listed})`, [areas]).then(() => name);
    kept.delete(key); // so that the newest is last
    kept.set(key, { areas, listed, stamp, table });
    table.catch(() => { if (kept.get(key)?.table === table) kept.delete(key); });
    // The table it replaces, and the oldest beyond a few areas, go once nobody can still be reading them.
    const old = [...(held ? [held.table] : []), ...[...kept.entries()].slice(0, -12).map(([k, v]) => (kept.delete(k), v.table))];
    for (const gone of old) void gone.then((was) => this.drop(was), () => undefined);
    return table;
  }

  // A table nobody is given any more goes once nobody can still be reading it.
  private drop(table: string) {
    setTimeout(() => void this.query(`DROP TABLE IF EXISTS ${table}`).catch(() => undefined), 60_000).unref();
  }

  // The nearest of each place asked for, by square of the map: a school does not move, so a square is worked out once for
  // everybody who asks the same, and a merge made again at a landing only adds the squares its new homes are in.
  private async withNearest(table: string, asks: string): Promise<string> {
    const store = STORES.get(this.instance)!;
    let held = store.near.get(asks);
    if (!held) {
      const name = `merged.squares_${++store.tables}`;
      held = { name, has: new Set([table]), filled: this.query(`CREATE TABLE ${name} AS FROM squares_nearest(?::VARCHAR, ${ASKS}, 'merged.no_squares')`, [table, asks]) };
      store.near.set(asks, held);
      const made = held;
      made.filled.catch(() => { if (store.near.get(asks) === made) store.near.delete(asks); });
      for (const [old, was] of [...store.near.entries()].slice(0, -24)) { store.near.delete(old); void was.filled.then(() => this.drop(was.name), () => undefined); }
    } else if (!held.has.has(table)) {
      held.has.add(table);
      // one at a time, so that two merges that bring the same new square do not both add it
      const { name, filled } = held;
      held.filled = filled.then(() => this.query(`INSERT INTO ${name} FROM squares_nearest(?::VARCHAR, ${ASKS}, ?::VARCHAR)`, [table, asks, name]));
      held.filled.catch(() => { if (store.near.get(asks) === held) store.near.delete(asks); });
    }
    await held.filled;
    return held.name;
  }

  // Where homes named by id are read from. They nearly always come from a search somebody just made, whose merge has them all:
  // everybody opening that list shares it. Otherwise the areas they are in are merged.
  private async mergedWith(ids: string): Promise<string | undefined> {
    for (const { areas, listed, table } of [...STORES.get(this.instance)?.kept.values() ?? []].reverse()) {
      const name = await table.catch(() => undefined);
      const [has] = name ? await this.query<{ all: boolean }>(`SELECT count(*) = len(?::JSON::VARCHAR[]) AS "all" FROM ${name} WHERE list_contains(?::JSON::VARCHAR[], home_id)`, [ids, ids]) : [];
      if (has?.all) return this.merged(areas, listed);
    }
    const areas = await this.query("FROM areas_of(?::JSON::VARCHAR[])", [ids]);
    return areas.length ? this.merged(JSON.stringify(areas), false) : undefined;
  }

  query = <T = Record<string, any>>(sql: string, values: DuckDBValue[] = []) => withConnection(this.instance, (db) => reader(db)<T>(sql, values));

  private toHome(row: Record<string, any>, criteria: Criterion[]): Home {
    return home.parse({
      ...row,
      criteria: criteria.map((c, i) => ({
        ask: c.ask, must_have: c.must_have,
        result: row.checks[i] === null ? "not_known" : row.checks[i] ? "met" : "missed",
        detail: detail(c, row, row.checks[i] === true),
      })),
    });
  }

  // What the map knows a name in a state to be: a city first, then a county, then a neighborhood of one city or of several.
  async placeNamed(name: string, state: string): Promise<{ kind: "city" | "county" } | { kind: "neighborhood"; found: Neighborhood[] } | undefined> {
    const [known] = await this.query<{ city: boolean; county: boolean }>(`SELECT (SELECT count(*) > 0 FROM zips_of(?::VARCHAR, ?::VARCHAR)) AS city,
      (SELECT count(*) > 0 FROM static_zips WHERE state = upper(?::VARCHAR) AND county_key(county) = county_key(?::VARCHAR)) AS county`, [name, state, state, name]);
    if (known!.city) return { kind: "city" };
    if (known!.county) return { kind: "county" };
    const found = await this.query<Neighborhood>("SELECT name, city, zip_codes, outline FROM neighborhoods_called(?::VARCHAR, ?::VARCHAR, NULL) WHERE len(zip_codes) > 0 ORDER BY city", [name, state]);
    return found.length ? { kind: "neighborhood", found } : undefined;
  }

  // Where the place to be near is: an address is looked up once, at the Census Bureau, and kept while the server runs.
  private readonly spots = new Map<string, Promise<{ latitude: number; longitude: number }>>();
  async settle(asked: Wants): Promise<Wants> {
    const { near } = asked;
    if (!near || near.latitude !== undefined && near.longitude !== undefined) return asked;
    const address = near.address!.trim();
    if (!this.spots.has(address)) this.spots.set(address, this.query<{ latitude: number; longitude: number }>("FROM placed_address(?::VARCHAR)", [address]).then(([found]) => {
      if (!found) throw new NoPlace(`The Census Bureau's map has no address "${address}". Check it, give the city and state with it, or pass the place's latitude and longitude.`);
      return found;
    }));
    const found = await this.spots.get(address)!.catch((error: unknown) => { this.spots.delete(address); throw error; });
    return { ...asked, near: { ...near, latitude: Number(found.latitude), longitude: Number(found.longitude) } };
  }

  // A search near a spot in a city also takes the ZIP codes around the spot, in whichever city: at most twelve, or none.
  async zipsNear(asked: Wants): Promise<string[]> {
    const near = spot(asked);
    if (!near) return [];
    const around = await this.query<{ zip_code: string }>("FROM zips_around(?::DOUBLE, ?::DOUBLE, ?::DOUBLE) LIMIT 13", [near.latitude, near.longitude, near.max_miles]);
    return around.length > 12 ? [] : around.map((z) => z.zip_code);
  }

  // The areas a search names: the city, or one for each ZIP code, in the city and state the static layer says it is in. A
  // city the person named with their ZIP code stands.
  private async areas(where: Where, asked: Wants = {}): Promise<Area[]> {
    const { looking_to } = where, city = where.city ?? "";
    let zip_codes = where.zip_codes?.length ? where.zip_codes : where.zip_code && !city ? [where.zip_code] : [];
    if (!zip_codes.length && !city.trim()) throw new NoPlace("Name a city or a ZIP code: a state alone is too wide to search for homes. find_areas narrows a state to ZIP codes.");
    if (!zip_codes.length && !where.zip_code) {
      // A county is not a city: no site has a page for it, and the map knows its ZIP codes.
      const place = await this.placeNamed(city, where.state);
      if (place?.kind === "county") throw new NoPlace(`${city} is a county, not a city. Call find_areas with state ${where.state} and county "${city.replace(/\s+county$/i, "")}" for its ZIP codes, then search_homes with those zip_codes.`);
      // A neighborhood is searched by the ZIP codes it stands in; one name in several cities is a question for the person.
      if (place?.kind === "neighborhood") {
        if (place.found.length > 1) throw new NoPlace(`${city} is a neighborhood of several cities in ${where.state}: ${place.found.map((n) => n.city).join(", ")}. Ask which one, then search with that city's name and the neighborhood's ZIP codes: ${place.found.map((n) => `${n.city} ${n.zip_codes.join(" ")}`).join("; ")}.`);
        zip_codes = place.found[0]!.zip_codes.slice(0, 12);
      } else {
        // Near a spot: the city as it was named, and the ZIP codes around the spot, whose homes may give another city's name.
        const zips = await this.zipsNear(asked);
        const around = zips.length ? await this.query<{ zip_code: string; city: string; state: string }>("FROM zip_places(?::JSON::VARCHAR[])", [JSON.stringify(zips)]) : [];
        return [{ city, state: where.state, looking_to }, ...around.map((z) => ({ city: z.city, state: z.state, zip_code: z.zip_code, looking_to }))];
      }
    }
    if (!zip_codes.length) return [{ city, state: where.state, zip_code: where.zip_code, looking_to }];
    const known = new Map((await this.query<{ zip_code: string; city: string; state: string }>("FROM zip_places(?::JSON::VARCHAR[])", [JSON.stringify(zip_codes)])).map((z) => [z.zip_code, z]));
    // A ZIP code nobody knows, with no city beside it, would be asked of the sites as a whole state.
    const unknown = zip_codes.filter((zip_code) => !known.has(zip_code) && !city.trim());
    if (unknown.length) throw new NoPlace(`No place is known for ZIP code ${unknown.join(", ")}. Check the number, or name the city.`);
    return [...new Set(zip_codes)].map((zip_code) => ({ city: known.get(zip_code)?.city ?? city, state: known.get(zip_code)?.state ?? where.state, zip_code, looking_to }));
  }

  // Every home in the areas, best first: the best `limit`, and any already on screen.
  private async rank(areas: Area[], asked: Wants, limit: number, shown: string[] = []) {
    const criteria = criteriaFor(asked), asks = nearbyAsks(asked);
    // All the areas in one question, and for renting or buying without the homes that are not on the market.
    const listed = areas[0]!.looking_to !== "any";
    const began = performance.now();
    const table = await this.merged(JSON.stringify(areas.map((a) => ({ city: a.city, state: a.state, zip_code: a.zip_code ?? null }))), listed);
    const made = performance.now();
    const squares = asks.length ? await this.withNearest(table, JSON.stringify(asks)) : "merged.no_squares";
    const merged = performance.now();
    const values: DuckDBValue[] = [table, squares];
    const status = listed ? `WHERE status = '${areas[0]!.looking_to === "rent" ? "for_rent" : "for_sale"}'` : "";
    const checked = checkedHomes(criteria, asked, `(FROM homes_with_nearest(?::VARCHAR, ?::VARCHAR) ${status})`, values);
    const count = (condition: string) => `count(DISTINCT place_id) FILTER (WHERE ${condition})::INTEGER`;
    const musts = criteria.flatMap((c, i) => (c.must_have ? [i] : []));
    // On the market first, a price that may not be the home's after the ones that are, then fewest unknowns, most wishes met, nearest, cheapest, and among homes without a price
    // the closest to the places asked for. A place shows its best home.
    const order = `NOT fits, status = 'not_listed', price_note IS NOT NULL, len(list_filter([${musts.map((i) => `checks[${i + 1}]`).join(", ")}]::BOOLEAN[], lambda c: c IS NULL)),
      len(list_filter(checks, lambda c: c)) DESC, miles_away NULLS LAST, price_usd NULLS LAST, list_sum(list_transform(nearby, lambda n: n.miles)) NULLS LAST, home_id`;
    // One statement, so the counts and the homes agree even while more homes are landing.
    const [totals] = await this.query(
      `WITH candidates AS MATERIALIZED (SELECT *, ${passes(criteria)} AS fits FROM (${checked.sql})), best AS (
         SELECT *, row_number() OVER (ORDER BY ${order}) AS rank FROM candidates WHERE fits
         QUALIFY row_number() OVER (PARTITION BY place_id ORDER BY ${order}) = 1 ORDER BY ${order} LIMIT ${limit}),
       -- a home on screen stays, unless a better listing of the same place has taken its row
       showing AS (SELECT * EXCLUDE (rank) FROM best UNION FROM candidates WHERE list_contains(?::JSON::VARCHAR[], home_id) AND place_id NOT IN (SELECT place_id FROM best)),
       counts AS (
         SELECT ${count("true")} AS homes_in_area, ${count("fits")} AS total_matches,
           [${musts.map((i) => count(passes(criteria, i))).join(", ")}]::INTEGER[] AS without FROM candidates)
       SELECT counts.*, (SELECT list(showing ORDER BY ${order}) FROM showing) AS found,
         (SELECT list({'was': c.home_id, 'now': b.home_id}) FROM candidates c JOIN best b USING (place_id) WHERE c.home_id <> b.home_id AND list_contains(?::JSON::VARCHAR[], c.home_id)) AS replaced
       FROM counts`, [...checked.values, JSON.stringify(shown), JSON.stringify(shown)]);
    const total_matches = Number(totals!.total_matches);
    // For whoever looks after the server: where a search's time went. Nothing in the search reads a clock to decide anything.
    log("search.rank", { areas: areas.length, merge_ms: Math.round(made - began), nearest_ms: Math.round(merged - made), rank_ms: Math.round(performance.now() - merged), homes: Number(totals!.homes_in_area), matches: total_matches });
    return {
      homes: ((totals!.found ?? []) as Record<string, any>[]).map((row) => this.toHome(row, criteria)),
      replaced: Object.fromEntries(((totals!.replaced ?? []) as { was: string; now: string }[]).map(({ was, now }) => [was, now])),
      total_matches,
      homes_in_area: Number(totals!.homes_in_area),
      if_you_drop: total_matches > 0 ? [] : musts
        .map((i, n) => ({ ask: criteria[i]!.ask, homes: Number(totals!.without[n]) }))
        .filter((drop) => drop.homes > 0)
        .sort((a, b) => b.homes - a.homes),
    };
  }

  // How the question's tasks stand, and how much of what there is they have brought.
  private async look(place: string, { readings, zips, named }: Plan, addresses: number): Promise<Loading> {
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
      first_round: !loading.some((t) => t.first_round), coverage: judge(sites, records ?? null, addresses, place, done),
    };
  }

  // What a question needs read, worked out once: a list on screen asks again at every landing, and so does everybody who
  // asks the same. Kept for ten minutes at most, as a merge is, since what is fresh enough not to be read again changes.
  private readonly plans = new Map<string, Promise<{ areas: Area[]; place: string; planned: Plan; city: { addresses: number } | undefined }>>();
  private planned(where: Where, asked: Wants) {
    const filters = filtersFor(where, asked), near = spot(asked);
    const key = JSON.stringify([where.city, where.state, where.zip_code, where.zip_codes, where.looking_to, filters, near && [near.latitude, near.longitude, near.max_miles], Math.floor(Date.now() / 600_000)]);
    const held = this.plans.get(key);
    if (held) return held;
    const made = (async () => {
      const areas = await this.areas(where, asked), place = where.zip_codes?.length ? `these ${areas.length} ZIP codes` : areas[0]!.city;
      const planning = performance.now(), { rows } = this.runner!, planned = await planAll(rows, areas, filters);
      log("search.plan", { areas: areas.length, plan_ms: Math.round(performance.now() - planning), readings: planned.readings.length });
      const [city] = where.zip_codes?.length
        ? await rows<{ addresses: number }>("SELECT coalesce(sum(homes.total), 0)::INTEGER AS addresses FROM static_zips WHERE list_contains(?::JSON::VARCHAR[], zip_code)", [JSON.stringify(where.zip_codes)])
        : await rows<{ addresses: number }>("SELECT coalesce(sum(homes.total), 0)::INTEGER AS addresses FROM static_zips WHERE zip_code IN (FROM zips_of(?::VARCHAR, ?::VARCHAR))", [areas[0]!.city, where.state]);
      return { areas, place, planned, city };
    })();
    this.plans.set(key, made);
    made.catch(() => { if (this.plans.get(key) === made) this.plans.delete(key); });
    for (const old of [...this.plans.keys()].slice(0, -50)) this.plans.delete(old);
    return made;
  }

  // Asks for everything the question needs, then reads again each time some of it lands, until `enough` says so.
  private async follow<T>(where: Where, asked: Wants, enough: (loading: Loading, areas: Area[]) => Promise<T | undefined>, signal?: AbortSignal): Promise<T> {
    if (!this.runner) {
      const areas = await this.areas(where, asked), place = where.zip_codes?.length ? `these ${areas.length} ZIP codes` : areas[0]!.city;
      return (await enough({ marker: 0, still_loading: [], could_not_read: [], done: true, first_round: true, coverage: judge([], null, 0, place, true) }, areas))!;
    }
    const { ask } = this.runner, { areas, place, planned, city } = await this.planned(where, asked);
    await ask(planned.tasks);
    for (;;) {
      const landing = this.runner.next(planned.mine, signal); // listens before looking, so nothing lands unheard in between
      try {
        const records = async () => (where.looking_to === "any" ? 0 : this.askRecords(areas, planned));
        await records();
        const loading = await this.look(place, planned, city!.addresses), answer = await enough(loading, areas);
        // A listing that landed since the records were asked for is in the answer: its ZIP code's records are asked for before
        // it leaves. An answer that says something is loading leaves as it is: made again each time, it would wait until a whole
        // city had landed. Only one that says all is here is made again, to say that records are loading.
        if (answer !== undefined) { if (await records() && loading.done) continue; return answer; }
        await landing.heard;
      } finally { landing.stop(); }
    }
  }

  // The home records of each ZIP code where a listing has landed since last time.
  private async askRecords(areas: Area[], { zips, named }: Plan) {
    const found = await this.runner!.rows<{ zip_code: string }>(`SELECT DISTINCT zip_code FROM listings_among(${AREAS}) WHERE status = ? AND regexp_matches(zip_code, '^\\d{5}$') AND NOT list_contains(?::JSON::VARCHAR[], zip_code)`,
      [JSON.stringify(areas.map((a) => ({ city: a.city, state: a.state, zip_code: a.zip_code ?? null }))), areas[0]!.looking_to === "rent" ? "for_rent" : "for_sale", JSON.stringify(zips)]);
    const tasks = zipTasks(found.map((row) => row.zip_code));
    zips.push(...found.map((row) => row.zip_code));
    for (const { task } of tasks) named.add(task);
    await this.runner!.ask(tasks);
    return tasks.length;
  }

  // Answers as soon as there is a home that fits, and one we can place if they asked what is near it; or when every site
  // has answered once and none has one; or when nothing more is coming.
  async search(where: Where, wants: Wants, limit: number, { signal, heard }: { signal?: AbortSignal; heard?: (loading: Loading) => void } = {}): Promise<SearchResult> {
    const asked = await this.settle(wants);
    const placed = asked.near !== undefined || (asked.nearby ?? []).length > 0;
    return this.follow(where, asked, async (loading, areas) => {
      heard?.(loading);
      const { done, first_round, ...rest } = loading, { replaced: _, ...found } = await this.rank(areas, asked, limit);
      const enough = found.homes.some((h) => !placed || h.latitude !== null) || (first_round && found.homes_in_area > 0) || done;
      return enough ? { ...found, ...rest } : undefined;
    }, signal);
  }

  // What a list on screen is missing: answers at the next landing after `marker`. `shown` maps each home on screen to its version.
  async updates(where: Where, wants: Wants, limit: number, marker: number, shown: Record<string, string>, signal?: AbortSignal): Promise<Update> {
    const asked = await this.settle(wants);
    return this.follow(where, asked, async ({ first_round: _, ...loading }, areas) => {
      if (loading.marker <= marker && !loading.done) return undefined;
      const { homes, total_matches, replaced } = await this.rank(areas, asked, limit, Object.keys(shown));
      return { ...loading, total_matches, replaced, order: homes.map((h) => h.home_id), homes: homes.filter((h) => shown[h.home_id] !== versionOf(h)) };
    }, signal);
  }

  // Which ZIP codes answer a question about places, from the static layer alone: no home is fetched for it.
  async findAreas(scope: { state?: string; city?: string; county?: string; around?: { latitude: number; longitude: number; within_miles: number } }, places: PlaceAsk[], limit: number, facts: FactAsk[] = [], school_district?: string): Promise<AreasFound> {
    const asks = places.map((p) => ({ kind: p.kind, detail: p.detail ?? null, name: p.name ?? null, max_miles: p.max_miles ?? 1, min_count: p.min_count ?? 1, min_students: p.min_students ?? null, max_students: p.max_students ?? null }));
    const ask = (asks: unknown[], facts: unknown[], district: string | null, limit: number) => this.query(`FROM areas_for(?::VARCHAR, ?::VARCHAR, ?::DOUBLE, ?::DOUBLE, ?::DOUBLE,
      ?::JSON::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, max_miles DOUBLE, min_count INTEGER, min_students INTEGER, max_students INTEGER)[], ?::JSON::STRUCT(fact VARCHAR, min DOUBLE, max DOUBLE)[], ?::VARCHAR, ?::VARCHAR) LIMIT ${limit}`,
      [scope.state ?? null, scope.city ?? null, scope.around?.latitude ?? null, scope.around?.longitude ?? null, scope.around?.within_miles ?? null, JSON.stringify(asks), JSON.stringify(facts), district, scope.county ?? null]);
    // The Census Bureau records nothing above these: asked for more, the places at the top are the answer, not none.
    const atMost = (f: FactAsk) => (f.min !== undefined && TOP[f.fact] !== undefined ? Math.min(f.min, TOP[f.fact]!) : f.min ?? null);
    const found = await ask(asks, facts.map((f) => ({ fact: f.fact, min: atMost(f), max: f.max ?? null })), school_district ?? null, limit);
    // None fits: how many were looked at, so that "none of these" is told apart from "no such place".
    const looked_at = found.length ? Number(found[0]!.looked_at) : Number((await ask([], [], null, 1))[0]?.looked_at ?? 0);
    const said = (p: PlaceAsk) => `${p.min_count && p.min_count > 1 ? `${p.min_count}+ ` : ""}${called(p)} in it or within ${p.max_miles ?? 1} mi of it`;
    return {
      zip_codes_fitting: Number(found[0]?.fitting ?? 0), zip_codes_looked_at: looked_at,
      areas: found.map(({ fitting: _, looked_at: __, why, facts: values, ...area }) => area_.parse({ ...area, facts: (values as { fact: string; value: unknown }[]).map((f) => ({ fact: f.fact, value: f.value === null ? null : Number(f.value) })), why: (why as { ask: number }[]).map(({ ask, ...w }) => ({ ...w, ask: said(places[ask - 1]!) })) })),
    };
  }

  // The homes asked for, in the order asked. An id we do not hold is simply absent.
  async byIds(ids: string[], wants: Wants = {}): Promise<Home[]> {
    const asked = await this.settle(wants);
    const criteria = criteriaFor(asked), wanted = JSON.stringify([...new Set(ids)]), mine = nearbyAsks(asked);
    const asks = [...mine, ...HOME_KINDS.filter((kind) => !mine.some((a) => a.kind === kind && !a.detail && !a.name && !a.min_students && !a.max_students)).map((kind) => ({ kind, detail: null, name: null, min_students: null, max_students: null }))];
    const table = await this.mergedWith(wanted);
    if (!table) return [];
    const checked = checkedHomes(criteria, asked, `homes_near_from(?::VARCHAR, ${ASKS}, ?::JSON::VARCHAR[])`, [table, JSON.stringify(asks), wanted]);
    const found = new Map((await this.query(checked.sql, checked.values)).map((row) => [row.home_id, this.toHome(row, criteria)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
}
