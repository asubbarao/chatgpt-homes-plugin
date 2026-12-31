// The view ChatGPT draws in the chat: a list with a map, a comparison, and in full screen the map beside the list or one home.
import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { Area } from "../src/areas.js";
import type { Coverage, Home, OnMap, SearchResult, Told, Update, Wants } from "../src/homes.js";
import type { Box, MapPlace } from "../src/places.js";
import type { Step } from "../src/walk.js";
import { TYPICAL_RATE } from "../src/loan.js";
import * as words from "../src/words.js";
import { areaRow, areasSay } from "./areas.js";
import { covered, kept, type Kept } from "./host.js";
import { similar, type Search } from "./like.js";
import { button, dot, el, hidden, icon, iconOf, label, onLetters, wide, type Child } from "./dom.js";
import { around, corners, HomesMap, type Rest } from "./map.js";
import { ago, forget, nameOf, past, placeIn, placeName, remember, SIDES, titleOf, turned, type Question, type Side } from "./searches.js";

type Asked = Partial<Wants>;
type Input = Asked & { home_ids?: string[]; search?: Search; areas?: string[]; tags?: string[]; looking_to?: "rent" | "buy" };
// One list of homes and how far along it is. `like` names the home that the list was made to resemble. Each list keeps its own
// copy of a home, because the marks on it answer what that list was searched for. `beside`: the homes there that nobody is selling
// or letting, drawn on the large map with the list for as long as `withBeside`.
type Listing = { ids: string[]; total: number | null; known: number; loading: string[]; sites: Coverage["sites"]; failed: string[]; short: string | null;
  done: boolean; next: number | null; further?: () => void; asked?: Question; round?: number; most?: number; rest?: OnMap; restFor?: string; broken: boolean;
  best: string[]; first: Set<string>; touched?: boolean; like?: string; homes: Map<string, Home>; versions: Map<string, string>; beside?: Listing;
  withBeside?: boolean };
type Drop = { ask: string; homes: number; wants?: Asked }; // wants: the search again without that ask
type Need = { ask: string; must_have: boolean; wants?: Asked };
type Extra = { on_map?: OnMap; told?: Record<string, Told>; near?: { latitude?: number; longitude?: number } | null; needs?: Need[]; homes?: Home[];
  versions?: Record<string, string>; box?: Box | null; if_you_drop?: Drop[]; walks?: Record<string, Step[]>; areas?: Area[]; tags?: string[] };

const LIMIT = 12, TRIES = 3, MOST = 200; // MOST: how long a list may grow, as the server has it
const LAYERS: Record<string, string> = { train_station: "Trains", park: "Parks", grocery: "Groceries", school: "Schools", college: "Colleges",
  hospital: "Hospitals" };
const NEARBY_FIRST = ["train_station", "park", "grocery", "school", "pharmacy", "library", "hospital", "bus_stop"];
const listing = (more: Partial<Listing> = {}): Listing =>
  ({ ids: [], total: null, known: 0, loading: [], sites: [], failed: [], short: null, done: true, next: null, broken: false, best: [], first: new Set(),
  homes: new Map(), versions: new Map(), ...more });

const app = new App({ name: "homes", version: "0.2.0" }, { availableDisplayModes: ["inline", "fullscreen"] });
const view = document.getElementById("view")!, live = document.getElementById("live")!;

let input: Input = {}, shown: "waiting" | "areas" | "list" | "compare" | "problem" = "waiting";
let main = listing({ done: false }), like: Listing | null = null;
// The choice of areas ChatGPT drew, what was asked of them, and the one that is looked at or whose homes are listed.
let areas: Area[] = [], areasAsk: Input = {}, area: Area | null = null;
type Undo = { ask: string; search: Search; wants: Asked } | null;
let needs: Need[] = [], undo: Undo = null; // what was asked, and the last thing given up
let sortBy = "best";
let drops: Drop[] = [], gaveUp: string[] = [], box: Box | null = null, trouble = "";
let all = false;                    // the card shows every home, not only the first few
let full = false, hostFull = false; // full: our map-and-list layout. hostFull: ChatGPT gave it the whole screen
let chosen: string | null = null, open = false;
let alive = true, host: McpUiHostContext = {};
const numbers = new Map<string, number>(), detailed = new Map<string, Home["nearby"]>(), walks = new Map<string, Step[]>(), told = new Map<string, Told>();
const learn = (from: Extra) => { for (const [id, steps] of Object.entries(from.walks ?? {})) walks.set(id, steps);
  for (const [url, more] of Object.entries(from.told ?? {})) told.set(url, more); };
let comparison: { ids: string[]; homes: Home[] | null; failed: boolean } | null = null; // the saved homes side by side, in full screen
// The homes ChatGPT was asked to pick from, until another is saved. The view closes with that, and ChatGPT reads what it says only afterwards.
let toPick: Home[] = [];
// What stands for a home on screen: its number in the list, or a letter in a comparison ChatGPT drew, so that no home gets two numbers.
// None for a home that is only on the map beside the list: it has no row.
const tag = (id: string) => (shown === "compare" ? words.letter(numbers.get(id)! - 1) : String(numbers.get(id) ?? ""));
const called = (id: string) => tag(id) || words.name(home(id)!);
// The homes the person saved with the heart, in the order they did.
const picked = new Set<string>(), layers = new Set<string>();

const current = () => like ?? main;
// A home as the list on screen judged it, else as the person's own search did, else as the latest "More like this" that found it did.
const alikes: Listing[] = [];
const home = (id: string) => (like?.homes.get(id) ?? main.homes.get(id) ?? main.beside?.homes.get(id) ?? alikes.find((l) => l.homes.has(id))?.homes.get(id));
const get = (ids: string[]) => ids.flatMap((id) => home(id) ?? []);
const asked = (): Asked => { const { home_ids: _, search: __, areas: ___, tags: ____, looking_to: _____, ...rest } = input; return rest; };
// The search the homes came from, so that the server can find them again if it has slept since.
const from = () => { const { marker: _, ...search } = input.search ?? {}; return input.search && { search }; };
const where = (s: Search | undefined = input.search) => (s?.city ? s.city : s?.zip_code ? s.zip_code : s?.zip_codes?.length
  ? words.count(s.zip_codes.length, "ZIP code") : "");
const narrow = () => innerWidth < 560;

// ---- data

function hold(to: Listing, found: Home[], said: Record<string, string> = {}) {
  for (const h of found) if (h.home_id !== to.like) { // a home is not like itself
    to.homes.set(h.home_id, h);
    to.versions.set(h.home_id, said[h.home_id] ?? "");
  }
}
// A home keeps its place and its number once it is on screen; new ones join below.
function join(to: Listing, order: string[]) {
  to.best = order;
  for (const id of order) if (to.homes.has(id)) {
    if (to !== main.beside && !numbers.has(id)) numbers.set(id, Math.max(0, ...numbers.values()) + 1);
    if (!to.ids.includes(id)) to.ids.push(id);
  }
  if (!to.first.size) to.first = new Set(to.ids);
  if (before && to === main) to.ids.sort((a, b) => numbers.get(a)! - numbers.get(b)!); // a list drawn again lands in another order
}
// The first homes were put in order before all was known of them: a yard, a distance. Once everything is in, the ones that fit better go
// before the others, and those that fit alike stay as ChatGPT chose them. Not under the hand of somebody who already uses the list.
function settle(l: Listing) {
  if (l.touched) return;
  const short = (id: string) => { const open = (l.homes.get(id)?.criteria ?? []).filter((c) => c.result !== "met"); return open.filter((c) => c.must_have)
    .length * 100 + open.length; };
  const first = l.ids.filter((id) => l.first.has(id)).toSorted((a, b) => short(a) - short(b));
  l.ids = [...first, ...l.ids.filter((id) => !l.first.has(id))];
}
for (const used of ["pointerdown", "keydown", "wheel"]) addEventListener(used, () => { current().touched = true; }, { capture: true, passive: true });
// What sorting again would change: how many homes that came after the first ones fit better than one above them. When only
// the first ones changed places, as when a rent or a distance came in, it says that instead. Null: nothing would change.
function better(l: Listing): string | null {
  const rank = new Map(l.best.map((id, i) => [id, i])), at = (id: string) => rank.get(id) ?? Infinity;
  let worst = -1, moved = false, late = 0;
  for (const id of l.ids) {
    if (at(id) < worst) { moved = true; if (!l.first.has(id)) late++; }
    worst = Math.max(worst, at(id));
  }
  return !moved ? null : late ? `${words.count(late, "better match", "better matches")} below` : "the best order has changed";
}
// The orders a person can choose. Each home keeps its number: it is the home's name in the chat, not its rank.
type Order = { key: string; text: string; of: (h: Home) => number | null };
function orders(l: Listing): Order[] {
  const near = l === main && nearName(), kinds = l === main ? [...new Set((input.nearby ?? []).map((n) => n.kind as string))] : [];
  return [
    ...(picked.size ? [{ key: "saved", text: "Saved first", of: (h: Home) => (picked.has(h.home_id) ? 0 : 1) }] : []),
    { key: "price", text: "Lowest price", of: (h) => h.price_usd },
      { key: "size", text: "Largest", of: (h) => (h.sqft === null ? null : -(h.sqft_max ?? h.sqft)) },
    ...(near ? [{ key: "near", text: `Nearest to ${near}`, of: (h: Home) => h.miles_away }] : []),
    ...kinds.map((kind) => ({ key: kind, text: `Nearest ${(words.KIND[kind] ?? kind).toLowerCase()}`,
      of: (h: Home) => { const all = h.nearby.filter((n) => n.kind === kind).map((n) => n.miles); return all.length ? Math.min(...all) : null; } })),
  ];
}
function inOrder(l: Listing): string[] {
  const order = orders(l).find((o) => o.key === sortBy);
  if (!order) return l.ids;
  const value = (id: string) => { const h = l.homes.get(id); return (h && order.of(h)) ?? Infinity; };
  return l.ids.toSorted((a, b) => { const x = value(a), y = value(b); return x === y ? 0 : x - y; });
}
// Another site lists the same place better: that listing takes over the row, the number and whatever the person had chosen.
function swap(to: Listing, replaced: Record<string, string>) {
  for (const [was, now] of Object.entries(replaced)) if (to.ids.includes(was) && to.homes.has(now)) {
    if (!numbers.has(now) && numbers.has(was)) numbers.set(now, numbers.get(was)!);
    if (to.first.has(was)) to.first.add(now);
    to.ids = to.ids.flatMap((id) => (id !== was ? id : to.ids.includes(now) ? [] : now));
    if (picked.delete(was)) picked.add(now);
    if (chosen === was) { chosen = now; if (open) void lookCloser(now); }
    if (comparison?.ids.includes(was)) comparison = { ...comparison, ids: comparison.ids.map((id) => (id === was ? now : id)) };
  }
}
function progress(to: Listing, from: Pick<Update, "total_matches" | "known_matches" | "still_loading" | "could_not_read" | "coverage"
  | "next_round">, done: boolean) {
  Object.assign(to, { total: from.total_matches, known: from.known_matches, loading: from.still_loading, failed: from.could_not_read,
    sites: from.coverage.sites, short: from.coverage.partial ? from.coverage.summary : null, next: from.next_round, done });
}
class Refused extends Error {} // the server answered, and why it found nothing to do, in words for the person where it has them
// What arrives is drawn with new buttons in the place of the old ones, and a browser clicks only what was both pressed and let go. So what
// arrives while a press is down waits until its click is through: a second at most, as not every press is seen to end (a menu takes it).
let press: Promise<void> | null = null, letGo = () => {};
addEventListener("pointerdown", () => {
  letGo();
  const mine = press = new Promise((ended) => { letGo = () => { if (press === mine) press = null; ended(); }; });
  setTimeout(letGo, 1000);
}, true);
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, () => { setTimeout(letGo); }, true);
const noPress = async () => { while (press) await press; };

async function call<T>(name: string, args: Record<string, unknown>): Promise<{ data: T; extra: Extra }> {
  const result = await app.callServerTool({ name, arguments: args }).finally(noPress);
  if (result.isError || !result.structuredContent) throw new Refused((result._meta as { said?: string } | undefined)?.said ?? "");
  const extra = (result._meta ?? {}) as Extra;
  learn(extra);
  return { data: result.structuredContent as T, extra };
}
// ChatGPT is sent only what is known of each home; the view gets them in full.
async function searchHomes(search: Omit<Search, "marker">, wants: Asked, limit = LIMIT) {
  const { data, extra } = await call<SearchResult>("search_homes", { ...search, ...wants, limit });
  return { data: { ...data, homes: extra.homes! }, extra };
}
const wanted = (l: Listing) => l === main || l === like || l === main.beside; // still on screen, or a tap away
const pause = (ms: number) => new Promise((resume) => setTimeout(resume, ms));

