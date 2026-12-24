// Everything the tools ask of the homes. They live in a Quack API process of their own (db/serve_homes.sql); this file calls its
// routes (db/routes/homes.sql, places.sql, fetch.sql) and puts what they answer in words. All matching happens there, in SQL.
import { createHash } from "node:crypto";
import { z } from "zod";
import { detailTasks, liveRunner } from "./fetch.js";
import { log, reason } from "./log.js";
import type { Local } from "./money.js";
import { LOOKING_TO, onRecord, planAll, STATUS, unread, zipTasks, type Area, type Filters, type LookingTo, type Plan, type Where } from "./plan.js";
import { Quack } from "./quack.js";
import type { Runner } from "./runner.js";
import * as words from "./words.js";

// What people ask for by name. How listing sites word each is in db/7_criteria.sql (features_named).
const FEATURES = ["pets_allowed", "in_unit_laundry", "laundry_in_building", "short_lease", "garage", "parking", "pool", "gym", "air_conditioning", "dishwasher",
  "balcony_or_patio", "hardwood_floors",
  "walk_in_closet", "fireplace", "elevator", "furnished", "ev_charging", "yard", "basement", "waterfront", "dogs_allowed", "cats_allowed", "fenced_yard",
    "price_reduced", "new_construction", "distressed_sale"] as const;
// What was asked cannot be searched as it stands: an ordinary answer to the person, not a fault of the server.
// The message is for the model. `said` is the same for the person, when the search was made in the view.
export class NoPlace extends Error {
  constructor(message: string, readonly said = "The map has no such place. Check the spelling, or give a ZIP code.") { super(message); }
}
// The address has no sign-in, and each new city is read from every listing site. So many new ones a minute and no more, whoever asks;
// a city read in the last hour is not new. By caller it cannot be counted: everybody who comes through ChatGPT has the same address.
export const NEW_CITIES = 60;
export const KEPT_ADDRESSES = 1000; // that were looked up; the oldest go first
export type Neighborhood = { name: string; city: string; zip_codes: string[]; outline: boolean };

// The kinds of place in the static layer (db/static) a home can be asked to be near.
const HOME_KINDS = ["school", "college", "grocery", "small_grocery", "pharmacy", "hospital", "library", "park", "nature_reserve", "playground", "dog_park",
  "train_station", "bus_stop", "ferry_terminal", "airport"] as const;
// More that a search can ask for by name. They are not looked up for every home that is opened, as the ones above are.
const KINDS = [...HOME_KINDS, "coffee_shop", "restaurant", "bar", "gym", "beach", "lake", "daycare", "urgent_care", "emergency_room", "veterinarian",
  "farmers_market", "golf_course", "hiking_trail", "swimming_pool",
  "movie_theater", "museum", "community_center"] as const;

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
  max_year_built: z.number().int().min(1600).max(2100).optional()
    .describe("'Built in the 1960s' is min_year_built 1960 and max_year_built 1969; 'prewar' is max_year_built 1939."),
  street: z.string().regex(/[a-z0-9]/i).optional()
    .describe("The street the home must be on, with the house number if they gave one, e.g. 'Lake Shore Drive' or '400 Elm'. Spelled either way: Drive or Dr."),
  property_types: z.array(z.enum(["single-family", "condo", "townhouse", "multi-family", "apartment"])).optional(),
  features: z.array(z.enum(FEATURES)).optional()
    .describe("Every one of these. Put anything not in this list in other_wishes. 'Has a dog' is dogs_allowed, 'a cat' cats_allowed: met only when a " +
    "listing names the animal, since many say only that pets are welcome, which is pets_allowed."),
  any_features: z.array(z.enum(FEATURES)).min(2).optional().describe("At least one of these: 'a pool or a gym, either one'."),
  min_lot_sqft: z.number().positive().max(1e9).optional().describe("The land the home stands on. An acre is 43,560 sq ft."),
  max_lot_sqft: z.number().positive().max(1e9).optional(),
  max_hoa_usd_month: z.number().optional().describe("For sale: most the HOA may charge a month. A home whose page names no fee is not_known, never 'no HOA'."),
  min_garage_spaces: z.number().optional().describe("'Two-car garage' is 2."),
  max_stories: z.number().optional().describe("'Single story' is 1."),
};
const requirements = z.object(criteriaShape);

// The same fields without the words that explain them. Three tools take what search_homes takes, and ChatGPT reads every tool
// before it reads the person: once is enough. (A clone made from its definition leaves the description behind.)
const unsaid = <S extends z.ZodRawShape>(shape: S) =>
  Object.fromEntries(Object.entries(shape).map(([name, field]) => [name, (field as z.ZodType).clone((field as z.ZodType).def)])) as unknown as S;

const nearShape = {
  label: z.string().optional().describe("The place as the person named it, e.g. 'Penn Station'."),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  address: z.string().min(5).max(200).optional()
    .describe("In place of latitude and longitude when you only have a street address, with city and state: '233 S Wacker Dr, Chicago, IL'. The server " +
    "finds where it is."),
  max_miles: z.number().positive().max(100).optional(),
  max_minutes: z.number().positive().max(120).optional()
    .describe("In place of max_miles: 'a 25 minute bike ride'. An estimate from straight-line distance at an ordinary pace, without traffic; say so."),
  by: z.enum(["foot", "bike", "car"]).optional().describe("How they travel, with max_minutes. Left out: car."),
};
const nearbyShape = {
  kind: z.enum(KINDS),
  detail: z.string().optional().describe("As in find_areas: a word its description must contain, e.g. 'high', 'public', 'elementary'."),
  name: z.string().optional().describe("Words its name must contain, e.g. 'whole foods'."),
  min_students: z.number().int().min(1).max(100_000).optional()
    .describe("Schools only, as in find_areas: pass the same numbers here, so that the distance is to a school of that size."),
  max_students: z.number().int().min(1).max(100_000).optional(),
  max_miles: z.number().positive().max(5).default(1),
};
type Near = z.infer<z.ZodObject<typeof nearShape>>;
const placed = (n: Near) => (n.latitude !== undefined && n.longitude !== undefined) || n.address !== undefined,
  PLACED = "Give latitude and longitude, or an address.";
const limited = (n: Near) => n.max_miles !== undefined || n.max_minutes !== undefined, LIMITED = "Give max_miles or max_minutes.";
const nearOf = (shape: typeof nearShape) => z.object(shape).refine(placed, PLACED).refine(limited, LIMITED).optional();

export const wantsShape = {
  must_have: requirements.optional().describe("Requirements. A home that fails one is left out. A home with no data on one is kept and marked not_known."),
  nice_to_have: z.object(unsaid(criteriaShape)).optional()
    .describe("Preferences, with the same fields. They affect the order and are reported, but never remove a home."),
  near: nearOf(nearShape).describe(
    "One named place the home should be close to. Straight-line distance. Use a place the person named, never their own location. In a city, homes in the " +
    "ZIP codes around the place are searched, across the city line too."),
  also_near: z.array(z.object(unsaid(nearShape)).refine(placed, PLACED).refine(limited, LIMITED)).max(3).optional()
    .describe("More named places it must be close to as well, each with its own limit and the same fields as near: a second workplace, a parent's home. " +
    "near is the first; every one must hold."),
  nearby: z.array(z.object(nearbyShape)).optional()
    .describe("Kinds of place the home must have close by, whether or not its listing says so. Straight-line distance. school is where a school is, not " +
    "which one a home is assigned to; having no bus_stop on file is weaker evidence than having one."),
  sort: z.enum(["best", "lowest_price", "newest_built", "highest_yield"]).optional()
    .describe("The order among homes that fit equally well. best (left out): the homes most is known about first, then those priced nearest to what is " +
    "typical there for the size. lowest_price: 'cheapest first'. newest_built: by year built. highest_yield: by as_rental.yield_percent, for buying to let."),
  other_wishes: z.array(z.string()).max(10).optional()
    .describe("Anything else they asked for that no other field covers, in their words, e.g. 'quiet street'. Reported as not_known, so nothing they asked " +
    "for is lost."),
};
// For the tools that come after a search and take what it was asked. A word that is not on a list is still turned down, by name;
// only the lists themselves are not sent again.
const oneOf = (list: readonly string[]) => z.string().refine((word) => list.includes(word), `One of: ${list.join(", ")}.`);
const sameRequirements = z.object(
  { ...unsaid(criteriaShape), features: z.array(oneOf(FEATURES)).optional(), any_features: z.array(oneOf(FEATURES)).min(2).optional() });
export const sameWants = {
  must_have: sameRequirements.optional()
    .describe("This, nice_to_have, near, also_near, nearby, sort and other_wishes: the same fields and words as in search_homes."),
  nice_to_have: sameRequirements.optional(),
  near: nearOf(unsaid(nearShape)),
  also_near: z.array(z.object(unsaid(nearShape)).refine(placed, PLACED).refine(limited, LIMITED)).max(3).optional(),
  nearby: z.array(z.object({ ...unsaid(nearbyShape), kind: oneOf(KINDS) })).optional(),
  sort: z.enum(["best", "lowest_price", "newest_built", "highest_yield"]).optional(),
  other_wishes: z.array(z.string()).max(10).optional(),
} as unknown as typeof wantsShape;
const wants = z.object(wantsShape);
export type Wants = z.infer<typeof wants>;

export const areaShape = {
  city: z.string().min(1).optional().describe("City to search, e.g. Austin. If they gave only a ZIP code, the city it is in. Not needed with zip_codes."),
  state: z.string().length(2).describe("Two-letter state code."),
  zip_code: z.string().regex(/^\d{5}$/).optional().describe("Only homes in this ZIP code."),
  zip_codes: z.array(z.string().regex(/^\d{5}$/)).min(1).max(12).optional()
    .describe("The ZIP codes find_areas returned. Only these are fetched and searched; they may lie in more than one city or state."),
  looking_to: z.enum(LOOKING_TO)
    .describe("rent or buy: only homes a listing site shows for that today. off_market: only homes on record that no listing site shows, for 'not for sale' " +
    "or 'off market'; they have no price, some have a last sale. any: all of these together."),
};

