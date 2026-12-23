// What a question needs fetched, as a list of small tasks. Only looks things up in the local lists; fetches nothing.
import type { Quack } from "./quack.js";
import type { Landed, Task } from "./runner.js";

// rent or buy: what a site lists for that. any: every home on record. off_market: those on record that no site lists.
export const LOOKING_TO = ["rent", "buy", "any", "off_market"] as const;
export type LookingTo = (typeof LOOKING_TO)[number];
export const STATUS: Record<LookingTo, string | null> = { rent: "for_rent", buy: "for_sale", any: null, off_market: "not_listed" };
// The home records themselves are asked for, not only what they add to a listing.
export const onRecord = (looking_to: LookingTo) => looking_to === "any" || looking_to === "off_market";
export type Area = { city: string; state: string; zip_code?: string; looking_to: LookingTo };
// What a search may name: one city, one ZIP code, or the ZIP codes find_areas chose. Each ZIP code is then an Area of its own.
export type Where = Omit<Area, "city"> & { city?: string; zip_codes?: string[] };
// What the question requires and a site may be asked for (db/sources/filters.sql). Never what it would only be nice to have.
export type Filters = { zip_code?: string; min_price?: number; max_price?: number; min_bedrooms?: number; max_bedrooms?: number; property_types?: string[] };
// One page of one reading. `filters` is what the site is asked for, as JSON.
export type Page = { url: string; city: string; state: string; kind: string; page: number; filters: string; area: string; leaves_out: string | null };
type Address = Pick<Page, "url" | "filters" | "area" | "leaves_out"> & { source: string; name: string; reading: string };

// `readings` and `named` say which tasks are this question's. Both are filled before a task is asked for, so none lands unheard.
export type Plan = { tasks: Task[]; readings: string[]; zips: string[]; named: Set<string>; mine: (task: Pick<Landed, "task" | "area">) => boolean };

const pageTask = ({ source, name, reading, ...at }: Address, p: Pick<Page, "city" | "state" | "kind">, page: number): Task => ({
  task: `page|${at.url}`, source, area: reading, label: name, place: page,
  detail: { url: at.url, city: p.city, state: p.state.toUpperCase(), kind: p.kind, page, filters: at.filters, area: at.area, leaves_out: at.leaves_out } satisfies Page,
});

// The pages of some readings up to `upto` that nobody has asked for yet: the same thing asked of the same site.
export async function unread(quack: Quack, readings: string[], upto: number): Promise<Task[]> {
  const lists = await quack.rows<{ source: string; first: string; pages: number[] }>("/fetch/unread", { readings, upto });
  return (await Promise.all(lists.map(({ source, first, pages }) => laterPages(quack, source, JSON.parse(first), pages)))).flat();
}
async function laterPages(quack: Quack, source: string, p: Page, pages: number[]): Promise<Task[]> {
  const found = await quack.rows<Address & { page: number }>("/fetch/later_pages", { city: p.city, state: p.state, kind: p.kind, filters: p.filters, source, pages });
  return found.map((address) => pageTask(address, p, address.page));
}

export const zipTasks = (zips: string[]): Task[] =>
  zips.map((zip_code, place) => ({ task: `zip|${zip_code}`, source: "realestatedataset", area: null, label: "home records", detail: { zip_code }, place }));

// Every listing site's first page, which then says how many more there are; and to see every home there is, all the area's
// home records. For homes to rent or buy, records only add facts, so they are asked for once a listing is there to add to.
export async function plan(quack: Quack, q: Area, filters: Filters): Promise<Plan> {
  filters = { ...filters, zip_code: q.zip_code };
  const kinds = onRecord(q.looking_to) ? ["rent", "sale"] : [q.looking_to === "buy" ? "sale" : "rent"];
  const zips = !onRecord(q.looking_to) ? [] : q.zip_code ? [q.zip_code]
    : (await quack.rows<{ zip_code: string }>("/places/zips_of", { city: q.city, state: q.state })).map((row) => row.zip_code);
  const first = (await Promise.all(kinds.map(async (kind) =>
    (await quack.rows<Address & { covered_by: string | null }>("/fetch/first_pages", { city: q.city, state: q.state, kind, filters: JSON.stringify(filters) }))
      .map((address) => ({ ...address, kind }))))).flat();
  const readings = [...new Set(first.map((a) => a.covered_by ?? a.reading))];
  // Lookups of where homes are that failed, a first page's too: the first page alone would not bring them back.
  const again = await quack.rows<Omit<Task, "detail"> & { detail: string }>("/fetch/again", { readings });
  const tasks = [...first.filter((a) => !a.covered_by).map(({ covered_by: _, kind, ...a }) => pageTask(a, { ...q, kind }, 1)), ...again.map((t) => ({ ...t, detail: JSON.parse(t.detail) })), ...zipTasks(zips)];
  const named = new Set(tasks.map((t) => t.task));
  return { tasks, readings, zips, named, mine: ({ task, area }) => named.has(task) || (area !== null && readings.includes(area)) };
}

// Several areas asked at once are one question: the same page is asked for once, and a landing for any of them is heard.
export async function planAll(quack: Quack, areas: Area[], filters: Filters): Promise<Plan> {
  const plans = await Promise.all(areas.map((area) => plan(quack, area, filters)));
  const tasks = [...new Map(plans.flatMap((p) => p.tasks).map((t) => [t.task, t])).values()];
  const readings = [...new Set(plans.flatMap((p) => p.readings))], zips = [...new Set(plans.flatMap((p) => p.zips))], named = new Set(tasks.map((t) => t.task));
  return { tasks, readings, zips, named, mine: ({ task, area }) => named.has(task) || (area !== null && readings.includes(area)) };
}