// Each call is answered when something new has landed, so calling again at once is not polling. A call that is cut off on the
// way (a phone that slept, a proxy that gave up waiting) is made again; the marker makes sure nothing is missed.
async function fillIn(to: Listing, search: Search, wants: Asked, round = 1) {
  let marker = search.marker ?? 0;
  Object.assign(to, { done: false, broken: false, round });
  for (let failures = 0, heard = false; alive && !to.done && wanted(to);) {
    try {
      const { data, extra } = await call<Update>(
        "homes_updates", { ...wants, limit: (to.most = Math.min(MOST, Math.max(LIMIT, to.most ?? 0, Math.min(25, to.ids.length)))), round,
        search: { ...search, marker }, shown: Object.fromEntries(to.ids.map((id) => [id, to.versions.get(id) ?? ""])) });
      if (!alive || !wanted(to)) return; // left while this was on its way: its homes would take numbers from the list now on screen
      failures = 0; heard = true;
      marker = data.marker;
      hold(to, data.homes, extra.versions);
      swap(to, data.replaced);
      join(to, data.order);
      if (data.done && round === 1) settle(to);
      openAgain();
      progress(to, data, data.done);
      draw();
    } catch (error) {
      // Some chat apps never answer a view's calls. When not one was answered, more tries only keep the person waiting.
      const deaf = !heard && (error as { code?: unknown }).code === "REQUEST_TIMEOUT";
      if (deaf || ++failures >= TRIES) { Object.assign(to, { done: true, broken: true, loading: [] }); draw(); return; }
      await pause(1000 * 3 ** failures);
    }
  }
  offer(to, { ...search, marker }, wants);
  if (alive) { draw(); live.textContent = to === main.beside ? besideSays() : headline(to); void tell(); }
}
// The sites have more pages than were read: the person may ask for the next ones, and the list goes on as before.
function offer(to: Listing, search: Search, wants: Asked) {
  const { marker: _, ...place } = search;
  to.asked = { search: place, wants };
  to.further = () => { if (to.next !== null && to.done) { void fillIn(to, search, wants, to.next); draw(); } };
}

// The next best of the homes that fit, below the ones on the list.
const unlisted = (l: Listing) => (l.done && !l.broken && l.asked && l.total !== null && l.ids.length < MOST ? Math.max(0, l.total - l.ids.length) : 0);
function showMore(l: Listing) {
  if (!unlisted(l)) return;
  l.most = Math.min(MOST, (l.most ?? l.ids.length) + LIMIT); all = true; // counted down the ranking, which need not hold ChatGPT's own choice
  void fillIn(l, l.asked!.search, l.asked!.wants, l.round);
  draw();
}
const moreButton = (l: Listing) => { const left = unlisted(l); return left > 0
  && el("div", "acts", keyed(
  "next", button("sec", () => showMore(l), `Show ${Math.min(LIMIT, left)} more`, hidden(` of the ${words.count(left, "home")} not on the list`)))); };

// Where all the others that fit are, for the map: asked for once a list is done, and again when it holds other homes.
async function loadRest() {
  const l = current(), key = JSON.stringify([l.total, l.ids.toSorted()]);
  if (shown !== "list" || key === l.restFor || !unlisted(l)) return;
  l.restFor = key;
  try {
    const { extra } = await call<object>("homes_on_map", { ...l.asked!.wants, search: l.asked!.search, shown: l.ids });
    if (key !== l.restFor) return;
    l.rest = extra.on_map;
  } catch { return; } // the list is whole without it
  if (alive && current() === l) { draw(); void tell(); }
}
// the same list as long as nothing changed, so that the map need not group them again
const spotsLeft = new WeakMap<OnMap, { listed: number; spots: Rest[] }>();
function restOf(l: Listing): Rest[] {
  if (!l.rest || l.total === null || l.total <= l.ids.length) return NONE;
  const held = spotsLeft.get(l.rest);
  if (held?.listed === l.ids.length) return held.spots;
  const spots = l.rest.spots.flatMap((s) => { const ids = s.ids.filter((id) => !l.homes.has(id)), homes = s.homes - s.ids.length + ids.length;
    return homes > 0 ? [{ ...s, ids, homes }] : []; });
  spotsLeft.set(l.rest, { listed: l.ids.length, spots });
  return spots;
}
const NONE: Rest[] = [];
// Homes pressed on the map that were not on the list: they join it, and one alone is opened.
async function bring(ids: string[]) {
  const l = current(), some = ids.filter((id) => !l.homes.has(id)).slice(0, LIMIT);
  // the list took it in meanwhile
  if (!some.length && ids.length === 1) { chosen = ids[0]!; open = true; draw(); void lookCloser(chosen); void tell(); return; }
  if (!some.length || !l.asked) return;
  try {
    const { extra } = await call("home_details", { ...l.asked.wants, search: l.asked.search, home_ids: some });
    if (current() !== l) return;
    const got = extra.homes ?? [];
    for (const h of got) detailed.set(h.home_id, h.nearby);
    hold(l, got, extra.versions);
    join(l, [...l.best, ...got.map((h) => h.home_id)]);
    if (got.length === 1) { chosen = got[0]!.home_id; open = true; looked.add(chosen); }
    draw();
    if (got.length > 1) view.querySelector(`[data-home="${CSS.escape(got[0]!.home_id)}"]`)?.scrollIntoView({ block: "start" });
    live.textContent = `${words.count(got.length, "home")} added to the list`;
    void tell();
  } catch { trouble = "Those homes could not be loaded. Tap again to try."; draw(); }
}
// When far more fit than anybody reads through, one more thing to ask for, with how many homes it leaves. Nothing is left out until it is pressed.
const MANY = 24;
function narrower(l: Listing): Child {
  if (l !== main || !l.done || !l.rest?.narrower.length || (l.total ?? 0) <= MANY || !l.asked) return null;
  return el("div", "needs", el("p", "s", "One more wish leaves fewer:"), ...l.rest.narrower.map((n) =>
    keyed(`only ${n.ask}`, button("need", () => void enter({ search: l.asked!.search, wants: n.wants }, false, circle),
      `${words.asked(n.ask)}: ${words.number(n.homes)}`, hidden(" homes")))));
}

// What ChatGPT should know is on screen, so that "the second one" means the same home to both. Each call replaces the last.
function tell() {
  if (shown === "areas") return app.updateModelContext({ content: [{ type: "text", text: areasSay(areas, area) }] }).catch(() => undefined);
  const line = (h: Home) => `${tag(h.home_id) ? `${tag(h.home_id)}.` : "-"} ${words.name(h)} (${h.home_id}), ${[words.price(h), h.price_note].filter(Boolean)
    .join(", ")}, ${words.facts(h)}`;
  const list = current(), weighed = comparison ? comparison.homes ?? [] : toPick.length ? toPick : get([...picked].slice(-4)), text = [
    area ? `In the view the person asked for the homes in ${words.areaName(area)}, out of the areas you showed.` : "",
    shown === "list" && list.ids.length > 1 ? "To compare some of these, call compare_homes with their ids; do not search the web." : "",
    input !== own && input.search
      ? `The search on screen was made in the view and takes the place of yours. As search_homes takes it: ${JSON.stringify(
      { ...from()?.search, ...asked() })}` : "",
    gaveUp.length ? `In the view the person gave up: ${gaveUp.join("; ")}. Leave ${gaveUp.length > 1 ? "them" : "it"} out of any later search.` : "",
    `${list.like ? `The person asked the view for homes like ${words.name(home(list.like)!)}. ` : ""}On screen now, by the ${shown === "compare" ? "letter"
      : "number"} the person sees: ${list.total === null ? "" : `${words.fitting(list.known, list.total, list.done)}.`}${list.done
      && list.short ? ` This is not everything there is, so tell the person: ${list.short}` : ""}`,
    ...get(inOrder(list)).map(line),
    list === main && list.rest?.narrower.length && (list.total ?? 0) > MANY
      ? `Every one that fits is on the large map, also those not on the list. If they want fewer: ${list.rest.narrower.map(
      (n) => `${n.ask} leaves ${n.homes}`).join("; ")}.` : "",
    list === main && main.withBeside && main.beside?.ids.length
      ? "On the map beside them, homes that are not for sale or for rent as far as anyone knows:" : "",
    ...(list === main && main.withBeside ? get(main.beside?.ids ?? []).map(line) : []),
    open && chosen ? `They are looking at home ${called(chosen)}.` : "",
    comparison ? `They are looking at these side by side: ${words.list(get(comparison.ids).map((h) => called(h.home_id)))}.` : picked.size
      ? `They saved these homes with the heart: ${get([...picked]).map((h) => `${called(h.home_id)} (${h.home_id})`).join(", ")}.` : "",
    weighed.length > 1 ? "What is on file about the homes they choose between; what is not said is not known:" : "",
    ...(weighed.length > 1 ? weighed.map((h) => `${line(h)}. ${words.onFile(h).join(", ") || "Nothing more"}`) : []),
  ].filter(Boolean).join("\n");
  return app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => undefined);
}
async function say(text: string) {
  await tell();
  if (full) close();
  await app.sendMessage({ role: "user", content: [{ type: "text", text }] })
    .catch(() => { trouble = `ChatGPT did not take the message. You can type it: ${text}`; draw(); });
}

const looked = new Set<string>(); // homes whose listing was asked for all it says
async function lookCloser(id: string) {
  if (looked.has(id)) return;
  looked.add(id);
  try {
    const { extra } = await call("home_details", { ...asked(), ...from(), home_ids: [id] });
    for (const h of extra.homes ?? []) detailed.set(h.home_id, h.nearby);
  } catch { looked.delete(id); return; }
  if (open && chosen === id) draw();
}

// The saved homes side by side, the last four of them, drawn here: a chat message sent from a view does not always make ChatGPT call a tool.
// Homes found by "More like this" were checked against other asks, so then all of them are asked for again against the person's own.
async function compareTicked() {
  const ids = [...picked].slice(-4), held = get(ids);
  const alike = !like && ids.every((id) => main.homes.has(id)), mine = { ids, homes: alike ? held : null as Home[] | null, failed: false };
  comparison = mine; toPick = []; open = false; chosen = null;
  draw();
  void tell();
  if (alike) return;
  try {
    const { extra } = await call("home_details", { ...asked(), ...from(), home_ids: ids });
    if ((extra.homes?.length ?? 0) < 2) throw new Error("home_details");
    mine.homes = extra.homes!;
  } catch { mine.failed = true; }
  if (comparison !== mine) return;
  draw();
  void tell(); // now with what was read
}

// Nothing fits: search again without one ask, here, for the reason compareTicked gives.
async function giveUp(drop: Drop) {
  if (!drop.wants || !input.search) return void say(`Search again without “${drop.ask}”`);
  const { marker: _, ...search } = input.search;
  gaveUp.push(drop.ask);
  undo = { ask: drop.ask, search, wants: asked() };
  await searchOn(search, drop.wants);
}
// Where there is no form to say in why a search was turned down, the list says it.
async function searchOn(search: Search, wants: Asked) {
  const refused = await searchAgain(search, wants);
  if (refused) { trouble = refused; draw(); live.textContent = refused; }
}
// Returns why there is nothing to search, where the place is not known.
async function searchAgain(search: Search, wants: Asked): Promise<string | undefined> {
  const mine = listing({ done: false });
  input = { search, ...wants };
  main = mine; toPick = []; drops = []; needs = []; trouble = "";
  draw();
  live.textContent = headline(mine);
  try {
    const { data, extra } = await searchHomes(search, wants);
    if (main !== mine) return undefined;
    if (input.near && extra.near) input = { ...input, near: { ...input.near, ...extra.near } };
    drops = extra.if_you_drop ?? []; needs = extra.needs ?? [];
    hold(mine, data.homes);
    join(mine, data.homes.map((h) => h.home_id));
    progress(mine, data, !data.still_loading.length);
    draw();
    if (mine.ids.length) note({ search, wants });
    if (data.still_loading.length) await fillIn(mine, { ...search, marker: data.marker }, wants);
    else { offer(mine, { ...search, marker: data.marker }, wants); draw(); live.textContent = headline(mine); void tell(); }
  } catch (error) {
    if (main !== mine) return undefined;
    Object.assign(mine, { done: true, broken: true });
    if (error instanceof Refused && error.message) return error.message;
    draw();
  }
  return undefined;
}

// ---- one search after another

// A search the person left, as it was: going back to it asks for nothing again.
type Visit = { input: Input; main: Listing; box: Box | null; needs: Need[]; drops: Drop[]; gaveUp: string[]; undo: Undo; numbers: [string, number][];
  picked: string[]; sortBy: string; all: boolean };
const visits = new Map<string, Visit>();
let own: Input = input;                                  // the search as ChatGPT made it
let came: (Question & { title: string }) | null = null;  // the search the one on screen was started from
const question = (): Question | null => { const search = from()?.search; return search ? { search, wants: asked() } : null; };
const note = (q: Question, title = titleOf(q.search)) => remember({ ...q, title, about: asking(q.wants), at: Date.now() });

// Another search in this view, or one from before. Each has homes numbered from 1 and its own saved ones. When the place is
// not known the search before is put back, and what the server said is returned.
const sides = new Map<Side, Question>(); // the same search for each kind of home, as the person left it
async function enter(q: Question, turning = false, inside: Circle | null = null): Promise<string | undefined> {
  const now = question(), left = shown === "list" && now && main.ids.length > 0 ? { ...now, title: titleOf(now.search) } : null;
  if (left) visits.set(nameOf(left), { input, main, box, needs, drops, gaveUp, undo, numbers: [...numbers], picked: [...picked], sortBy, all });
  const put = (v: Visit) => {
    ({ input, main, box, needs, drops, gaveUp, undo, sortBy, all } = v);
    numbers.clear(); picked.clear();
    for (const [id, n] of v.numbers) numbers.set(id, n);
    for (const id of v.picked) picked.add(id);
  };
  const inArea = area;
  toPick = []; like = null; comparison = null; chosen = null; open = false; reopen = null; area = null; form = null; trouble = ""; last = null; listScroll = 0;
  if (!turning) circle = inside;
  drawn = "another"; // the list of another search is another page
  const cameBefore = came, been = visits.get(nameOf(q));
  if (turning) area = inArea; else { came = left; sides.clear(); }
  if (been) {
    put(been);
    note(q);
    draw(); void tell();
    if (!main.done && input.search) await fillIn(main, { ...input.search, marker: 0 }, asked());
    return undefined;
  }
  numbers.clear(); picked.clear();
  shown = "list"; box = null; gaveUp = []; undo = null; sortBy = "best"; all = false;
  const refused = await searchAgain(q.search, q.wants);
  if (refused && left) { put(visits.get(nameOf(left))!); came = cameBefore; }
  return refused;
}