export const sameArea: typeof areaShape = unsaid(areaShape);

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
  price_note: z.string().nullable()
    .describe("Set when the price looks too low to be the whole home's: a rent that may be for one bedroom, or a sale price that may be an opening bid. Say " +
    "it with the price, and never call the budget met."),
  monthly_costs: z.object({ property_tax_usd: z.number().nullable(), home_insurance_usd: z.number().nullable(), electricity_usd: z.number()
    .nullable() }).nullable()
    .describe("Homes for sale only: what owning it typically costs each month beside the mortgage. Property tax is the rate owners pay in its ZIP code on " +
      "this asking price; insurance and electricity are the middle bills of that ZIP code (Census Bureau). Typical for the area, not a quote for this home: " +
      "say so. A part that is null is not known and is left out. Never add a mortgage payment unless the person gives a rate and a deposit."),
  as_rental: z.object({ fair_rent_usd: z.number(), yield_percent: z.number() }).nullable()
    .describe("For sale, for buying to let: HUD's fair rent for its ZIP code and bedrooms (with utilities), and a year of it as a percentage of the price, " +
      "before costs. The area's, not this home's: say so."),
  sale: z.object({ stories: z.number().nullable(), garage_spaces: z.number().nullable(), hoa_usd_month: z.number().nullable(),
    tax_usd_year: z.number().nullable(),
    days_on_market: z.number().nullable(), listed_on: z.string().nullable(), sale_status: z.string().nullable() }).nullable()
    .describe("For sale, from the home's own page once read: its own HOA fee and tax (monthly_costs is the area's). A null part is not known, never 'none'."),
  last_sold_usd: z.number().nullable(),
  last_sold_date: z.string().nullable(),
  photo_url: z.string().nullable(),
  features: z.array(z.string()),
  miles_away: z.number().nullable(),
  nearby: z.array(z.object({ kind: z.string(), name: z.string().nullable(), miles: z.number() })),
  listed_on: z.array(z.object({ source: z.string(), url: z.string(), price_usd: z.number().nullable(), price_max_usd: z.number().nullable(),
    bedrooms: z.number().nullable(), bathrooms: z.number().nullable(), sqft: z.number().nullable(), as_of: z.string() })),
  criteria: z.array(criterionResult),
});
export type Told = { photos: string[] | null; photos_there: number | null; days_listed: number | null; tour: string | null };
export type Home = z.infer<typeof home>;

// A home as ChatGPT reads it: what is not known is left out rather than sent as null, and the other sites only when there are any.
const known = <T extends object>(of: T) =>
  Object.fromEntries(Object.entries(of).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length))) as Partial<T>;
export const homeKnown = home.partial().required({ home_id: true, criteria: true }).extend({ criteria: z.array(criterionResult.partial({ detail: true })),
  listed_on: z.array(home.shape.listed_on.element.partial({ price_usd: true, price_max_usd: true, bedrooms: true, bathrooms: true, sqft: true })).optional() });
export const onlyKnown = (h: Home): z.infer<typeof homeKnown> => ({
  ...known({ ...h, listed_on: h.listed_on.length > 1 ? h.listed_on.map(known) : [] } as Home), home_id: h.home_id,
    criteria: h.criteria.map((c) => known(c) as typeof c),
});

// One thing asked: `ask` in words, and `what` with its numbers or words as home_meets checks it (db/7_criteria.sql). A wish nobody
// can check has a `what` that home_meets does not know, and so is never known.
type Check = { what: string; least?: number; most?: number; low?: number; high?: number; words?: string[]; text?: string; nearby?: number;
  latitude?: number; longitude?: number };
type Criterion = Check & { ask: string; must_have: boolean; trip?: Trip; to?: string };
// As the routes take them: every field, or null.
const asRows = (criteria: Criterion[]) =>
  criteria.map(({ what, must_have, least = null, most = null, low = null, high = null, words = null, text = null, nearby = null, latitude = null,
  longitude = null }) => ({ what, must_have, least, most, low, high, words, text, ask: nearby, latitude, longitude }));

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const named = (feature: string) => feature.replaceAll("_", " ");

function requirementCriteria(asked: z.infer<typeof requirements> | undefined, must_have: boolean): Criterion[] {
  if (!asked) return [];
  const found: Criterion[] = [];
  const least = (what: "min_price_usd" | "min_bedrooms" | "min_bathrooms" | "min_sqft" | "min_year_built" | "min_lot_sqft" | "min_garage_spaces",
    say: (n: number) => string) => {
    if (asked[what] !== undefined) found.push({ ask: say(asked[what]), must_have, what: what.replace("_usd", ""), least: asked[what] });
  };
  const most = (what: "max_bedrooms" | "max_bathrooms" | "max_sqft" | "max_year_built" | "max_lot_sqft" | "max_stories", say: (n: number) => string) => {
    if (asked[what] !== undefined) found.push({ ask: say(asked[what]), must_have, what, most: asked[what] });
  };
  // A building's homes of the size asked for are what its price is judged by.
  if (asked.max_price_usd !== undefined) found.push({ ask: `up to ${money(asked.max_price_usd)}`, must_have, what: "max_price", most: asked.max_price_usd,
    low: asked.min_bedrooms ?? 0, high: asked.max_bedrooms ?? 99 });
  least("min_price_usd", (n) => `at least ${money(n)}`);
  least("min_bedrooms", (n) => (n === 0 ? "studio or larger" : `${n}+ bedrooms`));
  least("min_bathrooms", (n) => `${n}+ bathrooms`);
  least("min_sqft", (n) => `${count(n)}+ sq ft`);
  least("min_year_built", (n) => `built ${n} or later`);
  most("max_bedrooms", (n) => (n === 0 ? "studio" : `up to ${n} bedroom${n === 1 ? "" : "s"}`));
  most("max_bathrooms", (n) => `up to ${n} bathroom${n === 1 ? "" : "s"}`);
  most("max_sqft", (n) => `up to ${count(n)} sq ft`);
  most("max_year_built", (n) => `built ${n} or earlier`);
  if (asked.street !== undefined) found.push({ ask: `on ${asked.street}`, must_have, what: "street", text: asked.street });
  if (asked.property_types?.length) found.push({ ask: asked.property_types.join(" or "), must_have, what: "property_type", words: asked.property_types });
  least("min_lot_sqft", (n) => `a lot of ${count(n)}+ sq ft`);
  most("max_lot_sqft", (n) => `a lot up to ${count(n)} sq ft`);
  if (asked.max_hoa_usd_month !== undefined) found.push({ ask: `HOA fee up to ${money(asked.max_hoa_usd_month)} a month`, must_have, what: "max_hoa",
    most: asked.max_hoa_usd_month });
  least("min_garage_spaces", (n) => `a garage for ${n}+ car${n === 1 ? "" : "s"}`);
  most("max_stories", (n) => (n === 1 ? "single story" : `up to ${n} stories`));
  if (asked.any_features?.length) found.push({ ask: asked.any_features.map(named).join(" or "), must_have, what: "any_feature", words: asked.any_features });
  for (const feature of asked.features ?? []) found.push({ ask: named(feature), must_have, what: "any_feature", words: [feature] });
  return found;
}

// What a listing site may be asked for: requirements only, never a preference. A budget for renting or buying says nothing
// about the other, so where both are read no price is sent.
export function filtersFor(where: Where, { must_have: must }: Wants): Filters {
  const priced = !onRecord(where.looking_to);
  return {
    zip_code: where.zip_code,
    min_price: priced && must?.min_price_usd !== undefined ? Math.floor(must.min_price_usd) : undefined,
    max_price: priced && must?.max_price_usd !== undefined ? Math.ceil(must.max_price_usd) : undefined,
    min_bedrooms: must?.min_bedrooms ? Math.ceil(must.min_bedrooms) : undefined,
    max_bedrooms: must?.max_bedrooms !== undefined && must.min_bedrooms ? Math.floor(must.max_bedrooms) : undefined,
    property_types: must?.property_types?.length ? must.property_types : undefined,
  };
}

// Miles in an hour door to door, and how much longer a street is than a straight line: minutes become a straight-line distance.
const PACE = { foot: 3, bike: 10, car: 28 }, DETOUR = 1.3;
type Trip = { label: string; by: keyof typeof PACE; most: number };
type Spot = { label: string; latitude: number; longitude: number; max_miles: number; ask: string; trip?: Trip };
const BY = { foot: "on foot", bike: "by bike", car: "by car" };
// The place to be near, once it is known where it is (Homes.settle): undefined when nothing was asked.
const spot = ({ near }: Wants): Spot | undefined => near && spotFrom(near);
function spotFrom(near: Near): Spot {
  if (near.latitude === undefined || near.longitude === undefined) throw new NoPlace(`Nobody has looked up where ${near.address} is.`);
  const label = near.label ?? near.address ?? `${near.latitude.toFixed(3)}, ${near.longitude.toFixed(3)}`, by = near.by ?? "car";
  const max_miles = near.max_miles ?? Math.max(0.1, Math.round(near.max_minutes! / 60 * PACE[by] / DETOUR * 10) / 10); // a minute on foot is not no way at all
  const ask = near.max_miles !== undefined ? `within ${max_miles} mi of ${label}`
    : `about ${near.max_minutes} min ${BY[by]} from ${label} (${max_miles} mi in a straight line)`;
  return { label, latitude: near.latitude, longitude: near.longitude, max_miles, ask,
    ...(near.max_minutes !== undefined && near.max_miles === undefined ? { trip: { label, by, most: near.max_minutes } } : {}) };
}

// "public high school", and the asks as db/3_homes.sql numbers them.
const called = ({ kind, detail, name, min_students: min, max_students: max }: { kind: string; detail?: string; name?: string; min_students?: number;
  max_students?: number }) =>
  [name, words.sort(detail, kind), min && max ? `of ${min} to ${max} students` : min ? `of ${min}+ students` : max ? `of up to ${max} students` : ""]
    .filter(Boolean).join(" ");
