// How each kind of task is fetched: the steps are routes of the homes' own Quack API process (db/routes/fetch.sql), which goes online,
// saves what came and reads it. Every task writes only its own rows, so none waits for another.
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { laterPages, type Page } from "./plan.js";
import { log, reason } from "./log.js";
import type { Quack } from "./quack.js";
import { message, Refused, taskRunner, type Runner, type Task, type Work } from "./runner.js";

const RECORDS = process.env.RECORDS_URL ?? "https://realestatedataset.com/data/latest";
const ADDRESSES_AT_ONCE = 300; // one request: a request that hangs holds up this many pins and no more. Neither figure is measured yet (fetch.place logs it)

// Until when a refusal holds: as long as the site says, up to a month, else a day.
export function refusedUntil(retryAfter: string | null, now = new Date()): Date {
  const seconds = Number(retryAfter), date = new Date(retryAfter ?? "");
  const day = 864e5, asked = retryAfter && Number.isFinite(seconds) ? now.getTime() + seconds * 1000 : retryAfter && date > now ? date.getTime() : now.getTime() + day;
  return new Date(Math.min(Math.max(asked, now.getTime()), now.getTime() + 30 * day)); // a header that says a century is not believed past a month
}

// One page of one site: saved as it came, then read. Leads to its later pages, and to the places of homes the site does not locate.
async function page(quack: Quack, source: string, reading: string, p: Page, ask: (tasks: Task[]) => Promise<void>) {
  const [answer] = await quack.rows<{ file: string; status: number; retry_after: string | null; challenge: boolean }>("/fetch/page", { source, url: p.url, city: p.city, state: p.state, kind: p.kind });
  const { file, status, retry_after, challenge } = answer!;
  if (status === 401 || status === 403 || status === 429 || challenge) throw new Refused(challenge ? "it asked for proof of a browser" : status, refusedUntil(retry_after));
  if (status === 404 || status === 410) return firstPageSays(quack, source, reading, p, 0, 1); // the site has no such page: it says it lists nothing there, which is not a page that changed
  if (status !== 200) throw new Error(`the site answered ${status}`);
  await readPage(quack, source, reading, p, file, ask);
}

// Kept to compare with what we read (db/5_coverage.sql).
async function firstPageSays(quack: Quack, source: string, reading: string, p: Page, reported: number | null, pages: number) {
  if (p.page === 1) await quack.rows("/fetch/site_says", { reading, area: p.area, source, filters: p.filters, reported, pages });
}

// The listings of one saved page, and the tasks they lead to.
export async function readPage(quack: Quack, source: string, reading: string, p: Page, file: string, ask: (tasks: Task[]) => Promise<void>) {
  const [landed] = await quack.rows<{ homes: number }>("/fetch/land", { source, url: p.url, file });
  log("fetch.page", { source, page: p.page, homes: landed!.homes });
  // No page count means no later pages.
  const [site] = await quack.rows<{ pages: number; ceiling: number; total: number | null }>("/fetch/page_says", { source, file });
  await firstPageSays(quack, source, reading, p, site!.total, site!.pages);
  const later: number[] = []; // all of them from the first page, so that they start together
  if (p.page === 1) for (let n = 2; n <= Math.min(site!.pages, site!.ceiling); n++) later.push(n);
  // Where its homes are: a home record places most of them at once. For the rest one task is asked, which looks up every
  // address still unplaced when it runs, this page's and any other's, so that many pages landing together make few requests.
  // If that fails the page has still been read: its homes are there, and the task below asks for the places.
  await placeByRecords(quack).catch((error: unknown) => log("fetch.place", { source, outcome: "error", "error.type": reason(error) }, "WARN"));
  const lost = await quack.rows<{ asked: string }>("/fetch/lost", { url: p.url });
  const locate: Task[] = lost.length ? [{ task: `locate|${createHash("md5").update(JSON.stringify(lost)).digest("hex")}`, source: "census", area: reading, label: "where some of the homes are", detail: {}, place: p.page }] : [];
  await ask([...later.length ? await laterPages(quack, source, p, later) : [], ...locate]);
}

// A home's own page, for a site whose lists leave out what the page says (bathrooms, size, where it is): saved as it came, then
// read into `details`. Asked for only for the homes a search shows, never for a whole city.
type Detail = { url: string };
export const detailTasks = async (quack: Quack, urls: string[]): Promise<Task[]> => (urls.length ? await quack.rows<{ source: string; url: string }>("/fetch/details_due", { urls }) : [])
  .map(({ source, url }, place) => ({ task: `detail|${url}`, source, area: null, label: "the shown homes' own pages", detail: { url } satisfies Detail, place }));
async function detail(quack: Quack, source: string, { url }: Detail) {
  const [answer] = await quack.rows<{ file: string; status: number; retry_after: string | null; challenge: boolean }>("/fetch/page", { source, url, city: "", state: "", kind: "detail" });
  const { file, status, retry_after, challenge } = answer!;
  if (status === 401 || status === 403 || status === 429 || challenge) throw new Refused(challenge ? "it asked for proof of a browser" : status, refusedUntil(retry_after));
  if (status === 404 || status === 410) return; // the home has gone from the site since its list was read: the list's word stands
  if (status !== 200) throw new Error(`the site answered ${status}`);
  const [landed] = await quack.rows<{ plans: number; placed: number }>("/fetch/land_details", { source, url, file });
  log("fetch.detail", { source, plans: landed!.plans, placed: landed!.placed });
  // A page that says neither where the building is nor what homes it has was not read: the site changed it, or the reader has a fault.
  if (!landed!.plans && !landed!.placed) throw new Error("its page gave neither a floor plan nor a place");
}

