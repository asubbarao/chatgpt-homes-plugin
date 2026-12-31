// How a home is put into words. Shared by the server, which tells ChatGPT, and the view, which shows the person.
import type { Area } from "./areas.js";
import type { Home, Wants } from "./homes.js";
import { loanOn } from "./loan.js";
import type { Step } from "./walk.js";

export type Check = Home["criteria"][number];
export const SITES: Record<string, string> = { apartmentlist: "Apartment List", rentable: "Rentable", xome: "Xome",
  coldwellbanker: "Coldwell Banker", fsbo: "FSBO.com" };
export const KIND: Record<string, string> = {
  school: "School", college: "College", grocery: "Grocery", small_grocery: "Small grocery", pharmacy: "Pharmacy", hospital: "Hospital",
    library: "Library", park: "Park",
  nature_reserve: "Nature reserve", playground: "Playground", dog_park: "Dog park", train_station: "Train station", bus_stop: "Bus stop",
    ferry_terminal: "Ferry", airport: "Airport",
  restaurant: "Restaurant", coffee_shop: "Coffee shop", farmers_market: "Farmers market", museum: "Museum", movie_theater: "Cinema", live_venue: "Live music",
  bar: "Bar", gym: "Gym", beach: "Beach", lake: "Lake", daycare: "Daycare", urgent_care: "Urgent care", emergency_room: "Emergency room", veterinarian: "Vet",
    golf_course: "Golf course", hiking_trail: "Hiking trail", swimming_pool: "Swimming pool", community_center: "Community center",
  historic_place: "Historic place", historic_district: "Historic district", fire_station: "Fire station", police_station: "Police station",
    post_office: "Post office",
  hardware_store: "Hardware store", special_school: "Special school", marina: "Marina", ski_resort: "Ski resort",
};
// A place as a sentence names it. Many have no name on the map: most playgrounds, for one.
export const place = ({ kind, name }: { kind: string; name: string | null }) => { const what = (KIND[kind] ?? kind.replaceAll("_", " ")).toLowerCase();
  return name ? `${name} (${what})` : `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`; };
export const TYPE: Record<string, string> = { "single-family": "House", condo: "Condo", townhouse: "Townhouse", "multi-family": "Multi-family home",
  apartment: "Apartment" };

export const number = (n: number) => n.toLocaleString("en-US");
export const usd = (n: number) => `$${number(Math.round(n))}`;
export const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
// "elementary school", also when the asker's own words already end in "school".
export const sort = (detail: string | undefined, kind: string) => { const noun = kind.replaceAll("_", " "); return detail?.toLowerCase().endsWith(noun) ? detail
  : [detail, noun].filter(Boolean).join(" "); };
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tidy = (s: string) => s.replace(/^in unit /, "in-unit ").replace(/^walk in /, "walk-in ").replace(/^ev /, "EV ");
export const asked = (s: string) => capital(tidy(s));
export const miles = (n: number) => (n < 0.1 ? "under 0.1 mi" : `${n.toFixed(1)}\u00a0mi`);
export const range = (low: number, high: number | null, say = number) => (high !== null && high !== low ? `${say(low)} to ${say(high)}` : say(low));
export const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// A site that failed and brought nothing. One that answered with no homes is another matter: it says that nothing fits.
export const silent = (site: { name: string; read: number }, failed: string[]) => site.read === 0 && failed.some((text) => text.startsWith(site.name));
// Not one site answered, so nothing can be said about what there is.
export const unanswered = (sites: { name: string; read: number }[], failed: string[]) => failed.length > 0 && sites.every((s) => silent(s, failed));

export const letter = (i: number) => String.fromCharCode(65 + i);
export const street = (h: Home) => [h.address, h.unit].filter(Boolean).join(", ") || [h.city, h.state].filter(Boolean).join(", ") || "Address not given";
export const name = (h: Home) => h.building_name?.replaceAll("*", "").trim() || street(h); // some owners write **like this**
export const amount = (h: Home) => (h.status === "not_listed" ? "Not on the market" : h.price_usd === null ? "Price not given"
  : range(h.price_usd, h.price_max_usd, usd));