const nearbyAsks = (asked: Wants) => (asked.nearby ?? [])
  .map(({ kind, detail, name, min_students, max_students }) =>
  ({ kind: kind as string, detail: detail ?? null, name: name ?? null, min_students: min_students ?? null, max_students: max_students ?? null }));

function criteriaFor(asked: Wants): Criterion[] {
  const near = spot(asked);
  return [
    ...requirementCriteria(asked.must_have, true),
    ...(near ? [{
      ask: near.ask, must_have: true, what: "near", most: near.max_miles, trip: near.trip,
    }] : []),
    ...(asked.also_near ?? []).map(spotFrom)
      .map(({ ask, max_miles, trip, label, latitude, longitude }) =>
      ({ ask, must_have: true, what: "also_near", most: max_miles, trip, to: label, latitude, longitude })),
    ...(asked.nearby ?? []).map((place, i) => ({
      ask: `${called(place)} within ${place.max_miles} mi`, must_have: true, what: "nearby", most: place.max_miles, nearby: i + 1,
    })),
    ...requirementCriteria(asked.nice_to_have, false),
    ...(asked.other_wishes ?? []).map((ask) => ({ ask, must_have: false, what: "wish" })),
  ];
}

// The same search with one thing given up, for the view to run when the person says so.
export function without(asked: Wants, ask: string, must_have = true): Wants | undefined {
  const { must_have: must = {}, nice_to_have: nice = {}, also_near = [], nearby = [], other_wishes: wishes = [] } = asked;
  const fewerOf = (of: Record<string, unknown>) => Object.entries(of).flatMap(([key, value]) => [
    ...(Array.isArray(value) && value.length > 1 ? value.map((one) => ({ ...of, [key]: value.filter((other) => other !== one) })) : []),
    Object.fromEntries(Object.entries(of).filter(([other]) => other !== key)),
  ]);
  const fewer = [
    ...fewerOf(must).map((must_have) => ({ ...asked, must_have })), ...fewerOf(nice).map((nice_to_have) => ({ ...asked, nice_to_have })),
    { ...asked, near: also_near[0], ...(also_near.length ? { also_near: also_near.slice(1) } : {}) }, // the next place takes its turn
    ...also_near.map((_, i) => ({ ...asked, also_near: also_near.filter((_, other) => other !== i) })),
    ...nearby.map((_, i) => ({ ...asked, nearby: nearby.filter((_, other) => other !== i) })),
      ...wishes.map((_, i) => ({ ...asked, other_wishes: wishes.filter((_, other) => other !== i) })),
  ] as Wants[];
  const asks = (wants: Wants) => criteriaFor(wants).map((c) => `${c.must_have} ${c.ask}`), all = asks(asked), one = `${must_have} ${ask}`;
  return fewer.find((wants) => { const left = asks(wants); return left.length === all.length - 1 && left.filter((a) => a === one)
    .length < all.filter((a) => a === one).length; });
}
// Everything asked, each with the search that is left without it.
export const needsOf = (asked: Wants) => criteriaFor(asked).map((c) => ({ ask: c.ask, must_have: c.must_have, wants: without(asked, c.ask, c.must_have) }));

// A home as the routes give it: what the view shows of it, and `checks`, one for each criterion.
type Row = Omit<Home, "criteria" | "nearby"> & { checks: (boolean | null)[]; nearby: { ask: number; kind: string; name: string | null; miles: number }[] };

// As miles_between (db/3_homes.sql) measures it.
function milesTo(home: Pick<Home, "latitude" | "longitude">, latitude: number, longitude: number): number | null {
  if (home.latitude === null || home.longitude === null) return null;
  const rad = Math.PI / 180, half = (d: number) => Math.sin(d * rad / 2) ** 2;
  return 3958.8 * 2 * Math.asin(
    Math.sqrt(half(latitude - home.latitude) + Math.cos(home.latitude * rad) * Math.cos(latitude * rad) * half(longitude - home.longitude)));
}

function detail(criterion: Criterion, row: Row, met: boolean): string | null {
  const { latitude, longitude, to } = criterion, away = latitude === undefined ? row.miles_away : milesTo(row, latitude, longitude!);
  if (criterion.trip && away !== null) {
    const { label, by, most } = criterion.trip, minutes = Math.max(1, Math.round(away * DETOUR / PACE[by] * 60));
    // at the edge, rounding must not contradict the mark
    return `About ${met ? Math.min(minutes, most) : Math.max(minutes, most + 1)} min ${BY[by]} to ${label}`;
  }
  // at the edge, rounding must not contradict the mark
  if (to !== undefined && away !== null) return `${away.toFixed(Math.abs(away - criterion.most!) < 0.05 ? 2 : 1)} mi to ${to}`;
  const nearest = criterion.nearby && row.nearby.find((n) => n.ask === criterion.nearby);
  return nearest ? `${nearest.name ?? words.place(nearest)}, ${nearest.miles} mi` : null;
}

// A question about places, asked of the static layer before any home is fetched.
export const placeAsk = z.object({
  kind: z.enum(KINDS),
  detail: z.string().optional()
    .describe("A word the place's description must contain. Schools say public, private or public charter; elementary, middle or high; and their grades, " +
    "e.g. 'high', 'charter', 'grades 9-12'. Hospitals say general, critical access, children, women, or military or veterans."),
  name: z.string().optional().describe("Words the place's name must contain, e.g. 'montessori', 'whole foods'."),
  max_miles: z.number().positive().max(5).default(1).describe("How far from the ZIP code's homes the place may be, if it is not in the ZIP code itself."),
  min_count: z.number().int().min(1).max(50).default(1).describe("How many such places there must be, e.g. 3 for 'several parks'."),
  min_students: z.number().int().min(1).max(100_000).optional()
    .describe("Schools only: the fewest students it may have. 'A high school of about 1,000' is min_students 800 and max_students 1200. Known for public " +
    "schools, not private ones."),
  max_students: z.number().int().min(1).max(100_000).optional(),
});
// What the map knows about a ZIP code as a whole. All measured things; nothing about who lives there.
export const factAsk = z.object({
  fact: z.enum(["people", "home_value_usd", "rent_usd", "property_tax_usd", "commute_minutes", "homes_built_year", "walkability", "violent_crime_per_1000",
    "property_crime_per_1000", "share_in_flood_zone", "flood_risk", "wildfire_risk", "hurricane_risk", "tornado_risk", "earthquake_risk", "winter_low_f",
    "summer_high_f", "snow_inches", "rain_inches", "school_rank"])
    .describe("school_rank: 0 to 100, how the five public schools nearest to where people live did in the state's reading and math tests of 2018-19, " +
    "against schools of the same level in that state; 'good schools' is min 70. Say the year, that it compares within one state only, and that it is not " +
    "the school an address is assigned to. people: how many live there. home_value_usd, rent_usd (a month), property_tax_usd (a year): what is typical " +
    "there, from the Census Bureau. commute_minutes: the usual way to work. homes_built_year: the typical year. walkability: 1 to 20, EPA. Crime: reported " +
    "a year per 1,000 people, where the police report it. It is one figure for a whole police force, so every ZIP code of one city has the same number: it " +
    "compares towns, never parts of a city, and must not be presented as a comparison of neighborhoods. share_in_flood_zone: 0 to 1, FEMA. The risks: 0 to " +
    "100 against the rest of the country, FEMA. Climate: a usual winter night and summer afternoon in F, and inches a year."),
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
  why: z.array(z.object({ ask: z.string(), places: z.number(), nearest: z.string().nullable(), detail: z.string().nullable(), students: z.number().nullable()
    .describe("Of the nearest, if it is a school that reports them."), miles: z.number() }))
    .describe("For each thing asked: how many such places, and the nearest to where the ZIP code's addresses are."),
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
  records: z.object({ expected: z.number().nullable(), read: z.number(), complete: z.boolean() }).nullable()
    .describe("Home records read, against the homes the Census Bureau counts in the same ZIP codes. complete: every ZIP code's file was read, not that the " +
    "two numbers agree; read is usually the lower, as an apartment building is often one record."),
  looks_wrong: z.array(z.string()).describe("Numbers that cannot be right, so part of this answer is probably missing."),
  partial: z.boolean().describe("True: this is not everything there is. Tell the person."),
  summary: z.string(),
});
export type Coverage = z.infer<typeof coverageShape>;
type Site = Coverage["sites"][number] & { whole_city: boolean; closed_here?: boolean; unread?: number };

// How much of a site's list is read. The sites put their lists in no order that says which home is better, so a few pages of each are a
// fair sample of a whole city (Austin: seven of forty reach the same ZIP codes at the same prices), and the forty cost ten times as
// much. A question reads FIRST_PAGES later pages, shared between its lists, and DEEPER times as many with each round after that:
// by itself while fewer than PLENTY homes fit, else when the person asks for more.
const FIRST_PAGES = 8, DEEPER = 3, PLENTY = 48, LAST_ROUND = 9;
// Home records are of every home there is, so a search of what is on record (off the market, or any) goes by ZIP code: a part of about so
// many homes at a time, MOST_PARTS at most. All 600,000 of Houston took the live server over two minutes, and ChatGPT waits for one.
const PART_HOMES = 30_000, PART_ZIPS = 6, MOST_PARTS = 4;
// The cheapest homes are not in a sample, but it tells what they cost: a list holds MOST_SHOWN at most, so the sites are then asked for the
// homes up to the price of the sample's cheapest MOST_SHOWN, and those are read to the last page.
const MOST_SHOWN = 25;
const upto = (round: number, lists: number) => 1 + (round === 1 ? Math.floor(FIRST_PAGES / lists) : Math.ceil((FIRST_PAGES * DEEPER ** (round - 1)) / lists));

