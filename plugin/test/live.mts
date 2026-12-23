// Asks the running server real questions, follows each one the way the list in the chat does, and prints what came back.
// Goes online, so it is not part of npm test. Start the server first (npm start), then: npx tsx test/live.mts [words to pick searches by]
import { connect, follow } from "./follow.mjs";

const SEARCHES: Record<string, Record<string, unknown>> = {
  "Austin rent": { city: "Austin", state: "TX", looking_to: "rent", must_have: { min_bedrooms: 2, max_price_usd: 2500, features: ["pets_allowed"] } },
  "San Jose any": { city: "San Jose", state: "CA", looking_to: "any", must_have: { min_bedrooms: 3, min_bathrooms: 2, min_year_built: 2000 } },
  "Chicago rent": { city: "Chicago", state: "IL", looking_to: "rent", nearby: [{ kind: "train_station", max_miles: 1 }] },
  "Boise any": { city: "Boise", state: "ID", looking_to: "any", must_have: { property_types: ["single-family"], features: ["garage"], min_sqft: 1500 } },
  "Tucson buy": { city: "Tucson", state: "AZ", looking_to: "buy", must_have: { max_price_usd: 400000 } },
  "Miami rent": { city: "Miami", state: "FL", looking_to: "rent", must_have: { features: ["pool"] } },
  "10025 any": { city: "New York", state: "NY", zip_code: "10025", looking_to: "any", must_have: { property_types: ["condo"] } },
  "Marfa any": { city: "Marfa", state: "TX", looking_to: "any" },
  "Fargo rent": { city: "Fargo", state: "ND", looking_to: "rent" },
  "Anchorage any": { city: "Anchorage", state: "AK", looking_to: "any", must_have: { min_bedrooms: 4 } },
};
const range = (low: number | null, high: number | null) => (low === null ? "?" : high !== null && high !== low ? `${low}-${high}` : `${low}`);

const client = await connect();
const picked = process.argv.slice(2).map((word) => word.toLowerCase());
for (const [name, args] of Object.entries(SEARCHES)) {
  if (picked.length && !picked.some((word) => name.toLowerCase().includes(word))) continue;
  const { first, updates, last } = await follow(client, args);
  console.log(`${name} | first answer: in area ${first.homes_in_area}, match ${first.total_matches} | loading: ${first.still_loading.join("; ") || "-"}`);
  console.log(`    after ${updates} updates: in area ${last.homes_in_area}, match ${last.total_matches} | loading: ${last.still_loading.join("; ") || "-"} | failed: ${last.could_not_read.join("; ") || "-"}`);
  for (const h of last.homes.slice(0, 3)) {
    const near = h.criteria.map((c) => c.detail).filter(Boolean).join(", ");
    console.log(`    ${h.address ?? "?"}, ${h.zip_code ?? "?"} | ${h.status} | ${h.price_usd ?? "-"}${h.price_max_usd && h.price_max_usd !== h.price_usd ? `-${h.price_max_usd}` : ""} | ${range(h.bedrooms, h.bedrooms_max)} bd ${range(h.bathrooms, h.bathrooms_max)} ba | ${h.year_built ?? "?"} | ${h.property_type ?? "?"} | ${h.listed_on.map((l) => l.source).join("+") || h.source}${near ? ` | ${near}` : ""}`);
  }
}
await client.close();