// A price in the few letters there is room for on a map.
// $999,500 rounds to a million, not to "$1000k"
export const shortUsd = (n: number) => (n >= 999_500 ? `$${Number((n / 1e6).toFixed(n >= 1e7 ? 0 : 2))}M` : n >= 1e5 ? `$${Math.round(n / 1000)}k` : usd(n));
export const pinPrice = (h: Home) => { const low = h.status === "not_listed" ? null : h.price_usd; return low === null ? ""
  : `${shortUsd(low)}${(h.price_max_usd ?? low) > low ? "+" : ""}`; };
// A rent its site says leaves out fees is said to: nobody should take it for what they will pay.
export const per = (h: Home) => (h.status !== "not_listed" && h.price_usd !== null && h.price_kind === "rent_monthly"
  ? ` a month${h.price_includes_fees === false ? " before fees" : ""}` : "");
export const price = (h: Home) => amount(h) + per(h);
// A rent too low to be for the whole home. In full with its reason, and the few words that fit on a row.
export const doubt = (h: Home) => capital((h.price_note ?? "").replace(/\$(\d+)/g, (_, n: string) => usd(Number(n))));
export const doubtShort = (h: Home) => doubt(h).split(":")[0]!;
// What owning a home for sale costs each month beside the mortgage, as is typical where it stands, with what is left out named. The
// tax its own page gives takes the place of the area's: the two side by side would contradict each other.
const COSTS = [["property_tax_usd", "property tax"], ["home_insurance_usd", "insurance"], ["electricity_usd", "electricity"]] as const;
const bills = (h: Home) =>
  COSTS.map(([key, word]) => ({ word, usd: (key === "property_tax_usd" && h.sale?.tax_usd_year ? h.sale.tax_usd_year / 12 : h.monthly_costs?.[key]) ?? null }));
const total = (of: { usd: number | null }[]) => of.reduce((sum, b) => sum + (b.usd ?? 0), 0);
export function costs(h: Home): string {
  const known = bills(h).filter((b) => b.usd !== null), missing = bills(h).filter((b) => b.usd === null), all = list(known.map((b) => b.word));
  if (!h.monthly_costs || known.length === 0) return "";
  return `About ${usd(total(known))} a month in ${all}, ${h.sale?.tax_usd_year ? "with its own tax and the rest " : ""}as is typical there${missing.length
    ? ` (${list(missing.map((b) => b.word))} not known)` : ""}, before any mortgage`;
}
// The same as one figure, only when no part of it is missing: a sum that leaves the tax out would look cheap.
export const monthly = (h: Home) => (bills(h).some((b) => b.usd === null) ? null : total(bills(h)));
export const land = (sqft: number) => (sqft >= 21_780 ? count(Math.round((sqft / 43_560) * 10) / 10, "acre") : `${number(sqft)} sq ft`);
// What a home for sale would let for, for someone buying to let.
export const letting = (h: Home) =>
  (h.as_rental ? `A home this size rents for about ${usd(
  h.as_rental.fair_rent_usd)} a month there with utilities (HUD's fair rent for the area, not this ` +
  `home's): ${h.as_rental.yield_percent}% of the price a year, before costs` : "");
// What the home's own page says of a home for sale: its own fee and tax, not the area's.
export const sale = (h: Home) => (!h.sale ? "" : [
  h.sale.sale_status && h.sale.sale_status !== "active" ? capital(h.sale.sale_status) : null,
  h.sale.hoa_usd_month !== null ? `HOA fee ${usd(h.sale.hoa_usd_month)} a month` : null,
  h.sale.tax_usd_year !== null ? `property tax ${usd(h.sale.tax_usd_year)} a year` : null,
  h.sale.garage_spaces !== null ? `garage for ${h.sale.garage_spaces}` : null,
  h.sale.stories !== null ? (h.sale.stories === 1 ? "single story" : `${h.sale.stories} stories`) : null,
  h.sale.days_on_market !== null ? `${h.sale.days_on_market} days on the market` : null,
].filter((part) => part !== null).join(", "));
export const sold = (h: Home) =>
  (h.last_sold_usd === null ? "" : `Last sold for ${usd(h.last_sold_usd)}${h.last_sold_date ? ` in ${h.last_sold_date.slice(0, 4)}` : ""}`);

