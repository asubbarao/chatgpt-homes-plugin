// How a home is put into words. Shared by the server, which tells ChatGPT, and the view, which shows the person.
import type { Home } from "./homes.js";
import type { Step } from "./walk.js";

export type Check = Home["criteria"][number];
export const SITES: Record<string, string> = { apartmentlist: "Apartment List", rentable: "Rentable", xome: "Xome", coldwellbanker: "Coldwell Banker", fsbo: "FSBO.com" };
export const KIND: Record<string, string> = {
  school: "School", college: "College", grocery: "Grocery", small_grocery: "Small grocery", pharmacy: "Pharmacy", hospital: "Hospital", library: "Library", park: "Park",
  nature_reserve: "Nature reserve", playground: "Playground", dog_park: "Dog park", train_station: "Train station", bus_stop: "Bus stop", ferry_terminal: "Ferry", airport: "Airport",
  restaurant: "Restaurant", coffee_shop: "Coffee shop", farmers_market: "Farmers market", museum: "Museum", movie_theater: "Cinema", live_venue: "Live music",
};
export const TYPE: Record<string, string> = { "single-family": "House", condo: "Condo", townhouse: "Townhouse", "multi-family": "Multi-family home", apartment: "Apartment" };

export const number = (n: number) => n.toLocaleString("en-US");
export const usd = (n: number) => `$${number(Math.round(n))}`;
export const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tidy = (s: string) => s.replace(/^in unit /, "in-unit ").replace(/^walk in /, "walk-in ").replace(/^ev /, "EV ");
export const asked = (s: string) => capital(tidy(s));
export const miles = (n: number) => (n < 0.1 ? "under 0.1 mi" : `${n.toFixed(1)}\u00a0mi`);
export const range = (low: number, high: number | null, say = number) => (high !== null && high !== low ? `${say(low)} to ${say(high)}` : say(low));
export const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export const letter = (i: number) => String.fromCharCode(65 + i);
export const street = (h: Home) => [h.address, h.unit].filter(Boolean).join(", ") || [h.city, h.state].filter(Boolean).join(", ") || "Address not given";
export const name = (h: Home) => h.building_name ?? street(h);
export const amount = (h: Home) => (h.status === "not_listed" ? "Not on the market" : h.price_usd === null ? "Price not given" : range(h.price_usd, h.price_max_usd, usd));
export const per = (h: Home) => (h.status !== "not_listed" && h.price_usd !== null && h.price_kind === "rent_monthly" ? " a month" : "");
export const price = (h: Home) => amount(h) + per(h);
// A rent too low to be for the whole home. In full with its reason, and the few words that fit on a row.
export const doubt = (h: Home) => capital((h.price_note ?? "").replace(/\$(\d+)/g, (_, n: string) => usd(Number(n))));
export const doubtShort = (h: Home) => doubt(h).split(":")[0]!;
export const sold = (h: Home) => (h.last_sold_usd === null ? "" : `Last sold for ${usd(h.last_sold_usd)}${h.last_sold_date ? ` in ${h.last_sold_date.slice(0, 4)}` : ""}`);

const room = (n: number) => (n === 0 ? "studio" : String(n));
export const beds = (h: Home) => (h.bedrooms === null ? null
  : h.bedrooms_max !== null && h.bedrooms_max !== h.bedrooms ? `${capital(room(h.bedrooms))} to ${h.bedrooms_max} bed` : h.bedrooms === 0 ? "Studio" : `${h.bedrooms} bed`);
export const baths = (h: Home) => (h.bathrooms === null ? null : `${range(h.bathrooms, h.bathrooms_max)} bath`);
export const size = (h: Home) => (h.sqft === null ? null : `${range(h.sqft, h.sqft_max)} sq ft`);
export const type = (h: Home) => (h.property_type === null ? null : TYPE[h.property_type] ?? capital(h.property_type));
export const facts = (h: Home) => [beds(h), baths(h), size(h)].filter(Boolean).join(", ");
export const sites = (h: Home) => h.listed_on.map((l) => SITES[l.source] ?? l.source);

// What is outside the door, in a sentence: the nearest first, and a grocery or a station by how far it is.
const PLACE: Record<string, string> = { restaurant: "a restaurant", coffee_shop: "coffee", park: "a park", playground: "a playground", train_station: "a train", grocery: "groceries", farmers_market: "a farmers market", library: "a library",
  school: "a school", museum: "a museum", movie_theater: "a cinema", live_venue: "live music", pharmacy: "a pharmacy" };