const count = (n: number) => n.toLocaleString("en-US");
// Judged only once nothing more is coming: until then every number is low.
export function judge(every: Site[], records: Coverage["records"], addresses: number, city: string, done: boolean): Coverage {
  // A site this server is set not to ask (it refuses this host) has not failed: it is said once, and is no reason to call the answer partial.
  const sites = every.filter((s) => !s.closed_here), closed = every.filter((s) => s.closed_here).map((s) => s.name);
  const looks_wrong: string[] = [], read = sites.reduce((sum, s) => sum + s.read, 0);
  if (done) {
    for (const s of sites) if (s.why_not?.startsWith("every page") && s.reported! >= 10 && s.read < s.reported! / 2) looks_wrong.push(
      `${s.name} says ${count(s.reported!)} homes and every page was read, but only ${count(s.read)} were on them`);
    if (records?.complete && records.expected !== null && records.expected >= 200 && records.read < records.expected / 4) looks_wrong.push(
      `only ${count(records.read)} home records were found for about ${count(records.expected)} homes`);
    if (sites.length && sites.every((s) => s.whole_city && !s.unread) && addresses >= 20_000 && read < addresses / 10_000) looks_wrong.push(
      `only ${count(read)} listings were found in ${city}, which has about ${count(addresses)} homes`);
  }
  const short = sites.filter((s) => !s.complete);
  const say = (s: Site) => `${s.name} ${s.reported === null ? "did not say how many homes match" : `says ${count(s.reported)} homes ${s.kind === "rent"
    ? "to rent" : "for sale"} match`} and ${count(s.read)} ${s.read === 1 ? "was" : "were"} read (${s.why_not})`;
  const parts = [...short.map(say),
    ...(records && !records.complete ? [done ? "home records of some ZIP codes could not be read" : "home records are still loading"] : []),
    ...sites.filter((s) => s.leaves_out).map((s) => `${s.name} was not asked for ${s.leaves_out}`),
      ...looks_wrong.map((why) => `something looks wrong: ${why}`)];
  return {
    sites: sites.map(({ whole_city: _, closed_here: __, unread: ___, ...s }) => s), records, looks_wrong, partial: parts.length > 0,
    summary: [parts.length ? `${parts.join("; ")}.` : "Everything the sites list for this was read.", closed.length
      ? `${closed.join(" and ")} ${closed.length === 1 ? "is" : "are"} not read from this server.` : ""].filter(Boolean).join(" "),
  };
}

const RECORDS = "home records", OWN_PAGES = "the shown homes' own pages"; // the label of their tasks (detailTasks in fetch.ts)
export type Loading = { next_round: number | null; marker: number; still_loading: string[]; could_not_read: string[]; coverage: Coverage; done: boolean;
  first_round: boolean; lists_landing: boolean };
export type SearchResult = Omit<Loading, "done" | "first_round" | "lists_landing"> & {
  homes: Home[];
  total_matches: number;  // nothing known is against them
  known_matches: number;  // and every requirement is known to be met
  homes_in_area: number;
  if_you_drop: { ask: string; homes: number }[];
};
export type Update = Omit<Loading, "first_round" | "lists_landing"> & {
  homes: Home[];    // the ones that are new or changed
  order: string[];  // every home to show now, best first
  replaced: Record<string, string>; // home on screen to the better listing of the same place that takes its row
  total_matches: number;
  known_matches: number;
};
// Every home that fits and is not on the list, for its map (db/routes/on_map.sql). `narrower`: one more thing to ask for, and how many homes that leaves.
export type OnMap = { total: number; unplaced: number; spots: { latitude: number; longitude: number; homes: number; price: number | null; ids: string[] }[];
  narrower: { ask: string; homes: number; wants: Wants }[] };
// What a person most often adds when too much fits, in steps: of each kind the step that leaves nearest to a third is offered.
type Must = NonNullable<Wants["must_have"]>;
const PRICES = { buy: [150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000, 1250, 1500, 2000, 3000, 5000].map((k) => k * 1000),
  rent: [800, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000, 5000, 7000] };
function triesFor({ must_have: must = {} }: Wants, looking_to: LookingTo): Must[][] {
  const prices = looking_to === "buy" || looking_to === "rent" ? PRICES[looking_to]
    .filter((n) => n < (must.max_price_usd ?? Infinity) && n > (must.min_price_usd ?? 0)) : [];
  return [
    prices.map((max_price_usd) => ({ max_price_usd })),
    [2, 3, 4, 5].filter((n) => n > (must.min_bedrooms ?? 0) && n <= (must.max_bedrooms ?? Infinity)).map((min_bedrooms) => ({ min_bedrooms })),
    must.property_types?.length ? [] : (["single-family", "townhouse", "condo", "apartment"] as const).map((type) => ({ property_types: [type] })),
    [1000, 1500, 2000, 2500, 3000].filter((n) => n > (must.min_sqft ?? 0) && n < (must.max_sqft ?? Infinity)).map((min_sqft) => ({ min_sqft })),
  ];
}
const NARROWER = 3; // that many are offered

// A short stamp of what a home says, so that a list on screen is only sent what changed.
export const versionOf = (h: Home) => createHash("md5").update(JSON.stringify(h)).digest("base64url").slice(0, 8);

const areaRows = (areas: Pick<Area, "city" | "state" | "zip_code">[]) => areas.map((a) => ({ city: a.city, state: a.state, zip_code: a.zip_code ?? null }));
type AreaRows = ReturnType<typeof areaRows>;

// The merged homes kept in the memory of one Quack API process (Homes.merged). A process started again has none.
// `readers` counts who is reading a merge now: one that a newer has taken the place of goes with its last reader, at once. Kept a minute
// longer, as they were, the merges of one city's forty landings filled the memory, and the next searches were turned down.
type Merge = { areas: AreaRows; listed: boolean; whole: number; stamps: Map<string, string>; table: Promise<string>; readers: number; gone: boolean };
type Store = { kept: Map<string, Merge>; near: Map<string, { name: string; filled: Promise<unknown>; has: Set<string> }>; ranked: Map<string,
  Promise<Ranked>>; tables: number };
type Ranked = { homes_in_area: number; total_matches: number; known_matches: number; one_away: { criterion: number; homes: number }[]; found: Row[];
  replaced: { was: string; now: string }[] };
const STORES = new WeakMap<object, Store>();
const AGAIN = Symbol("again"); // more was asked for: look again before answering
// For the cheapest first: whether the cheap homes alone are being read (`on`), up to which price, the lists they are read from, and those
// of the lists that nothing else asked for (`fresh`). `step` counts what was decided.
type Cheap = { step: number; on: boolean; upto: number; readings: string[]; fresh: string[] };
// The round wanted, the last one asked for in full, the later pages asked for, and who asks for more just now. `part` counts the parts of the
// home records asked for, `parts` are those still to come: none for a search of what sites list.
type Reach = Plan & { round: number; reached: number; read: Set<string>; asking: Promise<unknown>; part: number; parts: Area[][]; cheap: Cheap };
const TOLD_MORE = 12; // of a list that is on screen, how many of the best have their own pages and home records read
const withMore = (loading: string[], begun: string[]) => [...loading, ...begun.filter((what) => !loading.some((text) => text.startsWith(what)))];
type Help = { areas: Area[]; more: (homes: Home[]) => Promise<{ asked: boolean; loading: string[] }>; deeper: () => Promise<boolean> };
const NO_SQUARES = "merged.no_squares";

export class Homes {
  // Without a runner, only the homes already in the file are searched.
  constructor(private readonly quack: Quack, private readonly runner?: Runner) {}

  // `path` is the database file. Live: also asks the listing sites.
  static async open(path: string, live = false): Promise<Homes> {
    const quack = new Quack("db/serve_homes.sql", { database: path });
    await quack.start();
    return new Homes(quack, live ? liveRunner(quack) : undefined);
  }
  close() { this.quack.close(); }

  // How many threads the homes are worked out on. Fails when the database does not answer.
  async threads(): Promise<number> { return (await this.quack.rows<{ threads: number }>("/homes/settings"))[0]!.threads; }

  private async store(): Promise<Store> {
    await this.quack.start();
    const process = this.quack.answering!;
    if (!STORES.has(process)) STORES.set(process, { kept: new Map(), near: new Map(), ranked: new Map(), tables: 0 });
    return STORES.get(process)!;
  }

  // The merged homes of some areas, kept as a table until anything they are made from changes. Merging a big city takes
  // seconds and gigabytes; everybody who looks at the same areas meanwhile shares one merge, and afterwards reads the table.
  private async merged<T>(areas: AreaRows, listed: boolean, read: (table: string) => Promise<T>): Promise<T> {
    const store = await this.store(), { kept } = store;
    // What the homes of each ZIP code are made from (merge_stamps): a landing elsewhere does not move it. All of it
    // is made again ten minutes after it last was, since a listing also grows too old to show.
    const stamps = new Map((await this.quack.rows<{ part: string; stamp: string }>("/homes/stamps", { areas })).map((zip) => [zip.part, zip.stamp]));
    const key = `${JSON.stringify(areas)}|${listed}`;
    const held = kept.get(key);
    const changed = held && Date.now() - held.whole < 600_000 ? [...new Set([...stamps.keys(), ...held.stamps.keys()])]
      .filter((zip) => stamps.get(zip) !== held.stamps.get(zip)) : null;
    if (held && changed?.length === 0) return this.reading(held, read);
    const name = `merged.homes_${++store.tables}`;
    // Only the ZIP codes that something landed in are merged again; the others are taken from the merge before, if there is one.
    const make = (was: string | null) => this.quack.rows("/homes/merge", { table: name, areas, listed, was, changed: was && changed }).then(() => name);
    const table = changed ? this.reading(held!, (was) => make(was), () => make(null)) : make(null);
    kept.delete(key); // so that the newest is last
    const mine: Merge = { areas, listed, whole: changed ? held!.whole : Date.now(), stamps, table, readers: 0, gone: false };
    kept.set(key, mine);
    table.catch(() => { if (kept.get(key)?.table === table) kept.delete(key); });
    // The table it replaces, and the oldest beyond a few areas, go once nobody is reading them.
    for (const old of [...(held ? [held] : []), ...[...kept.entries()].slice(0, -12).map(([k, v]) => (kept.delete(k), v))]) {
      old.gone = true; this.letGo(old); }
    return this.reading(mine, read);
  }