// What there is to weigh about a home, as names and figures: the nearest thing to what an agent's sheet says. Its price for the size is
// held against the middle one of the list, where enough of them can be.
const perFoot = (h: Home) => (h.price_usd !== null && h.sqft && h.status === "for_sale" && !h.price_note && (h.price_max_usd ?? h.price_usd) === h.price_usd
  && (h.sqft_max ?? h.sqft) === h.sqft ? Math.round(h.price_usd / h.sqft) : null);
export function sheet(h: Home, among: Home[] = []): { name: string; text: string; note?: string }[] {
  const mine = perFoot(h), all = among.flatMap((o) => perFoot(o) ?? []).sort((a, b) => a - b), middle = all.length >= 5 ? all[Math.floor(all.length / 2)]!
    : null, s = h.sale, days = s?.days_on_market ?? null;
  const off = mine === null || middle === null ? 0 : Math.round((mine / middle - 1) * 100);
  const rows: [string, string | null, string?][] = [
    ["Price per sq ft", mine === null ? null : usd(mine), middle === null || mine === null ? undefined : Math.abs(off) < 3 ? "about the middle of this list"
      : `${Math.abs(off)}% ${off < 0 ? "under" : "over"} the middle of this list`],
    ["On the market", days === null ? null : days === 0 ? "New today" : count(days, "day")],
      ["Status", s?.sale_status && s.sale_status !== "active" ? capital(s.sale_status) : null],
    ["Built", h.year_built === null ? null : String(h.year_built)], ["Land", h.lot_sqft ? land(h.lot_sqft) : null],
      ["Garage", s?.garage_spaces ? count(s.garage_spaces, "car") : null], ["Stories", s?.stories ? String(s.stories) : null],
    ["HOA fee", (s?.hoa_usd_month ?? null) === null ? null : `${usd(s!.hoa_usd_month!)} a month`],
      ["Property tax", s?.tax_usd_year ? `${usd(s.tax_usd_year)} a year` : null],
    ["Last sold", h.last_sold_usd === null ? null : usd(h.last_sold_usd), h.last_sold_date ? `in ${h.last_sold_date.slice(0, 4)}` : undefined],
  ];
  return rows.flatMap(([name, text, note]) => (text === null ? [] : [{ name, text, ...(note ? { note } : {}) }]));
}
// The same in a line each, for ChatGPT, which is told that what is missing is not known: so also what the sheet leaves out as a matter of course.
export const onFile = (h: Home) => [...sheet(h).map((r) => `${r.name}: ${r.text}${r.note ? ` ${r.note}` : ""}`),
  ...(h.sale?.sale_status === "active" ? ["Status: Active"] : []), ...(h.sale?.garage_spaces === 0 ? ["Garage: None"] : [])];
// A home for sale by the month: the loan, its own tax and fee or what is typical there, and what of that nobody says.
export function byTheMonth(h: Home, down: number, percent: number) {
  if (h.status !== "for_sale" || h.price_usd === null || h.price_note || (h.price_max_usd ?? h.price_usd) !== h.price_usd) return null;
  const { loan, insurance, cash } = loanOn(h.price_usd, down, percent), [tax, cover] = bills(h), hoa = h.sale?.hoa_usd_month ?? null, dues = hoa === null
    && ["condo", "townhouse"].includes(h.property_type ?? "");
  const parts = [["Loan", loan], ["Property tax", tax!.usd], ["Home insurance", cover!.usd], ["Loan insurance", insurance || undefined],
    ["HOA fee", hoa ?? (dues ? null : undefined)]] as const;
  const known = parts.flatMap(([name, dollars]) => (dollars === undefined || (name === "Loan" && !dollars) ? [] : [{ name, usd: dollars }]));
  return { parts: known, total: known.reduce((sum, p) => sum + (p.usd ?? 0), 0), whole: known.every((p) => p.usd !== null), cash };
}