// ---- near a place

// The homes around one place the person pressed on the map or wrote down. base: the search they pressed it in, which is what they go back to.
type Place = { label: string; latitude?: number; longitude?: number; address?: string };
type Circle = { base: Question };
let circle: Circle | null = null;
const MILES = [0.25, 0.5, 1, 2, 3, 5, 10];
// Everything asked before still holds, and what they were near to before as well. `instead`: that place itself, at another distance.
async function goAround(place: Place, miles = 1, instead = false): Promise<string | undefined> {
  const now = question();
  if (!now) return undefined;
  const before = circle, base = before?.base ?? now, { near, also_near = [], ...rest } = base.wants,
    others = [...(near && !instead ? [near] : []), ...also_near].slice(0, 3);
  // Around a place is wherever it lies: a list of ZIP codes would cut the circle off, so the city of the home nearest to it is searched instead.
  const away = (h: Home) =>
    (h.latitude === null || place.latitude === undefined ? Infinity
    : Math.hypot(h.latitude - place.latitude, (h.longitude! - place.longitude!) * Math.cos((place.latitude * Math.PI) / 180)));
  const { zip_code, zip_codes, ...search } = base.search, by = zip_code || zip_codes?.length ? [...main.homes.values()].filter((h) => h.city && h.state)
    .sort((a, b) => away(a) - away(b))[0] : undefined;
  const refused = await enter(
    { search: by ? { ...search, city: by.city!, state: by.state! } : base.search,
    wants: { ...rest, near: { ...place, max_miles: miles }, ...(others.length ? { also_near: others } : {}) } }, false, { base });
  if (refused) circle = before;
  draw();
  return refused;
}
const leaveCircle = () => { const to = circle?.base; if (to) { void enter(to); came = null; draw(); } };
// Which place the homes are around, how far, and the way out. For a place ChatGPT was told of, the distance can be changed the same way.
function circleBar(): Child {
  const n = input.near, name = nearName();
  if (!n || !name || n.max_miles === undefined || like || (!circle && !full)) return null;
  const { label: _, max_miles: miles, max_minutes: __, by: ___, ...at } = n, select = keyed("miles", el("select"));
  for (const m of [...new Set([...MILES, miles])].sort((a, b) => a - b)) { const o = el("option", "", `${m} mi`); o.value = String(m);
    o.selected = m === miles; select.append(o); }
  select.addEventListener("change", () => void goAround({ ...at, label: name }, Number(select.value), !circle));
  return el("div", "circle", el("span", "", "Within"), label(select, `How far from ${name}`), el("span", "grow", "of ", el("strong", "", name)), circle
    && keyed("out", label(button("round bare", leaveCircle, icon("close", 18)), `Leave ${name} and go back to the whole list`)));
}
// Nothing inside the circle: the next two distances, a tap each.
function further(): Child {
  const n = input.near, name = nearName(), miles = n?.max_miles;
  if (!n || !name || miles === undefined || like || (!circle && !full)) return null;
  const { label: _, max_miles: __, max_minutes: ___, by: ____, ...at } = n, wider = MILES.filter((m) => m > miles).slice(0, 2);
  return wider.length > 0 && el(
    "div", "acts", ...wider.map((m) => label(button("sec", () => void goAround({ ...at, label: name }, m, !circle), `Look within ${m} mi`),
    `Look within ${m} mi of ${name}`)));
}
// Written down: a place the map has by that name, or else an address.
const seeker = el("input");
seeker.dataset.key = "seek";
let hits: MapPlace[] = [], noHit = "";
Object.assign(seeker, { type: "text", placeholder: "Work, school, any address", autocomplete: "off", enterKeyHint: "search" });
seeker.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) void seek(); });
async function seek() {
  const text = seeker.value.trim(), s = input.search;
  if (text.length < 2) return seeker.focus();
  hits = []; noHit = "";
  if (!/^\d+\s/.test(text)) {
    try { hits = ((await call<object>("map_places", { box: map.bounds(), kinds: [], called: text })).extra as { places?: MapPlace[] }).places ?? []; } catch {
      /* then it may be an address */ }
    if (hits.length === 1) return toPlace(hits[0]!);
    if (hits.length) return draw();
  }
  const address = !text.includes(",") && s?.city ? `${text}, ${s.city}, ${s.state}` : text;
  unfolded.delete("layers"); seeker.value = "";
  if (await goAround({ label: text, address: address.padEnd(5) })) {
    seeker.value = text; noHit = "No place or address of that name was found here. Write a street address with its city.";
    unfolded.add("layers"); draw();
  }
}
function toPlace(p: MapPlace) {
  hits = []; noHit = ""; seeker.value = ""; unfolded.delete("layers");
  void goAround({ label: p.name ?? `this ${(words.KIND[p.kind] ?? p.kind.replaceAll("_", " ")).toLowerCase()}`, latitude: p.latitude, longitude: p.longitude },
    input.near?.max_miles !== undefined && circle ? input.near.max_miles : 1);
}
// From the chat: the large map with the places people most often want to live near on it, and the box to write one in.
function nearMode() {
  if (layers.size < 2) for (const kind of ["school", "train_station", "park", "grocery"]) layers.add(kind);
  unfolded.add("layers");
  if (full) { draw(); void loadPlaces(); } else look(null);
}
const nearButton = () => input.search && !circle && !like && keyed("near", button("need", nearMode, icon("place", 14), "Near a place"));

// Of a whole city, every page and every record would have to be read before one home can be said to be not for sale (Houston did not
// answer within a minute). So those are looked for around the homes on the list: in the ZIP codes of its first ones.
const AROUND = 3;
function other(now: Question, side: Side): Question {
  const { search, wants } = turned(now, side), listed = [...sides.values()].find((q) => q.search.looking_to !== "off_market")?.search ?? search;
  if (side !== "off_market") return { search: { ...search, zip_codes: listed.zip_codes }, wants };
  const zips = [...new Set(get(inOrder(main)).flatMap((h) => h.zip_code ?? []))].slice(0, AROUND);
  return { search: { ...search, ...(search.city && !search.zip_code && !search.zip_codes?.length && zips.length ? { zip_codes: zips } : {}) }, wants };
}
function turnTo(side: Side) {
  const now = question();
  if (!now || now.search.looking_to === side) return;
  const was = SIDES.find(([s]) => s === now.search.looking_to)?.[0], to = sides.get(side) ?? other(now, side);
  if (was) sides.set(was, now);
  void enter(to, true).then((refused) => { if (refused) { trouble = refused; draw(); } });
}
// The homes there that nobody is selling, on the large map with the ones on the list: hollow, so that no one takes them for an offer.
// They have no row there, so they take no number: a list of their own gives them one.
const canBeside = () => !like && shown === "list" && ["buy", "rent"].includes(input.search?.looking_to ?? "");
async function toggleBeside() {
  const list = main, now = question();
  if (!now) return;
  list.withBeside = !list.withBeside;
  if (!list.withBeside || list.beside) { draw(); void tell(); return; }
  const mine = list.beside = listing({ done: false }), { search, wants } = other(now, "off_market");
  draw();
  live.textContent = besideSays();
  try {
    const { data } = await searchHomes(search, wants, 25);
    if (wanted(mine)) {
      hold(mine, data.homes);
      join(mine, data.homes.map((h) => h.home_id));
      progress(mine, data, !data.still_loading.length);
      draw();
      if (data.still_loading.length) await fillIn(mine, { ...search, marker: data.marker }, wants); else { live.textContent = besideSays(); void tell(); }
    }
  } catch { Object.assign(mine, { done: true, broken: true }); }
  // asked for again at the next tap
  if (!mine.done || mine.broken) { list.beside = undefined; if (mine.broken) trouble = "Homes that are not for sale could not be loaded. Tap again to try.";
    list.withBeside = false; }
  draw();
}
function besideSays() {
  const b = main.beside, n = b?.ids.length ?? 0;
  return !n ? b?.done ? "No home on record there that is not for sale fits what you asked for." : "Looking for homes that are not for sale"
    : `${words.count(n, "home that is", "homes that are")} not for sale ${n === 1 ? "is" : "are"} on the map too, as ${n === 1 ? "a hollow mark"
    : "hollow marks"}${b!.total !== null && b!.total > n ? `, of ${words.number(b!.total)} on record that may fit` : ""}.`;
}
const besideLine = () => main.withBeside && canBeside()
  && el("p", "s beside-says", !main.beside?.done && icon("spin", 16, "spin"), el("span", "", besideSays()), (main.beside?.ids.length ?? 0) > 0
  && keyed("beside list", button("quiet likethis", () => turnTo("off_market"), "List them")));
// At the end of a long list, the way on to the homes there that are not for sale. The short card in the chat has the switch in sight.
const elsewhere = () => full && canBeside() && main.done && el("div", "elsewhere", el("p", "", "Curious about homes that are not for sale?"),
  el("p", "s", "Homes on record in the same place, with what they last sold for where that is known."),
  el("div", "acts", keyed("elsewhere", button("sec", () => turnTo("off_market"), "Show homes not for sale"))));

// For sale, for rent, or not for sale: a tap shows the other homes there with the same wishes, and a tap back the list as it was.
function kindSwitch(): Child {
  const now = question();
  if (!now || like) return null;
  const node = label(el("div", "kinds", ...SIDES.map(([side, text]) => {
    const on = now.search.looking_to === side, b = keyed(`kind ${side}`, button(`kind${on ? " on" : ""}`, () => turnTo(side), text));
    b.setAttribute("aria-pressed", String(on));
    return b;
  })), "Which homes to show");
  node.setAttribute("role", "group");
  return node;
}

// A new search: where, for which kind of home, up to how much. Whatever else they have in mind is written in their own words, and
// ChatGPT makes that search. It is one element for as long as it is open, so that nothing typed is lost when homes land.
let form: HTMLElement | null = null;
const closeForm = () => { form = null; draw(); };
function openForm(said = "", from: { place?: string } = {}) {
  const search = input.search, { must_have: must = {}, near: _, also_near: __far, sort: __, ...wishes } = asked();
  const { min_price_usd: ___, max_price_usd: ____, min_bedrooms: _____, max_bedrooms: ______, street: _______, ...rest } = must;
  const keepable: Asked = { ...wishes, ...(Object.keys(rest).length ? { must_have: rest } : {}) },
    also = words.list([...asks(keepable), ...(wishes.nice_to_have?.features ?? []).map((f) => f.replaceAll("_", " "))]);
  const field = (text: string, node: HTMLElement) => { const l = el("label", "field", el("span", "", text)); l.append(node); return l; };
  const text = (key: string, value: string, hint: string, mode = "text") => { const i = keyed(key, el("input")); i.type = "text"; i.inputMode = mode;
    i.value = value; i.placeholder = hint; i.autocomplete = "off";
    i.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) go(); }); return i; };
  const place = text("place", from.place ?? placeName(search), "Boise, ID"), price = text("price", "", "Any", "numeric"),
    other = text("other", "", "a yard, near a train, quiet street"), beds = keyed("beds", el("select"));
  for (const n of [0, 1, 2, 3, 4, 5]) { const o = el("option", "", n ? `${n} or more` : "Any"); o.value = String(n); beds.append(o); }
  let side: Side = SIDES.find(([s]) => s === search?.looking_to)?.[0] ?? "buy";
  const kinds = SIDES.map(([s, says]) => keyed(s, button("kind", () => { side = s; press(); }, says)));
  const press = () => { kinds.forEach((k, i) => { const on = SIDES[i]![0] === side; k.classList.toggle("on", on); k.setAttribute("aria-pressed", String(on));
    }); priced.hidden = side === "off_market"; };
  const same = el("input"); same.type = "checkbox";
  const problem = el("p", "warn", icon("warn"), el("span", "", said || "Write the city and its state, such as Boise, ID, or a ZIP code."));
  problem.setAttribute("role", "alert"); problem.hidden = !said;
  const go = () => {
    const at = placeIn(place.value, search?.state), most = side === "off_market" ? 0
      : Number(price.value.replace(/[^\d.]/g, "")) * (/k\s*$/i.test(price.value) ? 1000 : /m\s*$/i.test(price.value) ? 1_000_000 : 1),
      least = Number(beds.value);
    if (!at) { problem.lastElementChild!.textContent = "Write the city and its state, such as Boise, ID, or a ZIP code."; problem.hidden = false;
      place.focus(); return; }
    const wants: Asked = { ...(same.checked ? keepable : {}), must_have: { ...(same.checked ? rest : {}), ...(most > 0 ? { max_price_usd: most } : {}),
      ...(least ? { min_bedrooms: least } : {}) } };
    if (other.value.trim()) { form = null; draw();
      return void say(`Find homes ${{ buy: "to buy", rent: "to rent", off_market: "that are not for sale" }[side]} in ${placeName(at)}${asking(wants)
      ? `, ${asking(wants)}` : ""}. Also: ${other.value.trim()}`); }
    void enter({ search: { ...at, looking_to: side }, wants }).then((refused) => { if (refused) openForm(refused, { place: place.value }); });
  };
  const priced = field("Up to, in dollars", price);
  const here = question(), before = past().filter((p) => !here || nameOf(p) !== nameOf(here));
  form = el("div", "newsearch",
    keyed("new", button("quiet back", closeForm, icon("back"), "This list")),
    el("h2", "", "New search"), problem,
    label(el("div", "kinds", ...kinds), "Which homes to show"),
    el("div", "fields", field("City and state, or ZIP code", place), priced, field("Bedrooms", beds)),
    also && el("label", "keepit", same, el("span", "", `Keep the rest of what you asked for: ${also}`)),
    field("Anything else, in your own words", other), el("p", "s", "With something written here, ChatGPT makes the search."),
    el("div", "acts", button("pri", go, "Search")),
    before.length > 0 && el("h2", "", "Go back to a search"),
    before.length > 0 && el("ul", "pasts",
      ...before.map((p) => el("li", "",
      keyed(`past ${nameOf(p)}`, button("pastone", () => void enter(p).then((refused) => { if (refused) openForm(refused); }), el("strong", "", p.title),
      el("span", "s", [p.about, ago(p.at)].filter(Boolean).join(", "))))))),
    before.length > 0 && button("quiet likethis", () => { forget(); openForm(); }, "Clear these"));
  press();
  form.querySelector(".kinds")!.setAttribute("role", "group");
  draw();
}