  // Counted from before the table is there until it has been read. `failed`: what to do when it was never made.
  private async reading<T>(merge: Merge, read: (table: string) => Promise<T>, failed?: () => Promise<T>): Promise<T> {
    merge.readers++;
    try {
      const table = await merge.table.catch((error: unknown) => { if (failed) return null; throw error; });
      return await (table === null ? failed!() : read(table));
    } finally { merge.readers--; this.letGo(merge); }
  }
  private letGo(merge: Merge) {
    if (merge.gone && !merge.readers) void merge.table.then((table) => this.quack.rows("/homes/drop", { table })).catch(() => undefined);
  }

  // The nearest places of a question nobody asks any more go once nobody can still be reading them.
  private drop(table: string) {
    setTimeout(() => void this.quack.rows("/homes/drop", { table }).catch(() => undefined), 60_000).unref();
  }

  // The nearest of each place asked for, by square of the map: a school does not move, so a square is worked out once for
  // everybody who asks the same, and a merge made again at a landing only adds the squares its new homes are in.
  private async withNearest(table: string, asks: ReturnType<typeof nearbyAsks>): Promise<string> {
    const store = await this.store(), key = JSON.stringify(asks);
    let held = store.near.get(key);
    if (!held) {
      const name = `merged.squares_${++store.tables}`;
      held = { name, has: new Set([table]), filled: this.quack.rows("/homes/nearest", { squares: name, table, asks, new: true }) };
      store.near.set(key, held);
      const made = held;
      made.filled.catch(() => { if (store.near.get(key) === made) store.near.delete(key); });
      for (const [old, was] of [...store.near.entries()].slice(0, -24)) { store.near.delete(old);
        void was.filled.then(() => this.drop(was.name), () => undefined); }
    } else if (!held.has.has(table)) {
      held.has.add(table);
      // one at a time, so that two merges that bring the same new square do not both add it
      const { name, filled } = held;
      held.filled = filled.then(() => this.quack.rows("/homes/nearest", { squares: name, table, asks, new: false }));
      held.filled.catch(() => { if (store.near.get(key) === held) store.near.delete(key); });
    }
    await held.filled;
    return held.name;
  }

  // Where homes named by id are read from. They nearly always come from a search somebody just made, whose merge has them all:
  // everybody opening that list shares it. Otherwise the areas they are in are merged.
  private async mergedWith<T>(ids: string[], read: (table: string) => Promise<T>): Promise<T | undefined> {
    for (const merge of [...(await this.store()).kept.values()].reverse()) {
      if (merge.gone) continue; // while another was looked at
      const [has] = await this.reading(merge, (table) => this.quack.rows<{ every: boolean }>("/homes/holding", { table, ids }), async () => []);
      if (has?.every) return this.merged(merge.areas, merge.listed, read);
    }
    const areas = await this.quack.rows<AreaRows[number]>("/homes/areas_of", { ids });
    return areas.length ? this.merged(areas, false, read) : undefined;
  }