const room = (n: number) => (n === 0 ? "studio" : String(n));
export const beds = (h: Home) => (h.bedrooms === null ? null
  : h.bedrooms_max !== null && h.bedrooms_max !== h.bedrooms ? `${capital(room(h.bedrooms))} to ${h.bedrooms_max} bed` : h.bedrooms === 0 ? "Studio"
    : `${h.bedrooms} bed`);
export const baths = (h: Home) => (h.bathrooms === null ? null : `${range(h.bathrooms, h.bathrooms_max)} bath`);
export const size = (h: Home) => (h.sqft === null ? null : `${range(h.sqft, h.sqft_max)} sq ft`);
export const type = (h: Home) => (h.property_type === null ? null : TYPE[h.property_type] ?? capital(h.property_type));
export const facts = (h: Home) => [beds(h), baths(h), size(h)].filter(Boolean).join(", ");
export const sites = (h: Home) => h.listed_on.map((l) => SITES[l.source] ?? l.source);

// Where the sites that list a home give it other rooms or another size: each said, since nobody here can know which is right. A size within
// a fiftieth of another is the same one measured or rounded otherwise.
export function disagree(h: Home): string[] {
  const told = (of: "bedrooms" | "bathrooms" | "sqft", say: string, near = 0) => {
    const said = h.listed_on.flatMap((l) => (l[of] === null ? [] : [{ site: SITES[l.source] ?? l.source, n: l[of]! }])), all = said.map((s) => s.n);
    return said.length > 1 && Math.max(...all) > Math.min(...all) * (1 + near)
      ? [`${capital(list(said.map((s) => `${s.site} says ${number(s.n)} ${say}`)))}.`] : [];
  };
  return [...told("bedrooms", "bedrooms"), ...told("bathrooms", "bathrooms"), ...told("sqft", "sq ft", 0.02)];
}

// The everyday places a walk is told by.
export const WALK_KINDS = ["restaurant", "coffee_shop", "park", "playground", "train_station", "grocery", "farmers_market", "library", "school", "museum",
  "movie_theater", "live_venue", "pharmacy"];
// What is outside the door, in a sentence: the nearest first, and a grocery or a station by how far it is.
const PLACE: Record<string, string> = { restaurant: "a restaurant", coffee_shop: "coffee", park: "a park", playground: "a playground", train_station: "a train",
  grocery: "groceries", farmers_market: "a farmers market", library: "a library",
  school: "a school", museum: "a museum", movie_theater: "a cinema", live_venue: "live music", pharmacy: "a pharmacy" };
export function outside(steps: Pick<Step, "kind" | "miles">[]): string {
  const near = (from: number, to: number) => steps.filter((s) => s.miles > from && s.miles <= to && PLACE[s.kind]).map((s) => PLACE[s.kind]!);
  const parts = ([["around the corner", 0, 0.15, 3], ["within a quarter mile", 0.15, 0.25, 3], ["within half a mile", 0.25, 0.5, 2]] as const)
    .map(([where, from, to, most]) => { const found = near(from === 0 ? -1 : from, to).slice(0, most); return found.length ? `${list(found)} ${where}` : ""; })
      .filter(Boolean).slice(0, 2);
  if (parts.length) return `${capital(parts.join(", "))}.`;
  const [first] = near(0.5, 1);
  return first ? `Not much on foot: the nearest is ${first}, within a mile.` : "";
}

export const SAID = { met: "Meets", missed: "Misses", not_known: "Not known" } as const;
const isBudget = (c: Check) => /^(up to|at least) \$/.test(c.ask);
// How far the home is from the place the person named. A wish in their own words can begin the same way, and is never measured.
export const away = (c: Check, h: Home) => (c.result !== "not_known" && h.miles_away !== null && /^within [\d.]+ mi of /.test(c.ask)
  ? miles(h.miles_away) : null);