// The homes in one of the areas, here, with everything the person said they need in a home; and the way back to the areas.
function homesIn(a: Area, looking_to: "rent" | "buy") {
  const { areas: _, tags: __, looking_to: ___, ...wants } = areasAsk;
  area = a; shown = "list"; all = false; gaveUp = []; undo = null; like = null; comparison = null; chosen = null; open = false; box = around(corners(a.parts));
  numbers.clear(); picked.clear(); sides.clear(); toPick = [];
  void searchOn({ state: a.state, looking_to, ...(a.zip_code && a.kind !== "city" ? { zip_code: a.zip_code } : { city: a.name }) }, wants);
}
function toAreas() {
  last = null; shown = "areas"; input = areasAsk; main = listing({ done: false }); like = null; comparison = null; chosen = null; open = false; box = null;
  draw(); void tell();
}
const backToAreas = () => areas.length > 0
  && keyed("areas", button("quiet back", toAreas, icon("back"), areas.length > 1 ? `All ${areas.length} areas` : "The area"));

// Kept with the chat app after each change, where it offers that, so that a reloaded view is the one the person left.
let saved = "", saving: ReturnType<typeof setTimeout> | undefined, before: Kept | null = null, reopen: string | null = null;
function keep() {
  const can = app.getHostCapabilities()?.viewState;
  if (!can || can.readOnly || shown !== "list" || areas.length) return;
  const { home_ids: _, ...now } = input;
  const state: Kept = { v: 1, numbers: [...numbers].sort((a, b) => a[1] - b[1]).map(([id]) => id), picked: [...picked], layers: [...layers], all, open: reopen
    ?? (open && !like ? chosen : null), gaveUp, asked: input === own ? null : now };
  const text = JSON.stringify(state);
  if (text === saved || text.length * 3 > can.maxBytes) return;
  saved = text;
  clearTimeout(saving);
  saving = setTimeout(() => void app.setViewState(state).catch(() => { saved = ""; }), 400);
}
function restore(from: Kept) {
  before = from;
  from.numbers.forEach((id, i) => numbers.set(id, i + 1)); // “the second one” goes on meaning the same home
  from.picked.forEach((id) => picked.add(id));
  layers.clear(); from.layers.forEach((kind) => layers.add(kind));
  all = from.all; gaveUp = from.gaveUp; reopen = hostFull ? from.open : null;
}
// The home that was open is opened again once it has landed, unless the person has gone somewhere else since.
function openAgain() {
  if (!reopen || !home(reopen)) return;
  if (hostFull && !open && !like && !comparison) { chosen = reopen; open = true; void lookCloser(reopen); }
  reopen = null;
}

// Homes like one of them: same kind and size, about the same price, close by. The new ones take the next numbers.
async function moreLike(h: Home) {
  const { search, wants } = similar(h, asked());
  const mine = listing({ like: h.home_id, done: false });
  alikes.unshift(mine);
  like = mine; toPick = []; open = false; chosen = null; comparison = null;
  draw();
  try {
    const { data } = await searchHomes(search, wants);
    if (like !== mine) return;
    hold(mine, data.homes);
    join(mine, data.homes.map((o) => o.home_id));
    progress(mine, data, !data.still_loading.length);
    draw();
    if (mine.ids.length) note({ search, wants }, `Like ${words.name(h)}`);
    if (data.still_loading.length) await fillIn(mine, { ...search, marker: data.marker }, wants);
    else { offer(mine, { ...search, marker: data.marker }, wants); draw(); void tell(); }
  } catch { if (like === mine) { Object.assign(mine, { done: true, broken: true }); draw(); } }
}

// ---- the map

const map = new HomesMap({
  place: toPlace, rest: (ids) => void bring(ids), larger: () => look(null),
  pick: (id) => { const a = shown === "areas" && areas.find((o) => o.id === id); if (a) toArea(a);
    else if (full) { chosen = id; open = true; draw(); void lookCloser(id); void tell(); } else look(id); },
  over: (id) => { lightRow(id); peek(id); }, moved: () => void loadPlaces(), link: (url) => void app.openLink({ url }),
});
let places: MapPlace[] = [], placesFor = "", tooWide = false;
async function loadPlaces() {
  const at = map.bounds(), kinds = [...layers], key = JSON.stringify([kinds, input.nearby, ...Object.values(at).map((n) => n.toFixed(3))]);
  if (key === placesFor || shown === "waiting") return;
  placesFor = key; tooWide = at.north - at.south > 0.6 || at.east - at.west > 0.96; // as src/places.ts has it
  try {
    const { extra } = kinds.length ? await call<object>("map_places", { box: at, kinds, ...(input.nearby ? { nearby: input.nearby } : {}) }) : { extra: {} };
    if (key !== placesFor) return;
    places = (extra as { places?: MapPlace[] }).places ?? [];
  } catch { if (key === placesFor) placesFor = ""; return; }
  drawMarks();
}
// The place asked to be near, when ChatGPT gave where it is: one given as an address alone is not drawn.
const nearName = () => input.near?.label ?? input.near?.address;
const nearSpot = () => { const n = input.near; return n && n.latitude !== undefined && n.longitude !== undefined
  ? { label: n.label ?? n.address ?? "", latitude: n.latitude, longitude: n.longitude } : null; };
function drawMarks() {
  const ids = inOrder(current()).slice(0, full || all ? undefined : first());
  const anchor = like?.like && home(like.like);
  if (open || !full) map.peek(null);
  map.show({
    chosen: shown === "areas" ? area?.id ?? null : chosen, spot: nearSpot() && !like ? nearSpot() : anchor && anchor.latitude !== null
      ? { label: words.name(anchor), latitude: anchor.latitude, longitude: anchor.longitude! } : null,
    pins: get([...ids, ...(full && main.withBeside && canBeside() ? main.beside?.ids ?? [] : [])]).filter((h) => h.latitude !== null && h.longitude !== null)
      .map((h) => ({ id: h.home_id, number: tag(h.home_id), price: words.pinPrice(h), saved: picked.has(h.home_id),
      hollow: Boolean(main.beside?.homes.has(h.home_id)), name: words.name(h), latitude: h.latitude!, longitude: h.longitude! })),
    places: places.filter((p) => layers.has(p.kind)), walk: outside(), rest: shown === "list" && !(full && open) ? restOf(current()) : NONE, reach: like ? null
      : input.near?.max_miles ?? null,
    areas: (shown === "areas" ? areas : area ? [area] : [])
      .map((a) => ({ id: a.id, name: words.areaPlace(a), label: shown === "areas" ? words.areaName(a) : null, latitude: a.latitude,
      longitude: a.longitude, parts: a.parts })),
  });
}
// A press on the map puts away what lies over it.
map.element.addEventListener("pointerdown", () => { unfolded.delete("layers"); const over = view.querySelector<HTMLDetailsElement>("details.layers");
  if (over) over.open = false; });
// The home under the pointer, in a few words beside its mark: enough to know whether to open it.
function peek(id: string | null) {
  const h = id && full && !(open && chosen === id) && shown !== "areas" ? home(id) : undefined;
  map.peek(h ? h.home_id : null, h
    && el("div", "peek", photo(h, "glance"), el("div", "", el("p", "price", words.amount(h), words.per(h) && el("span", "per", words.per(h))),
    el("p", "s", words.name(h)), el("p", "s", [facts(h), h.status === "not_listed" && words.sold(h)].filter(Boolean).join(". ")))));
}
// The home that is open in full screen, with what is outside its door: drawn around it on the map as it is told beside it.
function outside() {
  const h = full && open && chosen ? home(chosen) : undefined, steps = h && walks.get(h.home_id);
  return h && h.latitude !== null && steps?.length
    ? { from: { latitude: h.latitude, longitude: h.longitude! }, steps: steps.map((s) => ({ ...s, name: s.name ?? words.KIND[s.kind] ?? s.kind })) } : null;
}
let fitted = "", fittedPage = "";
function fitMap() {
  const ids = inOrder(current()).slice(0, full || all ? undefined : first()), also = full && main.withBeside && canBeside() ? main.beside?.ids ?? [] : [],
    spots = get([...ids, ...also]).filter((h) => h.latitude !== null).map((h) => ({ latitude: h.latitude!, longitude: h.longitude! }));
  const anchor = like?.like ? home(like.like) : null;
  const near = nearSpot();
  if (near && !like && circle && input.near?.max_miles) spots.push(...corners([{ ...near, miles: input.near.max_miles }]));
    else if (spots.length && near && !like) spots.push(near);
  if (anchor && anchor.latitude !== null) spots.push({ latitude: anchor.latitude, longitude: anchor.longitude! });
  if (shown === "areas") for (const a of areas) spots.push(...corners(a.parts));
  // The circle counts too: an empty one that grows has as many spots as before.
  const page = JSON.stringify([full, like?.like, shown, circle && [near, input.near?.max_miles]]), other = page !== fittedPage,
    key = JSON.stringify([ids.toSorted(), also.length, spots.length, page]);
  if (key === fitted) return;
  fitted = key;
  fittedPage = page;
  map.fit(around(spots) ?? box, other); // another list, or another size: look at all of it, wherever the person had moved the map
}
const hasMap = () => shown === "areas" || box !== null || get(current().ids).some((h) => h.latitude !== null);

// ---- moving between the card and full screen

// In a large view a comparison ChatGPT made is drawn as one the person made: the table first, the map behind it.
const beside = () => { if (shown === "compare") comparison = { ids: [...main.ids], homes: get(main.ids), failed: false }; };
function look(id: string | null) {
  if (id) { if (!full) beside(); } else comparison = null;
  full = true; chosen = id; open = id !== null;
  if (id) void lookCloser(id);
  draw();
  void tell();
  app.requestDisplayMode({ mode: "fullscreen" }).then(async ({ mode }) => { await noPress(); hostFull = mode === "fullscreen"; draw(); })
    .catch(() => undefined);
}
function close() {
  if (hostFull) void app.requestDisplayMode({ mode: "inline" }).catch(() => undefined);
  full = hostFull = open = false; chosen = null; like = null; comparison = null;
  draw();
  void tell();
}

// ---- drawing

// ---- areas

const seenAreas = () => (full || all ? areas : areas.slice(0, first()));
// Pressed on the map: in the chat it opens the large map, there it brings the area's words into sight.
function toArea(a: Area) {
  area = a;
  if (!full) look(null); else { draw(); void tell(); }
  view.querySelector(`[data-area="${CSS.escape(a.id)}"]`)?.scrollIntoView({ block: "start" });
}
function areaRows(): Child[] {
  const same = words.shared(areas, (a) => words.nice(a, areasAsk)), care = words.shared(areas, (a) => words.know(a, areasAsk));
  return [
    same.length > 0 && el("p", "s", `${areas.length === 2 ? "Both" : `All ${areas.length}`}: ${words.list(same.map((t) => words.tag(t).toLowerCase()))}.`),
      care.length > 0 && el("p", "s",
      `Worth knowing about ${areas.length === 2 ? "both" : `all ${areas.length}`}: ${words.list(care.map((t) => words.tag(t).toLowerCase()))}.`),
    el("ol", "rows", ...seenAreas()
      .map((a) => areaRow(a, { all: areas, asked: areasAsk, leaveOut: [...same, ...care], on: full && a === area,
      door: doorstep(words.areaSteps(a), words.plenty(a) && `${words.capital(words.plenty(a))} within a mile.`), mark, keyed, open: () => toArea(a),
      homes: (to) => homesIn(a, to), ask: () => void say(`Which ZIP codes in ${words.areaName(a)} fit best?`) }))),
  ];
}
const areasHead = () => (areas.length === 1 ? words.areaName(areas[0]!) : `${areas.length} areas to look at`);
const AREAS_FROM = "Figures are typical of the area, not of one home. Distances are straight lines from where people live. The shaded ground is about as " +
  "large as the area, not its border. From US public data, © OpenStreetMap contributors and Overture Maps Foundation.";