export function outside(steps: Pick<Step, "kind" | "miles">[]): string {
  const near = (from: number, to: number) => steps.filter((s) => s.miles > from && s.miles <= to && PLACE[s.kind]).map((s) => PLACE[s.kind]!);
  const parts = ([["around the corner", 0, 0.15, 3], ["within a quarter mile", 0.15, 0.25, 3], ["within half a mile", 0.25, 0.5, 2]] as const)
    .map(([where, from, to, most]) => { const found = near(from === 0 ? -1 : from, to).slice(0, most); return found.length ? `${list(found)} ${where}` : ""; }).filter(Boolean).slice(0, 2);
  if (parts.length) return `${capital(parts.join(", "))}.`;
  const [first] = near(0.5, 1);
  return first ? `Not much on foot: the nearest is ${first}, within a mile.` : "";
}

export const SAID = { met: "Meets", missed: "Misses", not_known: "Not known" } as const;
const isBudget = (c: Check) => /^(up to|at least) \$/.test(c.ask);
// How far the home is from the place the person named. A wish in their own words can begin the same way, and is never measured.
export const away = (c: Check, h: Home) => (c.result !== "not_known" && h.miles_away !== null && /^within [\d.]+ mi of /.test(c.ask) ? miles(h.miles_away) : null);
// One requirement on one home, in the fewest words that stand without the mark beside them.
export function said(c: Check, h: Home): string {
  if (c.result === "not_known") return isBudget(c) && h.price_note ? doubtShort(h) : isBudget(c) && h.price_usd !== null ? "Price depends on the unit" : isBudget(c) ? "Price not given" : `${asked(c.ask)}: not mentioned`;
  if (c.detail) return c.detail.replace(/ mi$/, "\u00a0mi");
  const far = away(c, h);
  if (far) return `${far} to ${c.ask.replace(/^within [\d.]+ mi of /, "")}`;
  return c.result === "met" ? asked(c.ask) : `Not ${c.ask}`;
}
// The same for one home on its own page, where the requirement stands beside it.
export const unsure = (c: Check, h: Home) => (!isBudget(c) || h.price_usd === null ? "No source says." : h.price_note ? `${doubtShort(h)}.` : "The price depends on the unit.");
// And for the table of a comparison.
export const compared = (c: Check, h: Home) => c.detail?.replace(/ mi$/, "\u00a0mi") ?? away(c, h) ?? (c.result !== "not_known" ? { met: "Yes", missed: "No" }[c.result] : isBudget(c) ? said(c, h) : "Not mentioned");
// Said once above the list instead of on every row: what no home on it says anything about.
export function unsaid(homes: Home[]): string[] {
  if (homes.length < 2) return [];
  return homes[0]!.criteria.filter((c) => !isBudget(c) && homes.every((h) => h.criteria.find((o) => o.ask === c.ask)?.result === "not_known")).map((c) => c.ask);
}
// A price limit that nothing here could be held against: every home shown leaves its price out.
export function unpriced(homes: Home[]): string {
  const limits = (homes[0]?.criteria ?? []).filter(isBudget).map((c) => c.ask);
  if (!limits.length || homes.some((h) => h.price_usd !== null)) return "";
  return `${homes.length > 1 ? `None of these ${number(homes.length)} homes gives` : "This home does not give"} a price, so ${list(limits)} could not be checked.`;
}
// Said once above the list: what every home was checked for. A home's own row then says only what sets it apart.
export const checkedFor = (homes: Home[], leaveOut: string[] = []) => list((homes[0]?.criteria ?? []).filter((c) => !leaveOut.includes(c.ask)).map((c) => tidy(c.ask)));
const ORDER = { missed: 0, not_known: 1, met: 2 } as const;
// What a row says: how many asks fit, then what is missed, then what is not known, then how far things are. A plain yes is only counted.
export function fit(h: Home, leaveOut: string[] = []) {
  const checks = h.criteria.filter((c) => !leaveOut.includes(c.ask)), met = checks.filter((c) => c.result === "met").length, every = met === checks.length;
  // A doubtful price says so beside itself, so its budget is not said twice.
  const telling = checks.filter((c) => !(h.price_note && isBudget(c)) && (c.result !== "met" || c.detail || c.ask.startsWith("within "))).sort((a, b) => ORDER[a.result] - ORDER[b.result]);
  return { telling, all: every, text: !checks.length ? "" : every && met > 1 ? `Fits all ${met}` : `Fits ${met} of ${checks.length}` };
}
export const list = (words: string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