// One requirement on one home, in the fewest words that stand without the mark beside them.
export function said(c: Check, h: Home): string {
  if (c.result === "not_known") return isBudget(c) && h.price_note ? doubtShort(h) : isBudget(c) && h.price_usd !== null ? "Price depends on the unit"
    : isBudget(c) ? "Price not given" : `${asked(c.ask)}: not mentioned`;
  if (c.detail) return c.detail.replace(/ mi$/, "\u00a0mi");
  const far = away(c, h);
  if (far) return `${far} to ${c.ask.replace(/^within [\d.]+ mi of /, "")}`;
  return c.result === "met" ? asked(c.ask) : `Not ${c.ask}`;
}
// The same for one home on its own page, where the requirement stands beside it.
export const unsure = (c: Check, h: Home) => (!isBudget(c) || h.price_usd === null ? "No source says." : h.price_note ? `${doubtShort(h)}.`
  : "The price depends on the unit.");
// And for the table of a comparison.
export const compared = (c: Check, h: Home) => c.detail?.replace(/ mi$/, "\u00a0mi") ?? away(c, h)
  ?? (c.result !== "not_known" ? { met: "Yes", missed: "No" }[c.result] : isBudget(c) ? said(c, h) : "Not mentioned");
// Said once above the list instead of on every row: what no home on it says anything about.
export function unsaid(homes: Home[]): string[] {
  if (homes.length < 2) return [];
  return homes[0]!.criteria.filter((c) => !isBudget(c) && homes.every((h) => h.criteria.find((o) => o.ask === c.ask)?.result === "not_known"))
    .map((c) => c.ask);
}
// A wish in ChatGPT's own words may start like a sentence, and stands in the middle of ours.
export const inside = (ask: string) => (/^[A-Z][^A-Z]*$/.test(ask) ? ask.charAt(0).toLowerCase() + ask.slice(1) : ask);
// A price limit that nothing here could be held against: every home shown leaves its price out.
export function unpriced(homes: Home[]): string {
  const limits = (homes[0]?.criteria ?? []).filter(isBudget).map((c) => c.ask);
  if (!limits.length || homes.some((h) => h.price_usd !== null)) return "";
  return `${homes.length > 1 ? `None of these ${number(homes.length)} homes gives`
    : "This home does not give"} a price, so ${list(limits)} could not be checked.`;
}
// Said once above the list: what every home was checked for. A home's own row then says only what sets it apart.
export const checkedFor = (homes: Home[], leaveOut: string[] = []) => list((homes[0]?.criteria ?? []).filter((c) => !leaveOut.includes(c.ask))
  .map((c) => tidy(c.ask)));
const ORDER = { missed: 0, not_known: 1, met: 2 } as const;
// How many homes fit. One whose listing leaves out something that was required may fit, and is not counted as fitting.
export const fitting = (known: number, all: number, done = true) =>
  `${known === 0 && all > 0 ? `${count(all, "home")} may fit` : count(known, "home fits", "homes fit")}${done ? "" : " so far"}${known > 0
  && known < all ? `, ${number(all - known)} more may` : ""}`;