function areasCard(): Child[] {
  const left = areas.length - seenAreas().length;
  return [mapBox("small"), el("div", "pad", el("h2", "", areasHead()), ...areaRows(), left > 0
    && el("div", "acts", keyed("more", button("sec", () => { all = true; draw(); }, `Show ${left} more`))), el("p", "s foot", AREAS_FROM))];
}
const areasSide = (): Child[] => [el("div", "sidehead", el("h2", "", areasHead())), el("div", "sidenotes", ...areaRows().slice(0, 2)), areaRows().at(-1),
  el("p", "s foot sidenotes", AREAS_FROM)];

const first = () => 3; // three homes with their walks fill a card in the chat
const mark = (result: words.Check["result"]) => el("span", `mark ${result}`, icon(result));
const photos = new Map<string, HTMLImageElement | null>(), unloaded = new Set<string>();
// The same picture element is used again on every draw, so a photo is fetched once and never blinks.
function photo(h: Home, slot: string) {
  const key = `${slot} ${h.home_id} ${h.photo_url}`;
  if (!photos.has(key)) {
    let made: HTMLImageElement | null = null;
    if (h.photo_url?.startsWith("https://")) {
      made = el("img", `photo ${slot}`);
      made.alt = `Photo of ${words.name(h)}`;
      made.addEventListener("error", async () => { await noPress(); photos.set(key, null); unloaded.add(h.home_id); made!.remove();
        if (open && chosen === h.home_id) draw(); });
      made.src = h.photo_url;
    }
    photos.set(key, made);
  }
  return photos.get(key);
}
// The photos of the open home in a row, to swipe through or step through with the buttons. The first is there at once; the others
// come with the rest of what its listing says, and one that does not load leaves the row.
const pictures = new Map<string, HTMLImageElement>(), swiped = new Map<string, number>();
function gallery(h: Home) {
  const lead = photo(h, "wide"), album = [...new Set(h.listed_on.flatMap((l) => told.get(l.url)?.photos ?? []))].filter((url) => url.startsWith("https://"));
  // A building's own page gives its first photo again at another address, so its photos then stand alone.
  const first = album.length && !album.includes(h.photo_url ?? "") ? null : lead, others = album.filter((url) => url !== h.photo_url),
    total = others.length + (first ? 1 : 0);
  if (total < 2) return lead ?? null;
  const strip = el("div", "strip", first, ...others.map((url, i) => {
    let made = pictures.get(url);
    if (!made) {
      made = el("img", "photo wide");
      Object.assign(made, { loading: "lazy", alt: `Photo ${total - others.length + i + 1} of ${words.name(h)}` });
      made.addEventListener("error", async () => { await noPress(); made!.remove(); if (!strip.querySelector("img")) strip.parentElement?.remove(); });
      made.src = url;
      pictures.set(url, made);
    }
    return made;
  }));
  label(strip, `Photos of ${words.name(h)}`).setAttribute("role", "group");
  strip.tabIndex = 0;
  strip.addEventListener("scroll", () => { if (strip.isConnected) swiped.set(h.home_id, strip.scrollLeft); }, { passive: true });
  const step = (by: 1 | -1) =>
    strip.scrollBy({ left: by * strip.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  requestAnimationFrame(() => { strip.scrollLeft = swiped.get(h.home_id) ?? 0; }); // the page is drawn again as homes land
  return el("div", "gallery", strip, el("span", "howmany", `${total} photos`),
    keyed("photo back", label(button("round", () => step(-1), icon("back", 20)), "Photo before")),
    keyed("photo next", label(button("round", () => step(1), icon("next", 20)), "Next photo")));
}
const checkLine = (c: words.Check, h: Home) =>
  el("span", "check", mark(c.result), el("span", "", hidden(`${words.SAID[c.result]}: `), words.said(c, h), c.result === "missed" && !c.must_have
  && el("span", "s", " (nice to have)")));
const num = (h: Home) => (tag(h.home_id) ? el("span", "num", hidden("Home "), tag(h.home_id)) : el("span", "num", icon("home", 14)));
const nameButton = (h: Home, go: () => void) => { const b = button("name", go, words.name(h)); b.dataset.key = `name ${h.home_id}`; return b; };
const money = (h: Home) => el("p", "price", words.amount(h), words.per(h) && el("span", "per", words.per(h)));
// What put the homes in this order, when that is what they would bring if let.
const yields = (h: Home) => input.sort === "highest_yield" && h.as_rental
  && el("p", "s", `About ${h.as_rental.yield_percent}% of the price a year if you let it, before costs`);
const facts = (h: Home) => words.facts(h).replace(/ sq ft/, "\u00a0sq\u00a0ft"); // a number and its unit stay on one line
const doubt = (h: Home) => { const text = words.doubtShort(h) || words.smallest(h); return text && el("p", "s", text); };
// A line from the door to a mile away, with the nearest place of each kind on it. The gaps grow with the distance, and the
// places keep their size and their order however narrow the line is.
const MARKS = [{ miles: 0.25, text: "¼ mi" }, { miles: 0.5, text: "½ mi" }, { miles: 1, text: "1 mi" }];
function doorstep(every: Pick<Step, "kind" | "name" | "miles">[] = [], told = words.outside(every), also: Child = null) {
  const steps = every.slice(0, narrow() || full ? 6 : 9);
  if (!steps.length) return null;
  const line = el("ul", "walk"),
    at = [...steps.map((s) =>
    ({ miles: s.miles, node: () => { const li = el("li", "", dot(s.kind), hidden(`${s.name ?? words.KIND[s.kind] ?? s.kind}, ${s.miles} mi`));
    li.title = `${s.name ?? words.KIND[s.kind] ?? s.kind}, ${s.miles} mi`; return li; } })),
    ...MARKS.map((m) => ({ miles: m.miles, node: () => { const li = el("li", "tickmark", m.text); li.setAttribute("aria-hidden", "true"); return li; } }))]
      .sort((a, b) => a.miles - b.miles);
  // Two distances side by side get room for their words, which stand on the middle of their marks: the last one's end at the line's end.
  const half = (text: string) => wide(text, 0.75) / (text === MARKS.at(-1)!.text ? 1 : 2);
  let from = 0, before = "";
  for (const { miles, node } of at) { const gap = el("li", "gap"), to = Math.sqrt(miles); gap.setAttribute("aria-hidden", "true");
    gap.style.flexGrow = String(Math.max(0.001, to - from)); const made = node(), next = made.className === "tickmark" ? made.textContent! : "";
    if (before && next) gap.style.minWidth = `${Math.ceil(half(before) + half(next) + 5)}px`; before = next; line.append(gap, made); from = to; }
  return el("div", "door", also ? el("div", "tools", el("p", "", told || ""), also) : told && el("p", "", told), line);
}
const RINGS = [["Around the corner", 0.15], ["Within a quarter mile", 0.25], ["Within half a mile", 0.5], ["Within a mile", 1]] as const;
const rings = (steps: Step[]) => RINGS.flatMap(([title, to], i) => {
  const inside = steps.filter((s) => s.miles <= to && (i === 0 || s.miles > RINGS[i - 1]![1]));
  return inside.length ? [el("section", "", el("h4", "", title),
    el("ul", "", ...inside.map((s) => el("li", "", dot(s.kind), el("span", "grow", s.name ?? words.KIND[s.kind] ?? s.kind),
    el("span", "s", words.miles(s.miles))))))] : [];
});
const under = (h: Home) => [h.building_name ? words.street(h) : null, h.status === "not_listed" ? words.sold(h) : null].filter(Boolean).join(". ");

// Said once everything has landed: until then its place may still be looked up.
const noPin = (h: Home, l: Listing) => l.done && h.latitude === null && hasMap() && el("p", "s", "Not on the map: its exact place is not known.");
const whyLine = (h: Home, list: Home[], l: Listing) => { const why = words.why(h, list, l === main ? nearName() : undefined); return why
  && el("p", "why", `${words.capital(why)}.`); };
function heart(h: Home, says?: string) {
  const on = picked.has(h.home_id),
    node = button(`heart${on ? " on" : ""}`,
    () => { toPick = []; if (!picked.delete(h.home_id)) picked.add(h.home_id);
    live.textContent = `${words.name(h)} ${picked.has(h.home_id) ? "saved" : "is no longer saved"}`; draw(); void tell(); }, icon("heart", 22));
  label(node, `${says ?? "Save"} ${words.name(h)}`).setAttribute("aria-pressed", String(on));
  return keyed(`save ${h.home_id}`, node);
}
const compareSaved = () => { const n = get([...picked]).length; return n > 1
  && keyed("compare", button("need saved", () => { if (!full) look(null); void compareTicked(); }, icon("heart", 14), n > 4 ? "Compare the last 4 saved"
  : `Compare ${n} saved`, n > 4 ? null : hidden(" homes"))); };
// A row and its pin light up together, so that nobody has to look for the number.
function lightRow(id: string | null) { for (const row of view.querySelectorAll<HTMLElement>("[data-home]")) row.classList.toggle(
  "lit", row.dataset.home === id); }
const over = <T extends HTMLElement>(h: Home, row: T) => {
  row.dataset.home = h.home_id;
  // A press anywhere on the row opens its home; the name is the button for it.
  row.addEventListener("click",
    (e) => { if (!(e.target as Element).closest("button, a") && !getSelection()?.toString()) row.querySelector<HTMLElement>(".name")!.click(); });
  row.addEventListener("pointerenter", () => map.light(h.home_id));
  row.addEventListener("pointerleave", () => map.light(null));
  return row;
};
const likeThis = (h: Home) => keyed(`like ${h.home_id}`, button("quiet likethis", () => void moreLike(h), "More like this", hidden(` ${words.name(h)}`)));
function cardRow(h: Home, leaveOut: string[], list: Home[]) {
  const { telling, all: every, text } = words.fit(h, leaveOut), picture = photo(h, "lead"), door = doorstep(walks.get(h.home_id), undefined, likeThis(h));
  return over(h, el("li", `row${picture ? " led" : ""}`, picture && el("div", "frame", picture), num(h),
    el("div", "about", money(h), doubt(h), yields(h), nameButton(h, () => look(h.home_id)), under(h) && el("p", "s", under(h)), el("p", "s", facts(h)),
      whyLine(h, list, current()), noPin(h, current()),
      text && el("div", "checks", el("span", every ? "fit met" : "fit", text), ...telling.map((c) => checkLine(c, h))), !door && likeThis(h)), heart(h), door));
}
function sideRow(h: Home, leaveOut: string[], list: Home[]) {
  const { telling, all: every, text } = words.fit(h, leaveOut), id = h.home_id, picture = photo(h, "lead");
  return over(h, el("li", `siderow${id === chosen ? " on" : ""}${picture ? " led" : ""}`, picture && el("div", "frame", picture), num(h),
    el("div", "about", money(h), doubt(h), yields(h), nameButton(h, () => { chosen = id; open = true; draw(); void lookCloser(id); void tell(); }),
      el("p", "s", facts(h)), whyLine(h, list, current()), noPin(h, current()),
      el("div", "checks", text && el("span", every ? "fit met" : "fit", text), ...telling.map((c) => checkLine(c, h)))),
    heart(h), el("div", "tools", el("p", "", words.outside(walks.get(id) ?? [])), likeThis(h))));
}
const newSearch = () => keyed("new", button("need", () => openForm(), icon("search", 14), "New search"));
// One line over the homes: their order, what was asked with a way to give each thing up, and another search. Word of better homes
// that landed below comes under it, and only then.
function controls(l: Listing): Child[] {
  const select = el("select"), late = l.done && sortBy === "best" ? better(l) : null, filters = l === main && input.search ? needs : [],
    opened = unfolded.has("filters");
  for (const [key, text] of [["best", input.sort === "lowest_price" ? "Cheapest fit first" : input.sort === "newest_built" ? "Newest fit first"
    : input.sort === "highest_yield" ? "Highest yield first" : "Best fit first"], ...orders(l)
    .map((o) => [o.key, o.text] as const)] as const) { const option = el("option", "", text); option.value = key; option.selected = key === sortBy;
    select.append(option); }
  select.addEventListener("change", () => { sortBy = select.value; draw(); void tell(); });
  const filter = keyed("filters", button(`need${opened ? " open" : ""}`, () => { if (!unfolded.delete("filters")) unfolded.add("filters"); draw(); },
    words.count(filters.length, "filter"), icon("down", 14, "turns")));
  filter.setAttribute("aria-expanded", String(opened));
  return [
    el("div", "controls", l.ids.length > 1 && keyed("sort", label(select, "Sort")),
      filters.length > 0 && filter, !full && nearButton(), input.search && newSearch()),
    filters.length > 0 && opened
      && el("div", "needs", el("p", "s", "What you asked for. Tap one to give it up."),
      ...filters.map((n) => n.wants
      && keyed(`need ${n.ask}`, label(button("need", () => void giveUp({ ask: n.ask, homes: 0, wants: n.wants }), words.asked(n.ask), icon("close", 14)),
      `${words.asked(n.ask)}: give it up and search again`)))),
    late && keyed("again", button(
      "late", () => { const rank = l.best.filter((id) => l.ids.includes(id)); l.ids = [...rank, ...l.ids.filter((id) => !rank.includes(id))]; draw();
      void tell(); l.first = new Set(l.ids); live.textContent = "Sorted, best fit first"; }, `Sort again: ${late}`)),
  ];
}

function headline(l: Listing) {
  const place = where(l === main ? input.search : undefined), anchor = l.like && home(l.like);
  if (anchor) return l.ids.length ? `${words.count(l.ids.length, "home")} like ${words.name(anchor)}` : l.done ? `No others like ${words.name(anchor)} nearby`
    : `Looking for homes like ${words.name(anchor)}`;
  if (!l.ids.length) return l.done ? "No homes to show" : `Looking for homes${place ? ` in ${place}` : ""}`;
  if (l.total === null) return words.count(l.ids.length, "home");
  return words.fitting(l.known, l.total, l.done);
}
function sitesLine(l: Listing) {
  if (l.done && !l.sites.length) return null;
  const read = l.sites.filter((s) => s.read > 0),
    listings = `${words.count(read.reduce((sum, s) => sum + s.read, 0), "listing")} read on ${words.count(read.length, "site")}`;
  const here = l.sites.filter((s) => !l.loading.some((text) => text.startsWith(s.name))), silent = here.filter((s) => words.silent(s, l.failed));
  const rows: Child[] = here.filter((s) => !silent.includes(s)).map((s) => el("span", "site", icon("met", 16), `${s.name}, ${words.number(s.read)} read`));
  const failed = silent.map((s) => el("span", "site", icon("warn", 16), `${s.name}, could not be read`)); // never folded away
  if (l.done) return sitesFold([icon("met", 16), listings], rows, failed); // stays, so that nothing below it jumps from under a finger
  const doing = (text: string) => (text.startsWith("where ") ? `Finding ${text}` : text.startsWith("the ") ? `Reading ${text}` : text);
  const now = [...new Set(l.loading.map((text) => doing(text.replace(/ \(\d+ pages?\)$/, ""))))];
  rows.push(...now.map((text) => el("span", "site", icon("spin", 16, "spin"), text, hidden(" still loading"))));
  return sitesFold([icon("spin", 16, "spin"), read.length ? `${listings} so far` : l.loading.length || l !== main || input.search?.looking_to !== "off_market"
    ? "Reading the listing sites" : "Making sure that no site lists them"], rows, failed);
}
// One line for all of the sites; each of them, and how far it is, is a tap away.
function sitesFold(says: Child[], rows: Child[], failed: Child[]) {
  return el("div", "sites s", rows.length ? folded("sites", el("div", "each", ...rows), el("span", "site", ...says, icon("down", 14, "turns"))) : failed.length
    ? null : el("span", "site", ...says), ...failed);
}
function putBack(): Child {
  const last = undo;
  return last && input.search && gaveUp.at(-1) === last.ask
    && keyed("undo", label(button("quiet likethis", () => { gaveUp.pop(); undo = null; void searchOn(last.search, last.wants); }, "Put it back"),
    `${words.asked(last.ask)}: put it back and search again`));
}
function notes(l: Listing, unsaid: string[]): Child[] {
  return [
    trouble && el("p", "warn", icon("warn"), el("span", "", trouble)),
    l === main && gaveUp.length > 0 && el("div", "s gaveup", el("span", "", `Searched without: ${words.list(gaveUp)}.`), putBack()),
    l === main && input.search?.looking_to === "off_market" && input.search.city && input.search.zip_codes?.length
      ? el("p", "s", `Around the homes you were looking at: ZIP code${input.search.zip_codes.length > 1 ? "s"
      : ""} ${words.list(input.search.zip_codes)}.`) : null,
    l.broken && !trouble && el("p", "warn", icon("warn"), el("span", "", "The rest could not be loaded here. Ask ChatGPT to search again for more.")),
    unsaid.length > 0 && el("p", "s", `No listing ${l.done ? "" : "so far "}says anything about: ${words.list(unsaid.map(words.inside))}.`),
  ];
}
// What the list rests on, under the homes: which sites failed, what was checked, and why there may be more.
function footnotes(l: Listing, unsaid: string[]): Child[] {
  const checked = words.checkedFor(get(l.ids), unsaid), unpriced = words.unpriced(get(l.ids)),
    failed = l.failed.map((text) => text.replace(/ \(\d+ pages?\)$/, ""));
  return [
    l.done && failed.length > 0 && el("p", "warn", icon("warn"), el("span", "", `Could not read ${words.list(failed)}. Homes found only there are missing.`)),
    unpriced && el("p", "s", unpriced),
    (full || all || l.ids.length <= first()) && moreButton(l), !full && narrower(l),
    l.done && l.next !== null && l.further && el("div", "acts", keyed("further", button("sec", l.further, "Look through more homes"))),
    el("div", "more s", checked && (l !== main || !needs.length) && folded("What was checked", `${words.capital(checked)}.`), l.done && l.short
      && folded("This is not every home there is", words.capital(l.short))),
    l === main && elsewhere(),
  ];
}
const unfolded = new Set<string>(); // stays open while more homes land and the page is drawn again
function folded(title: string, inside: string | HTMLElement, says: Child = title) {
  const node = el("details", "", keyed(`fold ${title}`, el("summary", "", says)), typeof inside === "string" ? el("p", "", inside) : inside);
  node.open = unfolded.has(title);
  node.addEventListener("toggle", () => { if (node.open) unfolded.add(title); else unfolded.delete(title); });
  return node;
}
const readOn = (list: Home[]) => { const days = [...new Set(list.map((h) => h.as_of))].sort(); return days.length ? `Read ${words.day(days.at(-1)!)}` : ""; };
const bones = (n: number) =>
  Array.from({ length: n },
  () => { const li = el("li", "row", el("span", "num bone"), el("div", "about", el("div", "bar wide"), el("div", "bar"), el("div", "bar long")));
  li.setAttribute("aria-hidden", "true"); return li; });

function card(): Child[] {
  const l = current(), list = get(inOrder(l)), visible = all ? list : list.slice(0, first()), left = list.length - visible.length, unsaid = words.unsaid(list);
  const best = l.total !== null && l.total > list.length && l.done ? `This list holds the ${list.length} best. ` : "";
  if (form) return [el("div", "pad", form)];
  return [
    hasMap() && mapBox("small"),
    el("div", "pad", backToMain() || backToAreas(), backToCame(), kindSwitch(), circleBar(),
      el("div", "head", el("h2", "", headline(l)), el("span", "s", l.done ? best + readOn(visible) : list.length ? "" : asking())),
      sitesLine(l), ...notes(l, unsaid), ...(list.length ? controls(l) : []),
      el("ol", "rows", ...visible.map((h) => cardRow(h, unsaid, list)), ...(l.done ? [] : bones(Math.max(0, Math.min(2, first() - visible.length))))),
      list.length > 0 && (left > 0 || !hasMap() || picked.size > 1) && el("div", "acts", compareSaved(), !hasMap() && openMap(),
        left > 0 && keyed("more", button("sec", () => { all = true; draw(); }, `Show ${left} more`))),
      ...footnotes(l, unsaid)),
  ];
}
const backToCame = () => { const again = like || circle ? null : came; return again
  && keyed("came", label(button("quiet back", () => void enter(again), icon("back"), again.title), `Back to the search before: ${again.title}`)); };
const backToMain = () => like && keyed("back", button("quiet back", () => { like = null; chosen = null; draw(); void tell(); }, icon("back"), "All homes"));
const openMap = () => keyed("map", button("pri", () => look(null), "Open map"));
const keyed = <T extends HTMLElement>(key: string, node: T) => { node.dataset.key = key; return node; };
function mapBox(size: "small" | "large") {
  const choices = size === "large" && el("div", "choices", ...layerNames().map(([kind, text]) => {
    const b = keyed(`layer ${kind}`,
      button(`layer${layers.has(kind) ? " on" : ""}`, () => { if (!layers.delete(kind)) layers.add(kind); draw(); void loadPlaces(); },
      icon(iconOf(kind), 16, `of ${iconOf(kind)}`), el("span", "grow", text), icon("met", 16, "tick")));
    b.setAttribute("aria-pressed", String(layers.has(kind)));
    return b;
  }), canBeside() && !open && besideButton());
  if (choices && input.search && shown === "list") choices.prepend(
    el("div", "seek", label(seeker, "A place to be near"), keyed("go", label(button("round", () => void seek(), icon("search", 18)), "Find it"))),
    ...hits.map((p, i) => keyed(`hit ${i}`, button("layer", () => toPlace(p), icon(iconOf(p.kind), 16, `of ${iconOf(p.kind)}`),
      el("span", "grow", p.name ?? ""), el("span", "s", words.KIND[p.kind] ?? p.kind.replaceAll("_", " "))))),
    el("p", "s wide", noHit || (hits.length ? "Or tap a place on the map." : tooWide ? "Zoom in to see places on the map, then tap one."
      : "Or tap a place on the map to see the homes around it.")));
  // The kinds that are on stand on the button in their colours, so that it also says what the marks are.
  const tools = choices && folded("layers", choices, el("span", "layerson", "Near a place", ...layerNames().filter(([kind]) => layers.has(kind))
    .map(([kind]) => icon(iconOf(kind), 16, `of ${iconOf(kind)}`)), icon("down", 14, "turns")));
  if (tools) { tools.classList.add("layers"); label(choices, "Show on the map").setAttribute("role", "group"); }
  return el("div", `mapbox ${size}${shown === "areas" ? " tall" : ""}`, map.element, tools, size === "small" && (shown === "areas" || get(main.ids).length > 0)
    && openMap(), size === "large" && el("div", "zoom",
    keyed("in", label(button("round", () => map.zoom(1), icon("plus", 20)), "Zoom in")),
      keyed("out", label(button("round", () => map.zoom(-1), icon("minus", 20)), "Zoom out"))));
}
function besideButton() {
  const b = keyed("beside", button(`layer hollow${main.withBeside ? " on" : ""}`, () => void toggleBeside(), icon("home", 16),
    el("span", "grow", "Homes not for sale"), icon("met", 16, "tick")));
  b.setAttribute("aria-pressed", String(Boolean(main.withBeside)));
  return b;
}
const layerNames = () => [...new Set([...(input.nearby ?? []).map((n) => n.kind as string), ...Object.keys(LAYERS)])].slice(0, 8)
  .map((kind) => [kind, layerName(kind)] as const);
// "High schools" when that is what was asked for: the map marks no others.
function layerName(kind: string) {
  const plain = LAYERS[kind] ?? words.KIND[kind] ?? kind, asked = (input.nearby ?? []).filter((n) => n.kind === kind);
  return asked.length === 1 && asked[0]!.detail ? `${words.capital(asked[0]!.detail)} ${plain.toLowerCase()}` : plain;
}

function nothing(): Child[] {
  if (form) return [el("div", "pad", form)];
  const place = where(), failed = words.unanswered(main.sites, main.failed);
  if (failed || main.broken) return [el("div", "pad", backToAreas(), backToCame(), kindSwitch(), el("h2", "", "No listings could be read"), ...notes(main, []),
    ...footnotes(main, []), el("div", "acts", button("pri", () => void say("Try that search again"), "Try again")))];
  // When not one home read would fit with one thing less, there is nothing to count, but giving something up is still the way on.
  const drop = (d: Drop, text: string) => label(button("sec", () => void giveUp(d), text), `Drop “${d.ask}”`), top = drops.length ? drops
    : needs.flatMap((n) => (n.wants ? [{ ask: n.ask, homes: 0, wants: n.wants }] : [])).slice(0, 4);
  return [el("div", "pad", backToAreas(), backToCame(), kindSwitch(), circleBar(),
    el("h2", "", `No home${place ? ` in ${place}` : ""} fits all of that`), further(),
    drops.length > 0 && el("p", "s", "Of the homes read, this many fit if you give up one thing."),
    el("ul", "drops", ...drops.slice(0, 4)
      .map((d) => el("li", "", el("strong", "", words.count(d.homes, "home")), el("span", "grow", `without “${d.ask}”`), drop(d, "Drop it")))),
    ...notes(main, []), ...footnotes(main, []), !drops.length
      && el("p", "s", top.length ? "Even with one thing less, none of the homes read so far would fit. Give one up, and the sites are asked again."
      : "Tell ChatGPT what matters least, or name another place."),
    !drops.length && top.length > 0 && el("div", "acts", ...top.map((d) => drop(d, `Drop “${d.ask}”`))), input.search && el("div", "acts", newSearch()))];
}

function side(): Child[] {
  const l = current(), list = get(inOrder(l)), unsaid = words.unsaid(list), back = backToMain();
  if (form) return [el("div", "pad", form)];
  if (l === main && l.done && !l.ids.length) return nothing();
  return [
    el("div", "sidehead", back || backToAreas(), backToCame(), kindSwitch(), el("h2", "", headline(l)), compareSaved()),
    el("div", "sidenotes", circleBar(), sitesLine(l), ...notes(l, unsaid), ...(list.length ? controls(l) : []), narrower(l), l === main && besideLine()),
      el("ol", "rows", ...list.map((h) => sideRow(h, unsaid, list)), ...(l.done ? [] : bones(1))), el("div", "sidenotes under", ...footnotes(l, unsaid)),
  ];
}
function go(l: Home["listed_on"][number] | string, className: string, text = typeof l === "string" ? l : `See it on ${words.SITES[l.source] ?? l.source}`) {
  const url = typeof l === "string" ? l : l.url;
  const a = el("a", className, text);
  a.href = url;
  a.addEventListener("click", (e) => { e.preventDefault(); void app.openLink({ url }); });
  return a;
}
// To the home before or after on the list, without going back to it.
function stepper(h: Home): Child {
  const ids = comparison ? comparison.ids : main.beside?.homes.has(h.home_id) ? main.beside.ids : inOrder(current()), at = ids.indexOf(h.home_id);
  if (at < 0 || ids.length < 2) return null;
  const to = (by: 1 | -1, says: string) => { const id = ids[at + by],
    b = keyed(`step ${by}`, label(button("round", () => { chosen = id!; draw(); void lookCloser(id!); void tell(); }, icon(by === 1 ? "next" : "back", 20)),
    says)); b.disabled = !id; return b; };
  return el("div", "stepper", el("span", "s", `${at + 1} of ${ids.length}`), to(-1, "Home before"), to(1, "Next home"));
}
// What the home costs by the month with a loan. The share paid down and the rate are the person's to change, and stay as they set them.
// The two fields are left alone while in use: a new one would not have what was picked out in it, what is half typed, or its open menu.
let typing: HTMLElement | null = null, owed = false; // owed: news was not drawn meanwhile
const loan = { down: 20, rate: TYPICAL_RATE.percent, own: false };
const DOWN = [3, 5, 10, 15, 20, 25, 30, 40, 50, 100];
function payment(h: Home): Child[] {
  const sum = words.byTheMonth(h, loan.down / 100, loan.rate);
  if (!sum) return [];
  const down = keyed("down", el("select")), rate = keyed("rate", el("input"));
  for (const n of DOWN) { const o = el("option", "", n === 100 ? "All of it" : `${n}%, ${words.usd(h.price_usd! * n / 100)}`); o.value = String(n);
    o.selected = n === loan.down; down.append(o); }
  down.addEventListener("change", () => { loan.down = Number(down.value); typing = null; void noPress().then(draw); });
  Object.assign(rate, { type: "number", min: "0", max: "25", step: "0.05", value: String(loan.rate), inputMode: "decimal" });
  rate.addEventListener("change", () => { const n = Number(rate.value); if (rate.value && n >= 0 && n <= 25) { loan.rate = n; loan.own = true; } typing = null;
    void noPress().then(draw); });
  for (const used of [down, rate]) {
    used.addEventListener("focus", () => { typing = used; });
    // Once the focus stands where it goes, which may be the other of the two.
    used.addEventListener("blur", () => { setTimeout(() => { if (typing !== used) return; typing = null; if (owed) void noPress().then(draw); }); });
  }
  const field = (text: string, node: HTMLElement) => { const l = el("label", "field", el("span", "", text)); l.append(node); return l; },
    missing = sum.parts.filter((p) => p.usd === null).map((p) => p.name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()));
  return [el("h3", "", "What it costs each month"),
    el("p", "monthly", el("strong", "", `${sum.whole ? "About" : "At least"} ${words.usd(sum.total)}`), " a month"),
    el("ul", "parts", ...sum.parts.map((p) => el("li", "", el("span", "grow", p.name), el("span", "", p.usd === null ? "Not known" : words.usd(p.usd))))),
    el("div", "fields", field("You pay down", down), loan.down < 100 && field("Loan rate, % a year", rate)),
    el("p", "s", `${words.usd(sum.cash)} in cash to buy, with 3% for the costs of buying. ${loan.down === 100 ? "" : `A 30-year fixed loan${loan.own ? ""
      : ` at ${TYPICAL_RATE.percent}%, the average of ${TYPICAL_RATE.as_of}`}. `}${h.sale?.tax_usd_year ? "The tax is this home's own; insurance is"
      : "Tax and insurance are"} what is typical there.${missing.length ? ` Not counted: ${words.list(missing)}.` : ""}`)];
}
function detail(h: Home): Child[] {
  const sheet = words.sheet(h, get(current().ids));
  const links = h.listed_on.filter((l) => l.url.startsWith("https://")), unknown = h.criteria.filter((c) => c.result === "not_known").map((c) => c.ask),
    wants = (input.nearby ?? []).map((n) => n.kind as string);
  // One place can answer two asks, "high school" and "school": it is listed once.
  const steps = walks.get(h.home_id) ?? [];
  const near = [...new Map((detailed.get(h.home_id) ?? h.nearby).filter((n) => !steps.some((s) => s.kind === n.kind))
    .map((n) => [`${n.kind} ${n.name} ${n.miles}`, n])).values()], rank = (kind: string) => { const at = [...wants, ...NEARBY_FIRST].indexOf(kind);
    return at < 0 ? 99 : at; };
  const prices = h.listed_on.filter((l) => l.price_usd !== null),
    more = links.flatMap((l) => { const says = told.get(l.url); return says ? [{ ...says, site: words.SITES[l.source] ?? l.source }] : []; });
  const days = more.find((m) => m.days_listed !== null), tour = more.find((m) => m.tour)?.tour,
    album = more.find((m) => (m.photos_there ?? 0) > Math.max(1, m.photos?.length ?? 0));
  return [el("div", "detail",
    el("div", "detailhead", keyed("back", button("quiet back", () => { open = false; draw(); void tell(); }, icon("back"), comparison ? "Comparison"
      : "All homes")), stepper(h)),
    gallery(h) ?? el("p", "s", unloaded.has(h.home_id) ? "The photo could not be loaded." : h.listed_on.length ? "The listing has no photo." : ""),
    el("div", "bigline", el("p", "big", words.amount(h), words.per(h) && el("span", "per", words.per(h))), heart(h)), h.price_note
      && el("p", "s", `${words.doubt(h)}. Ask before you count on it.`), words.smallest(h) && el("p", "s", `${words.smallest(h)}.`),
    el("h2", "", `${tag(h.home_id) && `${tag(h.home_id)}. `}${words.name(h)}`), el("p", "s", [h.building_name && words.street(h), h.city, h.state, h.zip_code]
      .filter(Boolean).join(", ")),
    el("p", "s", [facts(h), words.type(h)].filter(Boolean).join(", ")),
    days && (h.sale?.days_on_market ?? null) === null && el("p", "s", days.days_listed ? `On the market for ${words.count(days.days_listed, "day")}.`
      : "New on the market today."),
    new Set(prices.map((l) => `${l.price_usd} ${l.price_max_usd}`)).size > 1
      && el("p", "s", words.list(prices.map((l) => `${words.SITES[l.source] ?? l.source} says ${words.range(l.price_usd!, l.price_max_usd, words.usd)}`))),
    ...words.disagree(h).map((text) => el("p", "s", text)),
    el("div", "acts", links[0] && go(links[0], "pri", album && album.site === (words.SITES[links[0].source] ?? links[0].source)
      ? `See all ${album.photos_there} photos on ${album.site}` : undefined), tour && go(tour, "sec", "Take the virtual tour"), h.listed_on.length > 0
      && button("sec", () => void say(
      `Write a message asking about ${words.name(h)}${unknown.length ? `, covering what the listing leaves out: ${words.list(unknown)}` : ""}`),
      "Write a message"),
      button("sec", () => void moreLike(h), "More like this"), ...links.slice(1).map((l) => go(l, "sec"))),
    sheet.length > 0 && el("dl", "sheet",
      ...sheet.map((r) => el("div", "", el("dt", "s", r.name), el("dd", "", r.text, r.note && el("span", "s how", r.note))))),
    ...payment(h), words.letting(h) && el("h3", "", "If you let it"), words.letting(h) && el("p", "say", `${words.letting(h)}.`),
    steps.length > 0 && el("h3", "", "Outside the door"), steps.length > 0 && el("p", "lead", words.outside(steps)), steps.length > 0
      && el("div", "rings", ...rings(steps)),
    h.criteria.length > 0 && el("h3", "", "What you asked for"),
    el("ul", "facts", ...h.criteria.map(
      (c) => el("li", "", mark(c.result), el("span", "", hidden(`${words.SAID[c.result]}: `), words.asked(c.ask), !c.must_have && c.result !== "not_known"
      && el("span", "s", " (nice to have)"),
      el("span", "s how", c.result === "not_known" ? words.unsure(c, h) : c.detail ?? (words.away(c, h) ? `${words.away(c, h)} away` : "")))))),
    near.length > 0 && el("h3", "", steps.length ? "Further out" : "What’s nearby"),
    el("ul", "facts", ...near.sort((a, b) => rank(a.kind) - rank(b.kind)).slice(0, 8)
      .map((n) => el("li", "", icon(iconOf(n.kind)),
      el("span", "grow", n.name ?? words.KIND[n.kind] ?? n.kind, n.name && el("span", "s how", words.KIND[n.kind] ?? n.kind)),
      el("span", "", words.miles(n.miles))))),
    h.features.length > 0 && el("h3", "", "Also mentioned"), h.features.length > 0 && el("p", "s", h.features.slice(0, 16).join(", ")),
    el("p", "s foot", `Distances are straight lines, and travel times are estimates from them. ${h.listed_on.length
      ? `Listing read ${words.day(h.as_of)} on ${words.list(words.sites(h))}.`
      : `From public home records, read ${words.day(
      h.as_of)}.`} Home records: RealEstateDataset.com, CC BY-NC 4.0. Nearby places: © OpenStreetMap contributors, Overture Maps Foundation and US public ` +
      `data.`))];
}

function compareBeside(c: NonNullable<typeof comparison>): Child[] {
  const back = keyed("back", button("quiet back", () => { comparison = null; draw(); void tell(); }, icon("back"), shown === "compare" ? "On the map"
    : "All homes")), names = words.list(get(c.ids).map((h) => words.name(h)));
  return [el("div", "sidehead", back, el("h2", "", `${words.count(c.ids.length, "home")} side by side`)),
    ...(c.homes ? compare(c.homes) : c.failed
      ? [el("div", "pad", el("p", "warn", icon("warn"), el("span", "", "These homes could not be loaded side by side.")),
        el("div", "acts", keyed("again", button("pri", () => void compareTicked(), "Try again"))))]
      : [el("div", "pad", el("p", "s", `Checking ${names} against what you asked for`), el("ul", "rows", ...bones(4)))]),
    c.homes && el("div", "pad",
      el("div", "acts", keyed("choose", button("pri", () => { toPick = c.homes!; void say(`Which would you pick for me, and why: ${names}?`); },
        "Ask ChatGPT to pick"))))];
}
function compare(list: Home[]): Child[] {
  const text = (v: string | null) => v ?? "Not known";
  type Best = [string, (number | null)[]]; // what the lowest of these is called
  const miles = (said: string) => { const found = /([\d.]+)\u00a0mi$/.exec(said) ?? /^About (\d+) min /.exec(said); return found ? Number(found[1]) : null; };
  // Only like with like: a building's range, a doubtful rent or a sale price beside a rent has no lowest.
  const plain = list.every((h) => h.price_usd !== null && !h.price_note && (h.price_max_usd ?? h.price_usd) === h.price_usd
    && h.price_kind === list[0]!.price_kind);
  type Row = { best?: Best; label: string; cells: { text: string; result?: words.Check["result"] }[] };
  // What a buyer weighs beside the asking price. A line that none of them can fill is left out.
  const figure = (label: string, of: (h: Home) => number | null, say: (n: number) => string, called = "", sign = 1): Row[] => {
    const found = list.map(of);
    return found.some((n) => n !== null)
      ? [{ label, cells: found.map((n) => ({ text: n === null ? "Not known" : say(n) })),
      ...(called ? { best: [called, found.map((n) => (n === null ? null : n * sign))] as Best } : {}) }] : [];
  };
  const sale = list.every((h) => h.status === "for_sale") ? [
    ...figure("Price per sq ft", (h) => (plain && h.price_usd && h.sqft ? Math.round(h.price_usd / h.sqft) : null), words.usd, "Lowest"),
    // Said only where it matters: that homes on a list can still be bought goes without saying.
    ...(list.some((h) => h.sale?.sale_status && h.sale.sale_status !== "active")
      ? [{ label: "Status", cells: list.map((h) => ({ text: h.sale?.sale_status ? words.capital(h.sale.sale_status) : "Not known" })) }] : []),
    ...figure("On the market", (h) => h.sale?.days_on_market ?? null, (n) => (n === 0 ? "New today" : words.count(n, "day"))),
    ...figure("Garage", (h) => h.sale?.garage_spaces ?? null, (n) => (n === 0 ? "None" : words.count(n, "car"))),
    ...figure("Stories", (h) => h.sale?.stories ?? null, String),
    ...figure("Land", (h) => h.lot_sqft, words.land, "Largest", -1),
    ...figure("Tax, insurance, power", words.monthly, (n) => `About ${words.usd(n)} a month`, "Lowest"),
    ...figure("HOA fee", (h) => h.sale?.hoa_usd_month ?? null, (n) => `${words.usd(n)} a month`, "Lowest"),
    ...figure("If you let it", (h) => (plain ? h.as_rental?.yield_percent ?? null : null), (n) => `${n}% of the price a year, before costs`, "Highest", -1),
  ] : [];
  const rows: Row[] = [
    { label: "Price", cells: list.map((h) => ({ text: [words.price(h), words.doubtShort(h) || words.smallest(h)].filter(Boolean).join(". ") })),
      best: ["Lowest", list.map((h) => (plain ? h.price_usd : null))] }, { label: "Bedrooms", cells: list.map((h) => ({ text: text(words.beds(h)) })) },
      { label: "Bathrooms", cells: list.map((h) => ({ text: text(words.baths(h)) })) },
    { label: "Size", cells: list.map((h) => ({ text: text(words.size(h)) })),
      best: ["Largest", list.map((h) => (h.sqft === null || (h.sqft_max ?? h.sqft) !== h.sqft ? null : -h.sqft))] },
      { label: "Built", cells: list.map((h) => ({ text: text(h.year_built === null ? null : String(h.year_built)) })) },
      { label: "Kind", cells: list.map((h) => ({ text: text(words.type(h)) })) },
    ...sale,
    ...(list[0]?.criteria ?? [])
      .map((c, i) => ({ label: words.asked(c.ask),
      cells: list.map((h) => { const own = h.criteria[i]!; return { result: own.result, text: words.compared(own, h) }; }),
      best: ["Closest", list.map((h) => (h.criteria[i]!.result === "not_known" ? null : miles(words.compared(h.criteria[i]!, h))))] as Best })),
  ];
  const same = (r: Row) => r.cells.every((c) => c.text === r.cells[0]!.text && c.result === r.cells[0]!.result);
  const cell = (c: Row["cells"][number], best = "") =>
    el("span", "check", c.result && mark(c.result), el("span", best && "best", c.result && hidden(`${words.SAID[c.result]}: `), c.text, best
    && el("span", "s how", best)));
  // One home alone at the lowest is worth pointing out; a tie, or a home that says nothing, is not.
  const winner = (r: Row) => { const of = r.best?.[1] ?? [], low = Math.min(...of.map((n) => n ?? -Infinity)); return Number.isFinite(low)
    && of.filter((n) => n === low).length === 1 ? of.indexOf(low) : -1; };
  const head = (h: Home) => { const th = el("th", "", photo(h, "wide"), num(h), nameButton(h, () => look(h.home_id))); th.scope = "col"; return th; };
  const corner = el("th", "", hidden("What")); corner.scope = "col";
  const table = el("table", ""); table.style.setProperty("--homes", String(list.length));
  const line = (r: Row) => { const th = el("th", "", r.label); th.scope = "row";
    return el("tr", "", th, ...r.cells.map((c, i) => el("td", "", cell(c, i === winner(r) ? r.best![0] : "")))); };
  const alike = rows.filter(same), listing = el("th", "", "Listing"), listed = (h: Home) => h.listed_on.filter((l) => l.url.startsWith("https://"));
  listing.scope = "row";
  table.append(el("thead", "", el("tr", "", corner, ...list.map(head))),
    el("tbody", "", ...rows.filter((r) => !same(r)).map(line),
    ...(list.some((h) => listed(h)[0])
    ? [el("tr", "", listing, ...list.map((h) => el("td", "", ...listed(h).slice(0, 1).map((l) => go(l, "", words.SITES[l.source] ?? l.source)))))] : [])));
  return [el("div", "pad", el("div", "scroll", table),
    alike.length > 0 && el("h3", "", list.length === 2 ? "The same for both" : "The same for all"), alike.length > 0
      && el("div", "alike", ...alike.map(
      (r) => el("span", "check", r.cells[0]!.result && mark(r.cells[0]!.result), el("span", "", el("span", "s", `${r.label} `), r.cells[0]!.text)))),
    trouble && el("p", "warn", icon("warn"), el("span", "", trouble)),
    !full && list.some((h) => h.latitude !== null) && el("div", "acts", openMap()))];
}

// What they asked for, while ChatGPT is still writing it down.
const asking = (of: Asked = input) => words.list(asks(of));
function asks({ must_have: must, near, also_near, nearby, other_wishes }: Asked): string[] {
  const span = (min: number | undefined, max: number | undefined, of: string) => !min
    && !max ? "" : `${min === max ? words.number(min!) : !max ? `${words.number(min!)}+` : !min ? `up to ${words.number(max)}`
    : `${words.number(min)} to ${words.number(max)}`} ${of}`;
  const plain = (feature: string) => feature.replaceAll("_", " "), least = must?.min_year_built, most = must?.max_year_built;
  return [(must?.property_types ?? []).map((t) => (words.TYPE[t] ?? t).toLowerCase()).join(" or "), span(must?.min_bedrooms, must?.max_bedrooms, "bedrooms"),
    span(must?.min_bathrooms, must?.max_bathrooms, "bathrooms"), span(must?.min_sqft, must?.max_sqft, "sq ft"), must?.street ? `on ${must.street}` : "",
    must?.min_price_usd ? `at least ${words.usd(must.min_price_usd)}` : "", must?.max_price_usd ? `up to ${words.usd(must.max_price_usd)}` : "",
    least && most ? `built ${least} to ${most}` : least ? `built ${least} or later` : most ? `built ${most} or earlier` : "",
      span(must?.min_lot_sqft, must?.max_lot_sqft, "sq ft of land"),
    must?.max_hoa_usd_month !== undefined ? `HOA fee up to ${words.usd(must.max_hoa_usd_month)} a month` : "", must?.min_garage_spaces
      ? `a garage for ${must.min_garage_spaces}+` : "", must?.max_stories
      ? (must.max_stories === 1 ? "single story" : `up to ${must.max_stories} stories`) : "",
    ...(must?.features ?? []).map(plain), (must?.any_features ?? []).map(plain).join(" or "), ...[near, ...(also_near ?? [])]
      .map((n) => { const where = n?.label ?? n?.address; return where ? `near ${where}` : ""; }), ...(nearby ?? []).map((n) => {
      const what = n?.kind ? [n.name, words.sort(n.detail, n.kind)].filter(Boolean).join(" ") : "";
      return what && `near ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}`;
    }), ...(other_wishes ?? [])].filter(Boolean);
}

// Another page in the chat's card starts at its top. The card is as tall as what is in it, so it is the chat that scrolls, and only
// when that top is out of sight: the observer tells what of the card is seen, across the frame it is in.
let drawn = "";
function toTop() {
  const seen = new IntersectionObserver(([at]) => {
    seen.disconnect();
    if (at && !full && (!at.isIntersecting || at.intersectionRect.top - at.boundingClientRect.top > 1)) view.scrollIntoView({ block: "start" });
  });
  seen.observe(view);
}
let panel: HTMLElement | null = null; // kept, so the list stays scrolled where it was when more homes land
function draw() {
  if (open) unfolded.delete("layers"); // one home's surroundings are drawn in its place
  if (form?.isConnected && form.dataset.full === String(full)) return; // what is being typed is left alone
  if (form) form.dataset.full = String(full);
  if (typing?.isConnected && full && open && panel?.dataset.page === `home ${chosen}`) { owed = true; return; } // likewise the fields of a loan
  owed = false;
  const inside = view.contains(document.activeElement), focus = (document.activeElement as HTMLElement | null)?.dataset?.key, page = form ? "form" : open
    ? `home ${chosen}` : comparison ? "compare" : like ? `like ${like.like}` : shown === "areas" ? "areas" : "list";
  if (full) {
    const h = open && chosen ? home(chosen) : undefined, scrolled = panel?.dataset.page === page ? panel.scrollTop : page === "list" ? listScroll : 0;
    if (panel?.dataset.page === "list") listScroll = panel.scrollTop;
    panel = el("div", "side", ...(h ? detail(h) : comparison ? compareBeside(comparison) : shown === "areas" ? areasSide() : side())
      .filter((n) => n !== null && n !== undefined));
    panel.dataset.page = page;
    const bar = !hostFull && el("div", "bar-top", keyed("close", label(button("round bare", close, icon("close", 20)), "Close map")),
      el("strong", "", shown === "areas" ? "Areas" : where() ? `Homes in ${where()}` : "Homes"));
    view.className = `full${hostFull ? " host" : ""}${h ? " one" : comparison ? " beside" : ""}`;
    view.replaceChildren(...[bar, el("div", "panes", panel, (h || !comparison) && mapBox("large"))].filter((n) => n !== false));
    panel.scrollTop = scrolled;
  } else {
    panel = null; listScroll = 0;
    const children = shown === "problem" ? [el("div", "pad", el("p", "", "No homes to show. Ask ChatGPT to search again."))]
      : shown === "waiting" ? [el("div", "pad", el("div", "head", el("h2", "", headline(main)), el("span", "s", asking())),
        el("ol", "rows", ...bones(first())))]
      : shown === "areas" ? areasCard() : shown === "compare" ? compare(get(main.ids)) : main.done && !main.ids.length ? nothing() : card();
    view.className = "card";
    view.replaceChildren(...children.filter((c): c is Node => c instanceof Node));
    if (drawn && drawn !== page) toTop();
  }
  drawn = full ? "" : page;
  // Whoever works with the keyboard goes on from where they were: the same button, else the way back, else the home they came from.
  const by = (key: string | null | undefined) => (key ? view.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) : null);
  if (inside) (by(focus) ?? by("back") ?? by("areas") ?? by(last && `name ${last}`))?.focus({ preventScroll: true });
  if (open) last = chosen;
  if (map.element.isConnected) {
    map.interactive(full);
    drawMarks();
    if (wentTo && !(full && open)) fitted = fittedPage = ""; // back from one home: the whole list again
    fitMap(); // after the marks: areas are given more of the map than homes
    const h = full && open ? home(chosen!) : undefined, walk = outside(), to = h ? `${chosen} ${walk !== null}` : null;
    if (h && h.latitude !== null && to !== wentTo) map.goTo({ latitude: h.latitude, longitude: h.longitude! }, walk?.steps);
    wentTo = to;
    void loadPlaces();
    void loadRest();
  }
  keep();
}
let listScroll = 0, wentTo: string | null = null, last: string | null = null; // last: the home that was open last

