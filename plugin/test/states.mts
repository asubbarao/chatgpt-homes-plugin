// One search in every state and DC: big cities and small towns, whole cities and single ZIP codes, every kind of
// criterion. Goes online, so it is not part of npm test. Start the server first (npm start), then:
//   npx tsx test/states.mts [state codes]
import { connect, follow } from "./follow.mjs";

type Search = [state: string, city: string, words: string, args: Record<string, unknown>];
const near = (label: string, latitude: number, longitude: number, max_miles: number) => ({ near: { label, latitude, longitude, max_miles } });
const by = (kind: string, max_miles: number) => ({ nearby: [{ kind, max_miles }] });
const SEARCHES: Search[] = [
  ["AL", "Birmingham", "rent, 2+ bd, up to $1,500", { looking_to: "rent", must_have: { min_bedrooms: 2, max_price_usd: 1500 } }],
  ["AK", "Fairbanks", "any, 3+ bd, garage", { looking_to: "any", must_have: { min_bedrooms: 3, features: ["garage"] } }],
  ["AZ", "Phoenix", "rent, pool", { looking_to: "rent", must_have: { features: ["pool"] } }],
  ["AR", "Eureka Springs", "any, built 1990+", { looking_to: "any", must_have: { min_year_built: 1990 } }],
  ["CA", "Los Angeles", "rent, station within 1 mi, up to $3,000", { looking_to: "rent", must_have: { max_price_usd: 3000 }, ...by("train_station", 1) }],
  ["CO", "Denver", "any, ZIP 80205, townhouse", { zip_code: "80205", looking_to: "any", must_have: { property_types: ["townhouse"] } }],
  ["CT", "New Haven", "rent, 2 mi of Yale", { looking_to: "rent", ...near("Yale University", 41.3163, -72.9223, 2) }],
  ["DE", "Lewes", "any, single-family, 3+ bd", { looking_to: "any", must_have: { property_types: ["single-family"], min_bedrooms: 3 } }],
  ["DC", "Washington", "rent, station within 0.5 mi", { looking_to: "rent", ...by("train_station", 0.5) }],
  ["FL", "Key West", "any, 2+ ba", { looking_to: "any", must_have: { min_bathrooms: 2 } }],
  ["GA", "Atlanta", "rent, pets, gym", { looking_to: "rent", must_have: { features: ["pets_allowed", "gym"] } }],
  ["HI", "Honolulu", "any, condo, 2+ bd", { looking_to: "any", must_have: { property_types: ["condo"], min_bedrooms: 2 } }],
  ["ID", "Sandpoint", "any, 1,800+ sq ft", { looking_to: "any", must_have: { min_sqft: 1800 } }],
  ["IL", "Galena", "any, built 1990+", { looking_to: "any", must_have: { min_year_built: 1990 } }],
  ["IN", "Indianapolis", "rent, 3+ bd, up to $2,000", { looking_to: "rent", must_have: { min_bedrooms: 3, max_price_usd: 2000 } }],
  ["IA", "Decorah", "any, school within 1 mi", { looking_to: "any", ...by("school", 1) }],
  ["KS", "Wichita", "rent, 2+ ba", { looking_to: "rent", must_have: { min_bathrooms: 2 } }],
  ["KY", "Louisville", "rent, park within 0.5 mi", { looking_to: "rent", ...by("park", 0.5) }],
  ["LA", "New Orleans", "any, multi-family", { looking_to: "any", must_have: { property_types: ["multi-family"] } }],
  ["ME", "Bar Harbor", "any, 3+ bd", { looking_to: "any", must_have: { min_bedrooms: 3 } }],
  ["MD", "Baltimore", "rent, ZIP 21201", { zip_code: "21201", looking_to: "rent" }],
  ["MA", "Boston", "rent, 1.5 mi of South Station, up to $4,000", { looking_to: "rent", must_have: { max_price_usd: 4000 }, ...near("South Station", 42.3519, -71.0552, 1.5) }],
  ["MI", "Detroit", "buy, up to $200,000", { looking_to: "buy", must_have: { max_price_usd: 200000 } }],
  ["MN", "Minneapolis", "rent, grocery within 0.5 mi", { looking_to: "rent", ...by("grocery", 0.5) }],
  ["MS", "Oxford", "any, 4+ bd, 3+ ba", { looking_to: "any", must_have: { min_bedrooms: 4, min_bathrooms: 3 } }],
  ["MO", "Saint Louis", "rent, up to $1,200", { looking_to: "rent", must_have: { max_price_usd: 1200 } }],
  ["MN", "Saint Paul", "rent, 1+ bd", { looking_to: "rent", must_have: { min_bedrooms: 1 } }],
  ["MT", "Bozeman", "rent, 2+ bd", { looking_to: "rent", must_have: { min_bedrooms: 2 } }],
  ["NE", "Omaha", "any, ZIP 68104, 3+ bd", { zip_code: "68104", looking_to: "any", must_have: { min_bedrooms: 3 } }],
  ["NV", "Las Vegas", "rent, pool, 2+ bd", { looking_to: "rent", must_have: { features: ["pool"], min_bedrooms: 2 } }],
  ["NH", "Hanover", "any, 3 mi of Dartmouth", { looking_to: "any", ...near("Dartmouth College", 43.7044, -72.2887, 3) }],
  ["NJ", "Montclair", "any, station within 1 mi, 3+ bd", { looking_to: "any", must_have: { min_bedrooms: 3 }, ...by("train_station", 1) }],
  ["NM", "Santa Fe", "any, built 2000+", { looking_to: "any", must_have: { min_year_built: 2000 } }],
  ["NY", "Brooklyn", "rent, up to $3,500", { looking_to: "rent", must_have: { max_price_usd: 3500 } }],
  ["NC", "Charlotte", "rent, in-unit laundry", { looking_to: "rent", must_have: { features: ["in_unit_laundry"] } }],
  ["ND", "Medora", "any", { looking_to: "any" }],
  ["OH", "Columbus", "rent, 1+ bd, up to $1,300", { looking_to: "rent", must_have: { min_bedrooms: 1, max_price_usd: 1300 } }],
  ["OK", "Tulsa", "any, 2,500+ sq ft, fireplace", { looking_to: "any", must_have: { min_sqft: 2500, features: ["fireplace"] } }],
  ["OR", "Portland", "rent, 2 mi of Powell's Books", { looking_to: "rent", ...near("Powell's Books", 45.5231, -122.6812, 2) }],
  ["PA", "Philadelphia", "any, ZIP 19125, townhouse", { zip_code: "19125", looking_to: "any", must_have: { property_types: ["townhouse"] } }],
  ["RI", "Newport", "any, 4+ bd", { looking_to: "any", must_have: { min_bedrooms: 4 } }],
  ["SC", "Charleston", "buy, 3+ bd", { looking_to: "buy", must_have: { min_bedrooms: 3 } }],
  ["SD", "Deadwood", "any, single-family", { looking_to: "any", must_have: { property_types: ["single-family"] } }],
  ["TN", "Nashville", "rent, parking, up to $2,200", { looking_to: "rent", must_have: { features: ["parking"], max_price_usd: 2200 } }],
  ["TX", "Terlingua", "any", { looking_to: "any" }],
  ["UT", "Moab", "any, 3+ bd, 2+ ba", { looking_to: "any", must_have: { min_bedrooms: 3, min_bathrooms: 2 } }],
  ["VT", "Stowe", "any, 3+ bd", { looking_to: "any", must_have: { min_bedrooms: 3 } }],
  ["VA", "Richmond", "rent, hospital within 2 mi", { looking_to: "rent", ...by("hospital", 2) }],
  ["WA", "Seattle", "rent, station within 1 mi, pets", { looking_to: "rent", must_have: { features: ["pets_allowed"] }, ...by("train_station", 1) }],
  ["WV", "Harpers Ferry", "any, built 1980+", { looking_to: "any", must_have: { min_year_built: 1980 } }],
  ["WI", "Madison", "rent, 2+ bd", { looking_to: "rent", must_have: { min_bedrooms: 2 } }],
  ["WY", "Jackson", "any, 2+ bd", { looking_to: "any", must_have: { min_bedrooms: 2 } }],
];

const client = await connect();
const picked = process.argv.slice(2).map((code) => code.toUpperCase());
for (const [state, city, words, more] of SEARCHES) {
  if (picked.length && !picked.includes(state)) continue;
  try {
    const { last } = await follow(client, { city, state, ...more });
    const best = last.homes[0];
    console.log(`${last.total_matches ? "ok  " : "NONE"} ${state} ${city} | ${words} | in area ${last.homes_in_area}, match ${last.total_matches} | ${best ? `${best.address ?? "?"}, ${best.status}, ${best.price_usd ?? "-"}` : last.if_you_drop.map((d) => `without ${d.ask}: ${d.homes}`).join(", ")}${last.could_not_read.length ? ` | failed: ${last.could_not_read.join("; ")}` : ""}`);
  } catch (error) { console.log(`FAIL ${state} ${city} | ${words} | ${error}`); }
}
await client.close();