// What a row says: how many asks fit, then what is missed, then what is not known, then how far things are. A plain yes is only counted.
export function fit(h: Home, leaveOut: string[] = []) {
  const checks = h.criteria.filter((c) => !leaveOut.includes(c.ask)), met = checks.filter((c) => c.result === "met").length, every = met === checks.length;
  // A doubtful price says so beside itself, so its budget is not said twice.
  const telling = checks.filter((c) => !(h.price_note && isBudget(c)) && (c.result !== "met" || c.detail || c.ask.startsWith("within ")))
    .sort((a, b) => ORDER[a.result] - ORDER[b.result]);
  return { telling, all: every, text: !checks.length ? "" : every && met > 1 ? `Fits all ${met}` : `Fits ${met} of ${checks.length}` };
}
// A building's range starts at its smallest home, which may be smaller than what was asked for.
export function smallest(h: Home): string {
  const least = Math.max(0, ...h.criteria.map((c) => Number(/^(\d+)\+ bedrooms$/.exec(c.ask)?.[1] ?? 0)));
  if (h.price_note || h.price_usd === null || (h.price_max_usd ?? h.price_usd) === h.price_usd || h.bedrooms === null || h.bedrooms >= least) return "";
  return `The lowest price may be for ${h.bedrooms === 0 ? "a studio" : count(h.bedrooms, "bedroom")}`;
}
// What a home is ahead in among those on the list, at most two things: the one line on why to look at it first.
export function why(h: Home, homes: Home[], near?: string): string {
  if (homes.length < 3) return "";
  const alone = (of: (h: Home) => number | null) => { const mine = of(h); return mine !== null && homes.every((o) => o === h || (of(o) ?? Infinity) > mine); };
  // The largest of three that give a size is not the largest of 24: said only when more than half say it.
  const told = (of: (h: Home) => number | null) => homes.filter((o) => of(o) !== null).length * 2 > homes.length && alone(of);
  const one = homes.every((o) => o.price_kind === h.price_kind), sure = (h.price_max_usd ?? h.price_usd) === h.price_usd && !h.price_note;
  const plain = (o: Home) => (one && sure && !o.price_note ? o.price_usd : null); // a building counts from its cheapest home
  const full = (o: Home) => o.criteria.length > 1 && o.criteria.every((c) => c.result === "met"), measured = (i: number) =>
    (o: Home) => { const far = / ([\d.]+) mi$/.exec(o.criteria[i]?.detail ?? ""); return far ? Number(far[1]) : null; };
  const kinds = h.criteria.flatMap((c, i) => { const what = /^(.+) within [\d.]+ mi$/.exec(c.ask)?.[1]; return what && alone(measured(i))
    ? [`the closest to a ${what}`] : []; });
  return list([
    full(h) && homes.filter(full).length === 1 && "the only one that fits everything", alone(plain) && "the lowest price here", near
      && alone((o) => o.miles_away) && `the closest to ${near}`, ...kinds,
    told((o) => (o.sqft === null || (o.sqft_max ?? o.sqft) !== o.sqft ? null : -o.sqft)) && "the largest",
      told((o) => (o.year_built === null ? null : -o.year_built)) && "the newest building",
  ].filter((s): s is string => Boolean(s)).slice(0, 2));
}
export const list = (words: string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

// ---- areas

const TAG: Record<string, string> = { by_the_train: "By the train", by_a_park: "By a park", near_beach: "Near a beach", near_ocean: "Near the sea",
  near_lake: "Near a lake", near_college: "Near a college", near_airport: "Near an airport", restaurants_around: "Many restaurants", nightlife: "Nightlife",
  grocery_on_foot: "Groceries on foot", no_flood_zone: "Hardly any flood zone", low_price_for_state: "Low prices for the state",
    low_rent_for_state: "Low rents for the state", high_price_for_state: "High prices for the state", high_rent_for_state: "High rents for the state",
  low_crime_town: "Little crime reported in town", high_crime_town: "Much crime reported in town", low_disaster_risk: "Low risk of disasters",
    by_a_highway: "By a highway", ev_ready: "Car charging around", prewar_homes: "Homes from before 1945", much_building: "Much being built",
  no_state_income_tax: "No state income tax", many_work_from_home: "Many work from home", insurers_leaving: "Insurers leaving",
    good_schools: "Good school test results", top_schools: "Top school test results" };
export const tag = (t: string) => TAG[t] ?? capital(t.replaceAll("_", " "));
// What makes a place nice, the most telling first, and what a person should know before choosing it. Other labels are left to ChatGPT.
const NICE = ["near_beach", "near_ocean", "near_lake", "by_the_train", "very_walkable", "walkable", "grocery_on_foot", "nightlife", "restaurants_around",
  "by_a_park", "historic", "top_schools", "good_schools", "near_skiing", "near_college", "short_commute", "good_transit", "low_crime_town",
  "low_disaster_risk", "no_flood_zone",
  "low_rent_for_state", "low_price_for_state", "low_property_tax", "no_state_income_tax", "sunny", "mild_winters", "cool_summers", "clean_air",
    "away_from_traffic", "prewar_homes", "new_homes", "mostly_houses", "rural"];
const KNOW = ["flood_prone", "wildfire_prone", "hurricane_prone", "tornado_prone", "earthquake_prone", "high_crime_town", "insurers_leaving",
  "high_home_insurance", "high_property_tax", "far_from_hospital", "long_commute", "needs_a_car", "by_a_highway"];
const WEAKER: Record<string, string> = { walkable: "very_walkable", good_schools: "top_schools", near_ocean: "near_beach" }; // not said beside the stronger one
const labels = (a: Area, from: string[]) => from.filter((t) => a.tags.includes(t) && !a.tags.includes(WEAKER[t] ?? ""));
export type AreaAsk = Pick<Wants, "nearby"> & { tags?: string[]; looking_to?: "rent" | "buy" };
export type AreaCheck = { result: Check["result"]; text: string };
// How an area did on what the person asked about places. A kind of place asked for by name or sort is left out: only homes are measured for those.
export function areaChecks(a: Area, asked: AreaAsk): AreaCheck[] {
  const near = (asked.nearby ?? []).filter((n) => n?.kind && !n.detail && !n.name && !n.min_students && !n.max_students && a.kind === "zip")
    .map((n): AreaCheck => {
    const found = a.near.find((o) => o.kind === n.kind), what = (KIND[n.kind] ?? n.kind).toLowerCase(), most = n.max_miles ?? 1;
    const named = found?.name && (found.name.toLowerCase().includes(what.split(" ").at(-1)!) ? found.name : `${found.name} (${what})`);
    return found ? { result: found.miles <= most ? "met" : "missed", text: `${miles(found.miles)} to ${named || `a ${what}`}` }
      : { result: "missed", text: `No ${what} within 5\u00a0mi` };
  });
  return [...(asked.tags ?? [])
    .map((t): AreaCheck => (a.tags.includes(t) ? { result: "met", text: tag(t) }
    : { result: "not_known", text: `Not marked “${tag(t).toLowerCase()}”` })), ...near];
}
export const nice = (a: Area, asked: AreaAsk = {}) => labels(a, NICE).filter((t) => !asked.tags?.some((o) => o === t || WEAKER[o] === t));
// Crime is one figure for a whole police force, so it is told to those who asked about it and not held against every other area.
export const know = (a: Area, asked: AreaAsk = {}) => labels(a, KNOW).filter((t) => t !== "high_crime_town" || asked.tags?.includes("low_crime_town"));
export const areaName = (a: Area) => (a.kind === "neighborhood" ? a.name.split(",")[0]!.replace("Tract", "tract") : a.name);
export const areaPlace = (a: Area) => (a.kind === "zip" || a.kind === "neighborhood" ? [a.kind === "neighborhood" && a.zip_code, a.city ?? a.county, a.state]
  .filter(Boolean).join(", ") : a.name.endsWith(a.state) ? "" : a.state);
export const areaRent = (a: Area) => (a.rent === null ? "" : a.rent > 3500 ? "over $3,500" : usd(a.rent));
export const areaValue = (a: Area) => (a.home_value === null ? "" : a.home_value > 2_000_000 ? "over $2 million" : usd(a.home_value));
// The typical figures, by what the person wants to do: [the figure, what it is].
export const figures = (a: Area, to?: "rent" | "buy"): [string, string][] => ([
  to !== "buy" && [areaRent(a), "a month, typical rent"], to !== "rent" && [areaValue(a), "typical home"],
  to === "buy" && [a.property_tax === null ? "" : usd(a.property_tax), "a year, property tax"],
    [a.commute_minutes === null ? "" : `${Math.round(a.commute_minutes)} min`, "to work"],
] as ([string, string] | false)[]).filter((f): f is [string, string] => f !== false && f[0] !== "");
export const plenty = (a: Area) =>
  list([a.restaurants && count(a.restaurants, "restaurant"), a.coffee_shops && count(a.coffee_shops, "coffee shop"), a.parks && count(a.parks, "park")]
  .filter((s): s is string => Boolean(s)));
// Said once above the list instead of on every row.
export const shared = (areas: Area[], of: (a: Area) => string[]) =>
  (areas.length < 2 ? [] : of(areas[0]!).filter((t) => areas.every((a) => of(a).includes(t))));
// The everyday places within a mile of where people live, for the same line that is drawn under a home.
export const areaSteps = (a: Area) => a.near.filter((n) => n.miles <= 1 && WALK_KINDS.includes(n.kind)).slice(0, 9);