// The home records of one ZIP code: one small file, kept as published, then transformed.
export async function zip(quack: Quack, zip_code: string, from = RECORDS, folder = "data/records") {
  const file = `${folder}/zip=${zip_code}.parquet`;
  try {
    await quack.rows("/fetch/records", { from: `${from}/zip=${zip_code}.parquet`, file });
  } catch (error) {
    if (/HTTP 404/.test(message(error))) return; // some ZIP codes are only post office boxes: no homes, so no file
    throw error;
  }
  await quack.rows("/fetch/land_records", { zip_code, file });
}

// Where the addresses are that nobody has placed yet, in one request. Each address is taken by one task only: taking is
// one step at a time, and what is taken stands in geocodes without a time until its answer replaces it.
type Turn = { last: Promise<unknown>; waiting?: Promise<unknown> };
const TURNS = new WeakMap<Quack, Turn>(); // whoever writes to geocodes takes a turn, so that no address is filed twice
function inTurn<T>(quack: Quack, write: () => Promise<T>): Promise<T> {
  if (!TURNS.has(quack)) TURNS.set(quack, { last: Promise.resolve() });
  const turn = TURNS.get(quack)!, mine = turn.last.then(write);
  turn.last = mine.catch(() => undefined);
  return mine;
}
// It places every address there is, so the pages that land while one is waiting for its turn share it.
function placeByRecords(quack: Quack): Promise<unknown> {
  const waiting = TURNS.get(quack)?.waiting;
  if (waiting) return waiting;
  const mine = inTurn(quack, () => { TURNS.get(quack)!.waiting = undefined; return quack.rows("/fetch/place_by_records", {}); });
  TURNS.get(quack)!.waiting = mine;
  return mine;
}
async function locate(quack: Quack, checksum: string) {
  const file = `data/addresses/${checksum.replace(/[^0-9a-f]/g, "")}.csv`; // only this name goes on a command line
  const taken = (await inTurn(quack, () => quack.rows<{ asked: string }>("/fetch/take", { file, most: ADDRESSES_AT_ONCE }))).map((address) => address.asked);
  const tidy = () => rm(join(quack.root, file), { force: true }); // curl's own line removes it too, unless it was stopped half way
  if (!taken.length) return tidy(); // another task has them all
  const began = performance.now();
  let outcome = "ok";
  try { await quack.rows("/fetch/locate", { file }); } catch (error) { outcome = "error"; throw error; } finally {
    // for whoever looks after the server: how long the Census Bureau takes for how many addresses
    log("fetch.place", { source: "census", outcome, addresses: taken.length, ms: Math.round(performance.now() - began) });
    await tidy();
    await quack.rows(outcome === "ok" ? "/fetch/give_back" : "/fetch/no_answer", { asked: taken });
  }
}

// One sitemap file of a site, saved as it came. An index leads to the files it names, each a task of its own; a file of pages for
// ZIP codes says which town the site files each under (site_towns), which is what its address for a ZIP code is then made with.
type Sitemap = { url: string; is_index: boolean };
const sitemapTask = (source: string, at: Sitemap): Task => ({ task: `sitemap|${at.url}`, source, area: null, label: "the site's own list of its pages", detail: at, place: 0 });
async function sitemap(quack: Quack, source: string, at: Sitemap, ask: (tasks: Task[]) => Promise<void>) {
  const [saved] = await quack.rows<{ file: string; status: number; retry_after: string | null }>("/fetch/sitemap", { source, url: at.url });
  const { file, status, retry_after } = saved!;
  if (status === 401 || status === 403 || status === 429) throw new Refused(status, refusedUntil(retry_after));
  if (status === 404 || status === 410) return; // the site has no such file any more: what was read from it before stands
  if (status !== 200) throw new Error(`the site answered ${status}`);
  if (at.is_index) return ask((await quack.rows<{ url: string }>("/fetch/sitemap_names", { source, file })).map(({ url }) => sitemapTask(source, { url, is_index: false })));
  const [landed] = await quack.rows<{ towns: number }>("/fetch/land_towns", { source, url: at.url, file });
  log("fetch.towns", { source, towns: landed!.towns });
}
// The sitemaps to start from. Asked for when the server starts and four times a day: a file read within the day is left alone.
export const townSitemaps = async (quack: Quack): Promise<Task[]> =>
  (await quack.rows<Sitemap & { source: string }>("/fetch/town_sitemaps", {})).map(({ source, ...at }) => sitemapTask(source, at));

export const fetchWith = (quack: Quack): Work => async ({ task, source, area, detail: detail_ }, ask) => {
  const [what, name] = task.split("|") as [string, string];
  if (what === "sitemap") return sitemap(quack, source, detail_ as Sitemap, ask);
  if (what === "page") return page(quack, source, area!, detail_ as Page, ask);
  if (what === "detail") return detail(quack, source, detail_ as Detail);
  if (what === "zip") return zip(quack, name);
  if (what === "locate") return locate(quack, name);
  throw new Error(`nothing knows how to fetch ${task}`);
};

// Carries on with whatever a stopped server left unfinished: db/carry_on.sql has put it back in the list.
export function liveRunner(quack: Quack): Runner {
  const runner = taskRunner(quack, fetchWith(quack));
  runner.start();
  // No search waits for these: until they have landed a ZIP code is asked for under our own town for it, as it was before.
  const towns = () => void townSitemaps(quack).then(runner.ask).catch((error: unknown) => log("fetch.towns", { outcome: "error", "error.type": reason(error) }, "WARN"));
  towns();
  setInterval(towns, 6 * 3600_000).unref();
  return runner;
}
