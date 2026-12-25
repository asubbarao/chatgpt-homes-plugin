// The searches made in the view: going back to one, and starting another. What was asked is kept in the person's browser and
// nowhere else, without the homes: the server still has the pages it read, so asking again is quick.
import type { Wants } from "../src/homes.js";
import * as words from "../src/words.js";
import type { Search } from "./like.js";

export type Question = { search: Omit<Search, "marker">; wants: Partial<Wants> };
export type Past = Question & { title: string; about: string; at: number };

const KEY = "homes.searches", MOST = 8;
// Two searches are the same when they ask the same, in whatever order it was written.
const sorted = (v: unknown): unknown =>
  (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)
  .toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
export const nameOf = ({ search, wants }: Question) => { const { marker: _, ...where } = search as Search; return JSON.stringify(sorted({ where, wants })); };

// A chat app may give the view no storage: then the searches last as long as the view.
let held: Past[] | null = null;
const whole = (p: Partial<Past> | null): p is Past => typeof p?.title === "string" && typeof p.about === "string" && typeof p.at === "number"
  && typeof p.search === "object" && p.search !== null && typeof p.wants === "object" && p.wants !== null;
export function past(): Past[] {
  if (held) return held;
  try { const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]"); held = Array.isArray(kept) ? kept.filter(whole).slice(0, MOST)
    : []; } catch { held = []; }
  return held;
}
function store(list: Past[]) {
  held = list;
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full, or not allowed */ }
}
export const remember = (p: Past) => store([p, ...past().filter((o) => nameOf(o) !== nameOf(p))].slice(0, MOST));
export const forget = () => store([]);

const STATES = ("AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida," +
  "GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan," +
  "MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina," +
  "ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont," +
  "WV West Virginia,VA Virginia,WA Washington,WI Wisconsin,WY Wyoming")
  .split(",").map((s) => [s.slice(0, 2), s.slice(3).toLowerCase()] as const);
// Not west, north, point or lake: West in Texas and North in South Carolina are towns.
const HALF = /^(port|fort|ft\.?|mount|mt\.?|cape|new|old|upper|lower|saint|st\.?)$/i;
// "Boise, ID", "boise idaho", "83702", or a city alone when the last search says which state. Null: not a place that can be searched.
export function placeIn(text: string, state?: string): Pick<Search, "city" | "state" | "zip_code"> | null {
  const said = text.trim().replace(/\s+/g, " "), zip_code = /(?:^|\s)(\d{5})(?:-\d{4})?$/.exec(said)?.[1];
  if (zip_code) return { zip_code, state: state || "US" }; // the server knows the state of a ZIP code
  for (const [code, name] of STATES) {
    const city = new RegExp(`^(.+?)(?:,\\s*|\\s+)(?:${code}|${name})\\.?$`, "i").exec(said)?.[1];
    // "Port Washington" is a town in New York, not Port in Washington: a word that is never a town by itself, a state's whole name after it, and no comma.
    if (city && !(HALF.test(city) && !said.includes(",") && said.toLowerCase().endsWith(name))) return { city, state: code };
  }
  return state && /^[\p{L}][\p{L} .'’-]*$/u.test(said) ? { city: said, state } : null;
}
// The three kinds of home a list can be of, as the switch above it names them, and the same search for another of them. A price
// to buy says nothing of a rent, and a home off the market has none.
export const SIDES = [["buy", "For sale"], ["rent", "For rent"], ["off_market", "Not for sale"]] as const;
export type Side = (typeof SIDES)[number][0];
export function turned({ search, wants }: Question, looking_to: Side): Question {
  const { min_price_usd: _, max_price_usd: __, max_hoa_usd_month: ___, ...must_have } = wants.must_have ?? {},
    { min_price_usd: ____, max_price_usd: _____, max_hoa_usd_month: ______, ...nice_to_have } = wants.nice_to_have ?? {};
  const { sort, must_have: had, nice_to_have: liked, ...rest } = wants;
  return { search: { ...search, looking_to }, wants: { ...rest, ...(had ? { must_have } : {}), ...(liked ? { nice_to_have } : {}),
    ...(sort === "newest_built" ? { sort } : {}) } };
}
export const placeName = (s: Search | undefined) => (s?.zip_code ?? (s?.city ? [s.city, s.state].filter(Boolean).join(", ") : ""));

const CALLED = { buy: "Buy", rent: "Rent", off_market: "Not for sale", any: "Any home" };
// How a search is called in the list of searches: "Rent in Austin, TX".
export const titleOf = (s: Search) =>
  `${CALLED[s.looking_to ?? "rent"]} in ${placeName(s)
  || (s.zip_codes?.length ? (s.zip_codes.length > 2 ? words.count(s.zip_codes.length, "ZIP code") : words.list(s.zip_codes)) : s.state ?? "")}`;
export function ago(at: number, now = Date.now()) {
  const minutes = Math.round((now - at) / 60_000);
  return minutes < 2 ? "just now" : minutes < 60 ? `${minutes} minutes ago` : minutes < 60 * 24 ? words.count(Math.round(minutes / 60), "hour") + " ago"
    : words.count(Math.round(minutes / 1440), "day") + " ago";
}