// ---- talking with ChatGPT

function follow(change: McpUiHostContext | undefined) {
  host = { ...host, ...change };
  const theme = host.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyDocumentTheme(theme);
  map.setTheme(theme);
  if (change?.styles?.variables) applyHostStyleVariables(change.styles.variables);
  if (change?.styles?.css?.fonts) applyHostFonts(change.styles.css.fonts);
  const foot = `${covered(host["openai/occludingRects"], innerHeight)}px`, moved = foot !== document.documentElement.style.getPropertyValue("--covered");
  document.documentElement.style.setProperty("--covered", foot);
  if (moved) map.again();
  for (const [side, px] of Object.entries(host.safeAreaInsets ?? {})) document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
  if (change?.displayMode === "inline" && hostFull) { hostFull = false; close(); }
  if (change?.displayMode === "fullscreen" && !hostFull) { hostFull = full = true; beside(); draw(); } // ChatGPT's own expand button
}

// ChatGPT may draw the view and never hand it an answer. Then it says so, rather than look busy for good; an answer that comes later is still shown.
let quiet: ReturnType<typeof setTimeout> | undefined;
function listen() {
  clearTimeout(quiet);
  if (shown === "waiting") quiet = setTimeout(() => { if (shown === "waiting") { shown = "problem"; draw(); } }, 60_000);
}
app.ontoolinputpartial = ({ arguments: sofar }) => { listen(); input = (sofar ?? {}) as Input; if (shown === "waiting") draw(); };
app.ontoolinput = ({ arguments: whole }) => { listen(); input = (whole ?? {}) as Input; for (const n of input.nearby ?? []) layers.add(n.kind);
  if (!layers.size) layers.add("train_station"); if (shown === "waiting") draw(); };
