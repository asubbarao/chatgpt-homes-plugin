// What the tools take and give, as ChatGPT reads it: the wishes of a search, a home, an area, and how much was read. src/homes.ts does the asking.
import { z } from "zod";
import { LOOKING_TO } from "./plan.js";

// What people ask for by name. How listing sites word each is in db/7_criteria.sql (features_named).
export const FEATURES = ["pets_allowed", "in_unit_laundry", "laundry_in_building", "short_lease", "garage", "parking", "pool", "gym",
  "air_conditioning", "dishwasher",
  "balcony_or_patio", "hardwood_floors",
  "walk_in_closet", "fireplace", "elevator", "furnished", "ev_charging", "yard", "basement", "waterfront", "dogs_allowed", "cats_allowed", "fenced_yard",
    "price_reduced", "new_construction", "distressed_sale", "new_this_week", "in_law_suite", "primary_on_main_floor", "fixer_upper"] as const;

// The kinds of place in the static layer (db/static) a home can be asked to be near.
export const HOME_KINDS = ["school", "college", "grocery", "small_grocery", "pharmacy", "hospital", "library", "park", "nature_reserve",
  "playground", "dog_park",
  "train_station", "bus_stop", "ferry_terminal", "airport"] as const;
// More that a search can ask for by name. They are not looked up for every home that is opened, as the ones above are.
export const KINDS = [...HOME_KINDS, "coffee_shop", "restaurant", "bar", "gym", "beach", "lake", "daycare", "urgent_care", "emergency_room", "veterinarian",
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
    .describe("Every one of these. Put anything not in this list in other_wishes. A dog or a cat is pets_allowed here, and dogs_allowed or " +
    "cats_allowed in nice_to_have: many listings say only that pets are welcome. For sale: new_this_week is 'just listed', primary_on_main_floor 'main " +
      "bedroom " +
      "downstairs', " +
    "fixer_upper a home its seller says needs work."),
  any_features: z.array(z.enum(FEATURES)).min(2).optional().describe("At least one of these: 'a pool or a gym, either one'."),
  min_lot_sqft: z.number().positive().max(1e9).optional().describe("The land the home stands on. An acre is 43,560 sq ft."),
  max_lot_sqft: z.number().positive().max(1e9).optional(),
  max_hoa_usd_month: z.number().optional().describe("For sale: most the HOA may charge a month. A home whose page names no fee is not_known, never 'no HOA'."),
  min_garage_spaces: z.number().optional().describe("'Two-car garage' is 2."),
  max_stories: z.number().optional().describe("'Single story' is 1."),
};
export const requirements = z.object(criteriaShape);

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
  detail: z.string().optional().describe("As in find_areas: a word of its description, e.g. 'high' or 'public'."),
  name: z.string().optional().describe("Words its name must contain, e.g. 'whole foods'."),
  min_students: z.number().int().min(1).max(100_000).optional()
    .describe("Schools only: the same numbers as in find_areas."),
  max_students: z.number().int().min(1).max(100_000).optional(),
  max_miles: z.number().positive().max(5).default(1),
  nice_to_have: z.boolean().optional()
    .describe("true for a wish: homes without it stay, further down."),
};
export type Near = z.infer<z.ZodObject<typeof nearShape>>;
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
    .describe("Kinds of place the home must have close by, whether or not its listing says so. Straight-line distance. " +
    "school is where a school is, not which one a home is assigned to; having no bus_stop on file is weaker evidence than having one."),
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
    .describe("This and the fields down to other_wishes: the same as in search_homes."),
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