  private toHome(row: Row, criteria: Criterion[]): Home {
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
  // A name it knows as none of them, spelled nearly as a city of the state is, is taken for a slip: { kind: "like" } names that city.
  async placeNamed(name: string, state: string): Promise<{ kind: "city" | "county" } | { kind: "neighborhood"; found: Neighborhood[] }
    | { kind: "like"; city: string } | undefined> {
    const [known] = await this.quack.rows<{ city: boolean; county: boolean; neighborhoods: Neighborhood[]; most_like: string | null }>(
      "/places/named", { name, state });
    if (known!.city) return { kind: "city" };
    if (known!.county) return { kind: "county" };
    if (known!.neighborhoods.length) return { kind: "neighborhood", found: known!.neighborhoods };
    return known!.most_like ? { kind: "like", city: known!.most_like } : undefined;
  }

  // The box around the middles of some ZIP codes, or of a city's, and how many homes the Census Bureau counts there.
  async extent(zip_codes: string[] | null, city = "", state = "") {
    return (await this.quack.rows<{ south: number | null; west: number | null; north: number | null; east: number | null; addresses: number }>("/places/extent",
      { zip_codes, city, state }))[0]!;
  }

  // What owning and renting typically cost in some ZIP codes, or in a city's (src/money.ts).
  async local(zip_codes: string[] | null, city = "", state = ""): Promise<Local> {
    return (await this.quack.rows<Local>("/places/money", { zip_codes, city, state }))[0]!; }

  // Where the place to be near is: an address is looked up once, at the Census Bureau, and kept while the server runs.
  private readonly spots = new Map<string, Promise<{ latitude: number; longitude: number }>>();
  async settle(asked: Wants): Promise<Wants> {
    const [near, also_near] =
      await Promise.all([asked.near && this.settled(asked.near), asked.also_near && Promise.all(asked.also_near.map((n) => this.settled(n)))]);
    if (near === asked.near && !also_near?.length) return asked;
    // the first place is the one that is searched around
    return near ? { ...asked, near, also_near } : { ...asked, near: also_near![0], also_near: also_near!.slice(1) };
  }
  private async settled(near: Near): Promise<Near> {
    if (near.latitude !== undefined && near.longitude !== undefined) return near;
    const address = near.address!.trim();
    let held = this.spots.get(address);
    if (!held) {
      held = this.quack.rows<{ latitude: number; longitude: number }>("/places/address", { address }).then(([found]) => {
        if (!found) throw new NoPlace(
          `The Census Bureau's map has no address "${address}". Check it, give the city and state with it, or pass the place's latitude and longitude.`);
        return found;
      });
      this.spots.set(address, held);
      held.catch(() => this.spots.delete(address));
      for (const old of [...this.spots.keys()].slice(0, -KEPT_ADDRESSES)) this.spots.delete(old);
    }
    return { ...near, ...await held };
  }

  // A search near a spot in a city also takes the ZIP codes around the spot, in whichever city: at most twelve, or none. Of several
  // spots, the ZIP codes around every one of them.
  async zipsNear(asked: Wants): Promise<string[]> {
    const near = spot(asked), spots = near ? [near, ...(asked.also_near ?? []).map(spotFrom)] : [];
    const [first = [], ...others] = await Promise.all(spots.map(async ({ latitude, longitude, max_miles: miles }) =>
      (await this.quack.rows<{ zip_code: string }>("/places/zips_around", { latitude, longitude, miles, most: spots.length > 1 ? 2000 : 13 }))
        .map((z) => z.zip_code)));
    const around = first.filter((zip) => others.every((zips) => zips.includes(zip)));
    return around.length > 12 ? [] : around;
  }

  // The areas a search names: the city, or one for each ZIP code, in the city and state the static layer says it is in. A
  // city the person named with their ZIP code stands.
  private async areas(where: Where, asked: Wants = {}): Promise<Area[]> {
    const { looking_to } = where, city = where.city ?? "";
    let zip_codes = where.zip_codes?.length ? where.zip_codes : where.zip_code && !city ? [where.zip_code] : [];
    if (!zip_codes.length && !city.trim()) throw new NoPlace(
      "Name a city or a ZIP code: a state alone is too wide to search for homes. find_areas narrows a state to ZIP codes.");
    if (!zip_codes.length && !where.zip_code) {
      // A county is not a city: no site has a page for it, and the map knows its ZIP codes.
      const place = await this.placeNamed(city, where.state);
      if (place?.kind === "county") throw new NoPlace(
        `${city} is a county, not a city. Call find_areas with state ${where.state} and county "${city.replace(
        /\s+county$/i, "")}" for its ZIP codes, then search_homes with those zip_codes.`, `${city} is a county. Name a city in it, or a ZIP code.`);
      // A misspelt city is answered at once, before any site is asked about a place that is not there.
      if (place?.kind === "like") throw new NoPlace(
        `The map has no place called "${city}" in ${where.state}. Did they mean ${place.city}? Search again with city ` +
        `"${place.city}", and say that you took it to be that.`, `The map has no ${city} in ${where.state}. Did you mean ${place.city}?`);
      // A neighborhood is searched by the ZIP codes it stands in; one name in several cities is a question for the person.
      if (place?.kind === "neighborhood") {
        if (place.found.length > 1) throw new NoPlace(
          `${city} is a neighborhood of several cities in ${where.state}: ${place.found.map((n) => n.city)
          .join(", ")}. Ask which one, then search with that city's name and the neighborhood's ZIP codes: ${place.found.map(
          (n) => `${n.city} ${n.zip_codes.join(" ")}`).join("; ")}.`,
          `${city} is in several cities: ${place.found.map((n) => n.city).join(", ")}. Name the city, or give a ZIP code.`);
        zip_codes = [...new Set([...await this.zipsNear(asked), ...place.found[0]!.zip_codes])].slice(0, 12); // near a spot, the ZIP codes around it too
      } else {
        // Near a spot: the city as it was named, and the ZIP codes around the spot, whose homes may give another city's name.
        const zips = await this.zipsNear(asked);
        const around = zips.length ? await this.quack.rows<{ zip_code: string; city: string; state: string }>("/places/zips", { zip_codes: zips }) : [];
        return [{ city, state: where.state, looking_to }, ...around.map((z) => ({ city: z.city, state: z.state, zip_code: z.zip_code, looking_to }))];
      }
    }
    if (!zip_codes.length) return [{ city, state: where.state, zip_code: where.zip_code, looking_to }];
    const known = new Map((await this.quack.rows<{ zip_code: string; city: string; state: string }>("/places/zips", { zip_codes }))
      .map((z) => [z.zip_code, z]));
    // A ZIP code nobody knows, with no city beside it, would be asked of the sites as a whole state.
    const unknown = zip_codes.filter((zip_code) => !known.has(zip_code) && !city.trim());
    if (unknown.length) throw new NoPlace(`No place is known for ZIP code ${unknown.join(", ")}. Check the number, or name the city.`);
    return [...new Set(zip_codes)]
      .map((zip_code) => ({ city: known.get(zip_code)?.city ?? city, state: known.get(zip_code)?.state ?? where.state, zip_code, looking_to }));
  }

  // The ZIP codes a search of what is on record looks through, in parts. A place the map has no ZIP codes for stays as it is.
  private async byParts(areas: Area[], asked: Wants): Promise<Area[][]> {
    const { city, state, looking_to } = areas[0]!, named = areas.flatMap((a) => a.zip_code ?? []), near = spot(asked);
    const zips = await this.quack.rows<{ zip_code: string; city: string; state: string; homes: number }>("/places/zips_of",
      { zip_codes: named.length ? named : null, city, state, latitude: near?.latitude ?? null, longitude: near?.longitude ?? null });
    // One the map does not have is asked for as the person named it.
    const parts: Area[][] = [areas.filter((a) => (!zips.length || a.zip_code) && !zips.some((z) => z.zip_code === a.zip_code))];
    let homes = 0;
    for (const zip of zips) {
      const part = parts.at(-1)!;
      if (part.length && (part.length >= PART_ZIPS || homes + zip.homes > PART_HOMES)) { parts.push([]); homes = 0; }
      homes += zip.homes;
      parts.at(-1)!.push({ city: zip.city, state: zip.state, zip_code: zip.zip_code, looking_to });
    }
    return parts;
  }

  // A kept table never changes and has a name of its own, so a question already answered from it has the same answer: a landing
  // that brought these areas nothing is told without working their list out again.
  private async ranked(question: { table: string; [asked: string]: unknown }): Promise<Ranked> {
    const { ranked } = await this.store(), key = JSON.stringify(question);
    const held = ranked.get(key);
    if (held) return held;
    const made = this.quack.rows<Ranked>("/homes/rank", question).then(([one]) => one!);
    ranked.set(key, made);
    made.catch(() => { if (ranked.get(key) === made) ranked.delete(key); });
    for (const old of [...ranked.keys()].slice(0, -24)) ranked.delete(old);
    return made;
  }

  // Every home in the areas, best first: the best `limit`, and any already on screen.
  private async rank(areas: Area[], asked: Wants, limit: number, shown: string[] = []) {
    const criteria = criteriaFor(asked), asks = nearbyAsks(asked);
    // All the areas in one question, and for renting or buying without the homes that are not on the market.
    const listed = !onRecord(areas[0]!.looking_to);
    const began = performance.now(), near = spot(asked);
    let made = began, merged = began;
    const ranked = await this.merged(areaRows(areas), listed, async (table) => {
      made = performance.now();
      const squares = asks.length ? await this.withNearest(table, asks) : NO_SQUARES;
      merged = performance.now();
      return this.ranked({
        table, squares, status: STATUS[areas[0]!.looking_to],
        near: near ? { latitude: near.latitude, longitude: near.longitude } : null, criteria: asRows(criteria), most: limit, shown, sort: asked.sort ?? null,
      });
    });
    const { homes_in_area, total_matches, known_matches, one_away, found, replaced } = ranked;
    // For whoever looks after the server: where a search's time went. Nothing in the search reads a clock to decide anything.
    log("search.rank", { areas: areas.length, merge_ms: Math.round(made - began), nearest_ms: Math.round(merged - made),
      rank_ms: Math.round(performance.now() - merged), homes: homes_in_area, matches: total_matches });
    return {
      homes: found.map((row) => this.toHome(row, criteria)),
      replaced: Object.fromEntries(replaced.map(({ was, now }) => [was, now])),
      total_matches, known_matches, homes_in_area,
      if_you_drop: total_matches > 0 ? [] : one_away.map(({ criterion, homes }) => ({ ask: criteria[criterion - 1]!.ask, homes })),
    };
  }

  // Every home that fits among what has been read, for the map of a list that shows only the best. Asks no site for anything.
  async onMap(where: Where, wants: Wants, shown: string[]): Promise<OnMap> {
    const asked = await this.settle(wants), near = spot(asked), asks = nearbyAsks(asked), groups = triesFor(asked, where.looking_to);
    const areas = this.runner ? (await this.planned(where, asked)).areas : await this.areas(where, asked), tries = groups.flat()
      .map((must) => ({ ...asked, must_have: { ...asked.must_have, ...must } }));
    const added = groups.flat()
      .map((must) => requirementCriteria(
      { ...(must.max_price_usd ? { min_bedrooms: asked.must_have?.min_bedrooms, max_bedrooms: asked.must_have?.max_bedrooms } : {}), ...must }, true)[0]!);
    const { left_by, ...found } = await this.merged(areaRows(areas), !onRecord(where.looking_to), async (table) =>
      (await this.quack.rows<Omit<OnMap, "narrower"> & { left_by: { criterion: number; homes: number }[] }>("/homes/on_map", {
      table, squares: asks.length ? await this.withNearest(table, asks) : NO_SQUARES, status: STATUS[where.looking_to], near: near
        ? { latitude: near.latitude, longitude: near.longitude } : null,
      criteria: asRows(criteriaFor(asked)), tries: asRows(added), shown,
    }))[0]!);
    const homes = new Map(left_by.map((l) => [l.criterion - 1, l.homes])), off = (i: number) => Math.abs(homes.get(i)! - found.total / 3);
    let from = 0;
    const narrower = groups.flatMap((group) => {
      const mine = group.map((_, i) => from + i).filter((i) => (homes.get(i) ?? 0) > 0 && homes.get(i)! <= found.total * 0.75)
        .toSorted((a, b) => off(a) - off(b));
      from += group.length;
      return mine.slice(0, 1).map((i) => ({ ask: added[i]!.ask, homes: homes.get(i)!, wants: tries[i]! }));
    });
    return { ...found, narrower: narrower.slice(0, NARROWER) };
  }

  // How the question's tasks stand, and how much of what there is they have brought.
  private async look(place: string, { readings, zips, named, round, part, parts, cheap }: Reach, addresses: number): Promise<Loading> {
    const mine = await this.quack.rows<{ label: string; source: string; state: string; n: number; landed: number | null; first_round: boolean }>(
      "/fetch/state", { readings, tasks: [...named] });
    const lists = readings.filter((reading) => !cheap.fresh.includes(reading)), [sites, [records]] = await Promise.all([
      this.quack.rows<Site>("/fetch/coverage", { readings: cheap.on ? cheap.readings : lists }),
      zips.length ? this.quack.rows<NonNullable<Coverage["records"]>>("/fetch/records_read", { zip_codes: zips }) : [],
    ]);
    const say = (state: string) => mine.filter((t) => t.state === state).map((t) =>
      t.source === "realestatedataset" ? `home records for ${t.n} ZIP code${t.n === 1 ? "" : "s"}` : t.source === "census" ? t.label
        : `${t.label} (${t.n} page${t.n === 1 ? "" : "s"})`);
    const loading = mine.filter((t) => t.state === "loading"), done = !loading.length;
    // The first round that reaches a page nobody has read: another question may have read these lists further than this one.
    let next_round = done && !parts.length && (cheap.on || sites.some((s) => s.unread)) ? round + 1 : null;
    while (next_round !== null && !(await this.quack.rows("/fetch/unread", { readings: lists, upto: upto(next_round, lists.length) })).length) next_round =
      next_round < LAST_ROUND ? next_round + 1 : null;
    const coverage = judge(sites, records ?? null, addresses, place, done);
    if (cheap.on) coverage.summary = `For the cheapest first, the sites were asked for homes up to ${money(cheap.upto)}. ${coverage.summary}`;
    // Which ZIP codes were looked through is said from the first answer on: more of them are read when asked, and past the last part they are to be named.
    if (parts.length) {
      if (done && part < MOST_PARTS) next_round = part + 1;
      const left = parts.reduce((n, areas) => n + areas.length, 0);
      Object.assign(coverage, {
        partial: true, summary: `Homes on record were looked through in ZIP code${zips.length === 1 ? ""
        : "s"} ${zips.join(", ")} only, and not in ${left} more ZIP code${left === 1 ? "" : "s"} of what was asked${part < MOST_PARTS ? ""
        : ": name a neighborhood or a ZIP code to look there"}. ${coverage.summary}` });
    }
    return {
      next_round, marker: Math.max(0, ...mine.map((t) => t.landed ?? 0)), still_loading: say("loading"), could_not_read: say("failed"), done,
      first_round: !loading.some((t) => t.first_round), lists_landing: loading.some((t) => t.label !== OWN_PAGES && t.source !== "census"
        && t.source !== "realestatedataset"), coverage,
    };
  }

  // What a question needs read, worked out once: a list on screen asks again at every landing, and so does everybody who
  // asks the same. Kept for ten minutes at most, as a merge is, since what is fresh enough not to be read again changes.
  private readonly plans = new Map<string, Promise<{ areas: Area[]; place: string; planned: Reach; addresses: number }>>();
  private planned(where: Where, asked: Wants) {
    const filters = filtersFor(where, asked), near = spot(asked);
    const key = JSON.stringify([where.city, where.state, where.zip_code, where.zip_codes, where.looking_to, filters, asked.sort === "lowest_price" && asked,
      near && [near.latitude, near.longitude, near.max_miles], (asked.also_near ?? []).map((n) => [n.latitude, n.longitude, spotFrom(n).max_miles]),
      Math.floor(Date.now() / 600_000)]);
    const held = this.plans.get(key);
    if (held) return held;
    const made = (async () => {
      const every = await this.areas(where, asked), place = where.zip_codes?.length ? `these ${every.length} ZIP codes` : every[0]!.city;
      const [areas = every, ...parts] = onRecord(where.looking_to) ? await this.byParts(every, asked) : [every];
      const planning = performance.now(), planned = { ...await planAll(this.quack, areas, filters), part: 1, parts, round: 1, reached: 0,
        read: new Set<string>(), asking: Promise.resolve(), cheap: { step: 0, on: false, upto: 0, readings: [], fresh: [] } };
      log("search.plan", { areas: areas.length, plan_ms: Math.round(performance.now() - planning), readings: planned.readings.length });
      const { addresses } = await this.extent(where.zip_codes?.length ? where.zip_codes : null, every[0]!.city, where.state);
      return { areas, place, planned, addresses };
    })();
    this.plans.set(key, made);
    made.catch(() => { if (this.plans.get(key) === made) this.plans.delete(key); });
    for (const old of [...this.plans.keys()].slice(0, -50)) this.plans.delete(old);
    return made;
  }

  private readonly cities = new Map<string, number>(); // when each was first asked for
  private admit(areas: Area[]) {
    const now = Date.now(), wanted = new Set(areas.map((a) => `${a.city}, ${a.state}`.toLowerCase()));
    for (const [city, at] of this.cities) if (now - at > 3_600_000) this.cities.delete(city);
    const fresh = [...wanted].filter((city) => !this.cities.has(city)), lately = [...this.cities.values()].filter((at) => now - at < 60_000).length;
    if (fresh.length && lately + fresh.length > NEW_CITIES) throw new NoPlace(
      "Many people are searching new cities right now, so this one was not read. Nothing is wrong with the search: make the same one again in a minute.",
      "Many people are searching new cities right now. Try this one again in a minute.");
    for (const city of fresh) this.cities.set(city, now);
  }

  // Asks for everything the question needs, then reads again each time some of it lands, until `enough` says so.
  // `more` asks for what else tells of some homes and is not read yet, their own pages and the home
  // records of their ZIP codes, and says whether it had to and what of it is on its way.
  // `deeper` asks for the next round of the sites' lists, and says whether there was anything left to ask for.
  private async follow<T>(where: Where, asked: Wants, enough: (loading: Loading, help: Help) => Promise<T | typeof AGAIN | undefined>,
    { signal, round = 1 }: { signal?: AbortSignal; round?: number } = {}): Promise<T> {
    if (!this.runner) {
      const areas = await this.areas(where, asked);
      this.admit(areas);
      const place = where.zip_codes?.length ? `these ${areas.length} ZIP codes` : areas[0]!.city;
      return (await enough({ next_round: null, marker: 0, still_loading: [], could_not_read: [], done: true, first_round: true, lists_landing: false,
        coverage: judge([], null, 0, place, true) }, { areas, more: async () => ({ asked: false, loading: [] }), deeper: async () => false })) as T;
    }
    const { ask } = this.runner, { areas, place, planned, addresses } = await this.planned(where, asked);
    this.admit(areas);
    // Home records say what a list may leave out. Every ZIP code where a home was found has its own read only when one of these was asked for,
    // since any home may then be the one that fits. Else the ones of the homes shown do: Austin has 44 ZIP codes, a list 12 homes.
    const everywhere = asked.sort === "newest_built" || criteriaFor(asked).some((c) => /bathrooms|sqft|year_built|property_type|any_feature/.test(c.what));
    // Who follows the same question asks one after another, and looks only when what another asked for is in the control table.
    const inTurn = <A>(what: () => Promise<A>): Promise<A> => {
      const mine = planned.asking.then(what);
      planned.asking = mine.catch(() => undefined);
      return mine;
    };
    const more = (homes: Home[]) => inTurn(async () => {
      const zips = onRecord(where.looking_to) || everywhere ? [] : [...new Set(homes.flatMap((h) => h.zip_code ?? []))].filter((zip) => /^\d{5}$/.test(zip));
      const fresh = zips.filter((zip) => !planned.zips.includes(zip));
      await this.records(fresh, planned);
      const all = await detailTasks(this.quack, [...new Set(homes.flatMap((h) => h.listed_on.map((l) => l.url)))]),
        tasks = all.filter(({ task }) => !planned.named.has(task));
      for (const { task } of tasks) planned.named.add(task);
      await ask(tasks);
      if (!all.length && !zips.length) return { asked: false, loading: [] };
      // What was read before, or a site that is closed to us, has ended already and nothing will land: only what is now under way is worth waiting for.
      const state = await this.quack.rows<{ state: string; source: string }>(
        "/fetch/state", { readings: [], tasks: [...all, ...zipTasks(zips)].map(({ task }) => task) });
      return { asked: tasks.length > 0,
        loading: [...new Set(state.filter((t) => t.state === "loading").map((t) => (t.source === "realestatedataset" ? RECORDS : OWN_PAGES)))] };
    });
    // The later pages of the lists whose first page is in, as far as this round goes. Whoever follows the same question asks for the same ones.
    const reach = () => inTurn(async () => {
      const { readings, round, cheap } = planned;
      const tasks = [...await unread(this.quack, readings, upto(round, readings.length)),
        ...(cheap.on ? await unread(this.quack, cheap.readings, upto(LAST_ROUND, 1)) : [])].filter(({ task }) => !planned.read.has(task));
      for (const { task } of tasks) planned.read.add(task);
      await ask(tasks);
      return tasks.length > 0;
    });
    // The next part of the home records, and all that the sites list there.
    const widen = (from: number) => inTurn(async () => {
      if (planned.part > from) return true; // as below
      const next = planned.part < MOST_PARTS ? planned.parts[0] : undefined;
      if (!next) return false;
      const { tasks, readings, zips, named } = await planAll(this.quack, next, filtersFor(where, asked)),
        fresh = readings.filter((reading) => !planned.readings.includes(reading));
      planned.parts.shift(); areas.push(...next); planned.tasks.push(...tasks); planned.readings.push(...fresh); planned.zips.push(...zips);
      for (const task of named) planned.named.add(task);
      planned.part++; planned.reached = 0; // the later pages of the new lists are still to be asked for
      await ask(tasks);
      return true;
    });
    const deeper = async (from: number, part: number) => {
      if (planned.cheap.on) return false; // the cheapest are all here
      if (onRecord(where.looking_to)) return widen(part);
      if (planned.round > from) { await planned.asking; return true; } // somebody else who follows this has just gone deeper
      while (planned.round < LAST_ROUND) { planned.reached = ++planned.round; if (await reach()) return true; }
      return false;
    };
    // Once the sample is in: asks for the cheap homes alone, or for every page when the sample does not say what cheap is there or the
    // list would show dearer ones too. Says whether anything was asked for.
    const cheapest = (step: number) => inTurn(async () => {
      const { cheap } = planned, all = () => { cheap.on = false; planned.round = LAST_ROUND; planned.reached = 0; return true; };
      if (cheap.step > step) return true;
      if (cheap.step > 1 || planned.round === LAST_ROUND) return false;
      cheap.step++;
      if (step === 1) {
        const { homes } = await this.rank(areas, asked, MOST_SHOWN);
        return homes.length === MOST_SHOWN && homes.every((h) => h.price_usd !== null && h.price_usd <= cheap.upto) ? false : all();
      }
      // the sample is all there is
      if (!(await this.quack.rows("/fetch/unread", { readings: planned.readings, upto: upto(LAST_ROUND, 1) })).length) { cheap.step = 2; return false; }
      const prices = (await this.rank(areas, asked, MOST_SHOWN)).homes.flatMap((h) => h.price_usd ?? []);
      if (prices.length < MOST_SHOWN) return all();
      cheap.upto = Math.ceil(Math.max(...prices));
      const { tasks, readings, named } = await planAll(this.quack, areas, { ...filtersFor(where, asked), max_price: cheap.upto });
      Object.assign(cheap, { on: true, readings, fresh: readings.filter((reading) => !planned.readings.includes(reading)) });
      planned.tasks.push(...tasks); planned.readings.push(...cheap.fresh);
      for (const task of named) planned.named.add(task);
      planned.reached = 0;
      await ask(tasks);
      return true;
    });
    const byPrice = asked.sort === "lowest_price" && !onRecord(where.looking_to) && round === 1;
    if (planned.cheap.on && !byPrice) { Object.assign(planned.cheap, { on: false, step: 2 }); planned.reached = 0; } // more was asked for
    // An order by age or yield, and saying of a home on record that no site lists it, need every page there is.
    planned.round = Math.max(planned.round, byPrice ? 1 : (asked.sort ?? "best") === "best" && !onRecord(where.looking_to)
      ? Math.min(round, LAST_ROUND) : LAST_ROUND);
    await ask(planned.tasks);
    if (onRecord(where.looking_to)) while (planned.part < round && await widen(planned.part));
    for (;;) {
      const landing = this.runner.next(planned.mine, signal); // listens before looking, so nothing lands unheard in between
      try {
        const records = async () => (!onRecord(where.looking_to) && everywhere ? inTurn(() => this.askRecords(areas, planned)) : 0);
        await records();
        const { round, part } = planned, { step } = planned.cheap;
        if (planned.reached < round) await reach(); else await planned.asking;
        const loading = await this.look(place, planned, addresses);
        // The last first page may have landed since: its list's later pages are asked for before anything is said to be done.
        if (planned.reached < round && loading.first_round) { await reach(); if (planned.part === part && planned.cheap.step === step) planned.reached =
          Math.max(planned.reached, round); continue; }
        if (byPrice && loading.done && await cheapest(step)) continue;
        const answer = await enough(loading, { areas, more, deeper: () => deeper(round, part) });
        if (answer === AGAIN) continue;
        // A listing that landed since the records were asked for is in the answer: its ZIP code's records are asked for before
        // it leaves. An answer that says something is loading leaves as it is: made again each time, it would wait until a whole
        // city had landed. Only one that says all is here is made again, to say that records are loading.
        if (answer !== undefined) { if (await records() && loading.done) continue; return answer; }
        await landing.heard;
      } finally { landing.stop(); }
    }
  }

  // The home records of each ZIP code where a listing has landed since last time.
  private async askRecords(areas: Area[], planned: Plan) {
    const found = await this.quack.rows<{ zip_code: string }>("/homes/landed_zips",
      { areas: areaRows(areas), status: STATUS[areas[0]!.looking_to], known: planned.zips });
    await this.records(found.map((row) => row.zip_code), planned);
    return found.length;
  }
  private async records(zip_codes: string[], { zips, named }: Plan) {
    const tasks = zipTasks(zip_codes);
    zips.push(...zip_codes);
    for (const { task } of tasks) named.add(task);
    await this.runner!.ask(tasks);
  }

  // Answers as soon as there is a home that fits, and one we can place if they asked what is near it; or when every site
  // has answered once and none has one; or when nothing more is coming.
  async search(where: Where, wants: Wants, limit: number, { signal, heard, round }: { signal?: AbortSignal; heard?: (loading: Loading) => void;
    round?: number } = {}): Promise<SearchResult> {
    const asked = await this.settle(wants);
    const placed = asked.near !== undefined || (asked.also_near ?? []).length > 0 || (asked.nearby ?? []).length > 0, h0 = criteriaFor(asked);
    // What a home's own page tells and its list may not: asked for of the homes about to be shown. Waited for only by a search to rent
    // that requires bathrooms or a size, which rental lists leave out, while hardly a home is known
    // to have it, and then for the pages of at most three lists. A search to buy
    // never waits: its lists give those, and waiting for HOA dues or a yard made first answers three to ten times slower on the live
    // server (Columbus 51 s, 2026-12-23). Such a wish is "not known" in the first answer and filled in as the pages land.
    const fromPage = where.looking_to === "rent" && h0.some((c) => c.must_have && /bathrooms|sqft/.test(c.what));
    let lists = 0;
    return this.follow(where, asked, async (loading, { areas, more, deeper }) => {
      heard?.(loading);
      const { done, first_round, lists_landing, ...rest } = loading, { replaced: _, ...found } = await this.rank(areas, asked, limit);
      if (done && found.total_matches < PLENTY && await deeper()) return AGAIN;
      // As in updates: while the sites' lists are landing nothing is asked for that they would have to share the processor with.
      const begun = fromPage || !lists_landing ? await more(found.homes) : { asked: false, loading: [] }, reading = [...begun.loading, ...rest.still_loading]
        .some((what) => what.startsWith(OWN_PAGES));
      if (begun.asked && begun.loading.includes(OWN_PAGES)) lists++;
      if (fromPage && reading && lists <= 3 && found.known_matches < Math.min(limit, 3)) return undefined;
      rest.still_loading = withMore(rest.still_loading, begun.loading);
      // While home records are still coming, a home of which no requirement is known yet says nothing, if one of them is a thing
      // records give (size, year built, type): the records are what will tell.
      const waiting = rest.still_loading.some((what) => what.startsWith("home records"));
      const musts = h0.map((c, i) => (c.must_have ? i : -1)).filter((i) => i >= 0),
        given = musts.some((i) => /bedrooms|bathrooms|sqft|year_built|property_type/.test(h0[i]!.what));
      const told = (h: Home) => !waiting || !given || musts.some((i) => h.criteria[i]!.result !== "not_known");
      const enough = found.homes.some((h) => (!placed || h.latitude !== null) && told(h))
        || (first_round && found.homes_in_area > 0 && (found.homes.length === 0 || found.homes.some(told))) || done;
      // That no site lists a home can only be said once each has answered.
      if (!enough || (where.looking_to === "off_market" && !first_round && !done)) return undefined;
      // Answered at the first homes, whoever asked may never ask again: the lists that have yet to land are followed as far as the round goes all the same.
      if (!first_round) void this.follow(where, asked, async (later) => later.first_round || undefined, { round })
        .catch((error: unknown) => log("search.follow", { outcome: "error", "error.type": reason(error) }, "WARN"));
      return { ...found, ...rest };
    }, { signal, round });
  }

  // What a list on screen is missing: answers at the next landing after `marker`. `shown` maps each home on screen to its version.
  async updates(where: Where, wants: Wants, limit: number, marker: number, shown: Record<string, string>,
    { signal, round }: { signal?: AbortSignal; round?: number } = {}): Promise<Update> {
    const asked = await this.settle(wants);
    return this.follow(where, asked, async ({ first_round: _, lists_landing, ...loading }, { areas, more, deeper }) => {
      if (loading.marker <= marker && !loading.done) return undefined;
      const { homes, total_matches, known_matches, replaced } = await this.rank(areas, asked, limit, Object.keys(shown));
      // ZIP codes the person named are all looked through, part after part, as far as that goes; of a city only until enough homes fit.
      if (loading.done && (total_matches < PLENTY || (onRecord(where.looking_to) && where.zip_codes?.length)) && await deeper()) return AGAIN;
      // The best homes have their own pages read too, once the sites' lists are in: until then they would hold up the lists, and each that
      // lands has the whole list made again. Not every home on screen: one that better homes have overtaken stays there. The list hears of each.
      const begun = lists_landing ? [] : (await more(homes.slice(0, Math.min(limit, TOLD_MORE)))).loading;
      if (begun.length) Object.assign(loading, { done: false, still_loading: withMore(loading.still_loading, begun) });
      return { ...loading, total_matches, known_matches, replaced, order: homes.map((h) => h.home_id),
        homes: homes.filter((h) => shown[h.home_id] !== versionOf(h)) };
    }, { signal, round });
  }

  // Homes a chat still names, as byIds. The server forgets what it read when it sleeps, so if fewer than `least` are on file the
  // search they came from is made again, and answered once all of them have landed or nothing more is coming.
  async recall(ids: string[], wants: Wants, where?: Where, signal?: AbortSignal, least = 1): Promise<Home[]> {
    // in whichever order, until they are found
    const asked = await this.settle(wants), held = await this.byIds(ids, asked), any = { ...asked, sort: undefined };
    if (!where || held.length >= least) return held;
    await this.search(where, any, 1, { signal });
    return this.follow(where, any, async ({ done }, { deeper }) => {
      const found = await this.byIds(ids, asked);
      if (found.length === ids.length) return found;
      return done ? (await deeper() ? AGAIN : found) : undefined;
    }, { signal });
  }

  // Which ZIP codes answer a question about places, from the static layer alone: no home is fetched for it.
  async findAreas(scope: { state?: string; city?: string; county?: string; around?: { latitude: number; longitude: number; within_miles: number } },
    places: PlaceAsk[], limit: number, facts: FactAsk[] = [], school_district?: string): Promise<AreasFound> {
    const asks = places.map((p) =>
      ({ kind: p.kind, detail: p.detail ?? null, name: p.name ?? null, max_miles: p.max_miles ?? 1, min_count: p.min_count ?? 1, min_students: p.min_students
      ?? null, max_students: p.max_students ?? null }));
    const ask = (asks: unknown[], facts: unknown[], district: string | null, most: number) => this.quack.rows<Omit<z.infer<typeof area_>,
      "why"> & { fitting: number; looked_at: number; why: { ask: number }[] }>("/places/areas", {
      state: scope.state ?? null, city: scope.city ?? null, county: scope.county ?? null, latitude: scope.around?.latitude ?? null,
        longitude: scope.around?.longitude ?? null, within_miles: scope.around?.within_miles ?? null,
      asks, facts, district, most,
    });
    // The Census Bureau records nothing above these: asked for more, the places at the top are the answer, not none.
    const atMost = (f: FactAsk) => (f.min !== undefined && TOP[f.fact] !== undefined ? Math.min(f.min, TOP[f.fact]!) : f.min ?? null);
    const found = await ask(asks, facts.map((f) => ({ fact: f.fact, min: atMost(f), max: f.max ?? null })), school_district ?? null, limit);
    // None fits: how many were looked at, so that "none of these" is told apart from "no such place".
    const looked_at = found.length ? found[0]!.looked_at : (await ask([], [], null, 1))[0]?.looked_at ?? 0;
    const said = (p: PlaceAsk) => `${p.min_count && p.min_count > 1 ? `${p.min_count}+ ` : ""}${called(p)} in it or within ${p.max_miles ?? 1} mi of it`;
    return {
      zip_codes_fitting: found[0]?.fitting ?? 0, zip_codes_looked_at: looked_at,
      areas: found.map(({ fitting: _, looked_at: __, why, ...area }) =>
        area_.parse({ ...area, why: why.map(({ ask, ...w }) => ({ ...w, ask: said(places[ask - 1]!) })) })),
    };
  }

  // What the listings of some homes say beyond the rest, by the listing's address. An extra: without it the home still opens.
  async told(homes: Home[]): Promise<Record<string, Told>> {
    try {
      const rows = await this.quack.rows<Told & { url: string }>("/homes/told", { urls: homes.flatMap((h) => h.listed_on.map((l) => l.url)) });
      return Object.fromEntries(rows.map(({ url, ...told }) => [url, told]));
    } catch (error) { log("homes.told", { outcome: "error", "error.type": reason(error) }, "WARN"); return {}; }
  }

  // The homes asked for, in the order asked. An id we do not hold is simply absent.
  async byIds(ids: string[], wants: Wants = {}): Promise<Home[]> {
    const asked = await this.settle(wants);
    const criteria = criteriaFor(asked), near = spot(asked), wanted = [...new Set(ids)], mine = nearbyAsks(asked);
    const asks = [...mine, ...HOME_KINDS.filter((kind) => !mine.some((a) => a.kind === kind && !a.detail && !a.name && !a.min_students && !a.max_students))
      .map((kind) => ({ kind, detail: null, name: null, min_students: null, max_students: null }))];
    const rows = await this.mergedWith(wanted, (table) =>
      this.quack.rows<Row>("/homes/by_id", { table, ids: wanted, asks, near: near ? { latitude: near.latitude, longitude: near.longitude } : null,
        criteria: asRows(criteria) })) ?? [];
    const found = new Map(rows.map((row) => [row.home_id, this.toHome(row, criteria)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
}