app.ontoolresult = async (result) => {
  const extra = (result._meta ?? {}) as Extra, said = result.structuredContent as { view?: "list" | "compare" | "areas";
    homes?: { home_id: string }[] } | undefined;
  if (result.isError || !said?.view) {
    shown = "problem";
    return draw();
  }
  if (input.near && extra.near) input = { ...input, near: { ...input.near, ...extra.near } };
  if (!layers.size) layers.add("train_station");
  if (said.view === "areas") {
    areas = extra.areas ?? [];
    if (!areas.length) { shown = "problem"; return draw(); }
    areasAsk = { ...input, tags: extra.tags ?? [] }; shown = "areas";
    draw(); map.start(host.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")); fitted = ""; draw();
    live.textContent = areasHead();
    return;
  }
  const ids = (said.homes ?? []).map((h) => h.home_id);
  let found = extra.homes;
  // A host that does not pass the view-only part on: ask for it.
  if (!found && ids.length) found = await call("home_details", { ...asked(), ...from(), home_ids: ids }).then((r) => r.extra.homes, () => undefined);
  if (ids.length && !found?.length) { shown = "problem"; return draw(); }
  for (const h of found ?? []) detailed.set(h.home_id, h.nearby);
  main = listing({ done: said.view === "compare" || !input.search });
  learn(extra);
  hold(main, found ?? [], extra.versions);
  const left = said.view === "list" ? kept(app.getHostContext()?.viewState) : null;
  if (left) restore(left);
  join(main, ids);
  openAgain();
  box = extra.box ?? null; drops = extra.if_you_drop ?? []; needs = extra.needs ?? []; shown = said.view;
  if (full) beside();
  draw();
  map.start(host.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  fitted = ""; draw();
  live.textContent = headline(main);
  own = input;
  if (input.search && said.view === "list" && ids.length && !left) note(question()!);
  if (left?.asked) { const { search, ...wants } = left.asked as Input; if (search) return void searchOn(search, wants); }
  if (input.search && said.view === "list") void fillIn(main, input.search, asked());
};
app.onteardown = () => { alive = false; return {}; };
app.onhostcontextchanged = async (change) => { await noPress(); follow(change); };
onLetters(async () => { await noPress(); draw(); });
let wasNarrow = narrow();
addEventListener("resize", () => { document.documentElement.style.setProperty("--covered", `${covered(host["openai/occludingRects"], innerHeight)}px`);
  if (narrow() !== wasNarrow) { wasNarrow = narrow(); draw(); } });
draw();
await app.connect();
follow(app.getHostContext());
