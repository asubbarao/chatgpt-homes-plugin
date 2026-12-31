// One map, moved between the card and full screen. Streets come from OpenFreeMap. Where they cannot be drawn (no WebGL, or
// the host blocks the address) the homes and places still show, on a plain ground.
import type { Map as StreetMap, StyleSpecification } from "maplibre-gl";
import type { Part } from "../src/areas.js";
import type { Box, MapPlace } from "../src/places.js";
import type { Streets } from "./streets.js";
import { shortUsd } from "../src/words.js";
import { button, dot, el, hidden, icon, iconOf, label, wide as long } from "./dom.js";

const library = () => (globalThis as { streets?: Streets }).streets;
export type Pin = { id: string; number: string; price: string; name: string; latitude: number; longitude: number; saved?: boolean; hollow?: boolean };
// An area as the circles of its pieces, run together. Not its outline, which the map does not have. Without a label it is only ground.
export type Ground = Spot & { id: string; label: string | null; name: string; parts: Part[] };
type Spot = { latitude: number; longitude: number };
// Homes that fit and have no mark of their own, by where they are. Drawn together where they are close: the map never leaves one out.
export type Rest = Spot & { homes: number; price: number | null; ids: string[] };
type Bunch = { spots: Rest[]; homes: number; price: number | null; at: Spot };
const saidOf = ({ homes, price }: Bunch) => homes > 1 ? `+${homes.toLocaleString("en-US")}` : price === null ? "" : shortUsd(price);
const join = (spots: Rest[]): Bunch => {
  const homes = spots.reduce((n, s) => n + s.homes, 0), mean = (of: (s: Rest) => number) => spots.reduce((sum, s) => sum + of(s) * s.homes, 0) / homes,
    prices = spots.flatMap((s) => s.price ?? []);
  return { spots, homes, price: prices.length ? Math.min(...prices) : null,
    at: { latitude: mean((s) => s.latitude), longitude: mean((s) => s.longitude) } };
};
const APART = 48, SAME = 0.03; // pixels between two bunches at least; miles within which homes cannot be told apart, however close the map is
type Rect = [left: number, top: number, right: number, bottom: number];
const clear = (taken: Rect[], l: number, t: number, r: number, b: number) => taken.every(([l2, t2, r2, b2]) => r < l2 || l > r2 || b < t2 || t > b2);
// Where the name of an area may stand instead of on its middle, the nearest first.
const ASIDE = [0, 8, 16, 24, 32, 40, 48, 56].flatMap((r) => [0, -r, r].flatMap((a) => [0, -r, r].map((b) => [a, b] as const)))
  .toSorted((p, q) => Math.hypot(...p) - Math.hypot(...q));
// Where a bunch may stand when a home's mark is on its spot: there, then ever further off, each time by the smallest turn first.
// Where the words of an element stand: the element itself may be as wide as the panel that opened under it.
const wordsOf = (node: Element) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
const TURNS = [{ r: 0, turn: 0 }, ...[16, 24, 32, 40, 48, 56, 64, 72, 88, 104, 120, 140, 160]
  .flatMap((r) => [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8]
  .map((n) => ({ r, turn: (n * Math.PI) / 8 })))];
export type Walk = { from: Spot; steps: (Spot & { kind: string; name: string })[] };
const RINGS = [{ miles: 0.25, text: "¼ mi" }, { miles: 0.5, text: "½ mi" }, { miles: 1, text: "1 mi" }], DEGREE = 69; // miles in a degree of latitude
const FAR = 110; // pixels to a mile, under which places are only dots
const STYLES = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };

const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export const around = (spots: Spot[]): Box | null => (spots.length ? {
  south: Math.min(...spots.map((s) => s.latitude)), north: Math.max(...spots.map((s) => s.latitude)),
  west: Math.min(...spots.map((s) => s.longitude)), east: Math.max(...spots.map((s) => s.longitude)),
} : null);
// The corners of an area's circles, for a view that shows all of it.
export const corners = (parts: Part[]): Spot[] =>
  parts.flatMap(({ latitude, longitude, miles }) => { const up = miles / DEGREE, along = up / Math.cos((latitude * Math.PI) / 180);
  return [{ latitude: latitude - up, longitude: longitude - along }, { latitude: latitude + up, longitude: longitude + along }]; });
const SVG = "http://www.w3.org/2000/svg";

export class HomesMap {
  readonly element = el("div", "map");
  private readonly ground = el("div", "ground");
  private readonly marks = el("div", "marks");
  private readonly way = document.createElementNS(SVG, "line"); // from the open home to the place to be near
  private readonly shapes = document.createElementNS(SVG, "svg");
  private areas: Ground[] = [];
  private readonly note = el("p", "mapnote soft");
  private streets?: StreetMap;
  private view: Box = { south: 24, west: -125, north: 49.5, east: -66 }; // the plain ground's own view; the whole country until told
  private pins: Pin[] = [];
  private places: MapPlace[] = [];
  private rest: Rest[] = [];
  private bunches: { bunch: Bunch; node: HTMLElement }[] = [];
  private bunched = "";
  private apart: Bunch[] = []; // the bunches at this scale, before any joined another for want of room
  private spot: (Spot & { label: string }) | null = null;
  private chosen: string | null = null;
  private drawn = new Map<string, { node: HTMLElement; at: Spot }>();
  private touched = false;
  private glance: { id: string; node: HTMLElement } | null = null; // what is said of the home under the pointer
  private pointer: { x: number; y: number } | null = null; // where it is, while it is on a home
  private waits = false; // for its size
  private theme: "light" | "dark" = "light";

  constructor(private readonly on: { pick: (id: string) => void; over: (id: string | null) => void; place: (place: MapPlace) => void;
    rest: (ids: string[]) => void; larger: () => void; moved: (box: Box) => void; link: (url: string) => void }) {
    label(this.element, "Map of the homes").setAttribute("role", "group");
    this.shapes.setAttribute("class", "shapes");
    this.shapes.setAttribute("aria-hidden", "true");
    const over = document.createElementNS(SVG, "svg");
    over.setAttribute("class", "way");
    over.setAttribute("aria-hidden", "true");
    over.append(this.way);
    this.element.append(this.ground, this.shapes, over, this.marks, this.note);
    this.note.hidden = true;
    new ResizeObserver(() => this.sized() && this.again()).observe(this.element);
    // A pin that moved from under the pointer while the page was drawn again never tells that the pointer left it, nor does one from
    // which the pointer went straight out of the view into the chat.
    document.addEventListener("pointermove", (event) => { if (this.glance && !(event.target as Element).closest?.(".pin")) this.over(null); });
    document.documentElement.addEventListener("pointerleave", () => { if (this.pointer) this.over(null); });
    // Links in the map's credits leave through ChatGPT like every other link.
    this.element.addEventListener("click", (event) => {
      const link = (event.target as Element).closest?.("a");
      if (link?.href.startsWith("https://")) { event.preventDefault(); this.on.link(link.href); }
    });
  }

  private over(id: string | null, pointer: { x: number; y: number } | null = null) { this.pointer = pointer; this.on.over(id); }
  start(theme: "light" | "dark") {
    this.theme = theme;
    if (this.streets) return void this.streets.setStyle(STYLES[theme]);
    const lib = library();
    if (!lib) { addEventListener("streets", () => { if (!this.streets) this.start(this.theme); }, { once: true }); return; }
    try {
      const { south, west, north, east } = this.view;
      const streets = new lib.StreetMap({ container: this.ground, style: STYLES[theme], bounds: [west, south, east, north], attributionControl: false,
        interactive: true, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 18, fadeDuration: 0 });
      this.streets = streets;
      streets.touchZoomRotate.disableRotation();
      streets.addControl(new lib.AttributionControl({ compact: true }), "bottom-left");
      // Its words come with the street style, maybe after the homes, and whoever folds it can open it again: the counts then move aside.
      const credits = this.ground.querySelector(".maplibregl-ctrl-attrib");
      if (credits) new ResizeObserver(() => this.place()).observe(credits);
      streets.on("move", () => this.place(false));
      streets.on("moveend", () => { this.place(); this.on.moved(this.bounds()); });
      streets.on("dragstart", () => { this.touched = true; });
      let styled = false;
      streets.on("style.load", () => {
        styled = true;
        // The dark style's street and place names are too faint to read (about 2.4 to 1), so they are lightened.
        if (this.theme === "dark") for (const layer of streets.getStyle().layers) if (layer.type === "symbol" && layer.layout?.["text-field"]) {
          streets.setPaintProperty(layer.id, "text-color", "#c9c9c4");
          streets.setPaintProperty(layer.id, "text-halo-color", "#1a1a1a");
        }
        this.cities();
      });
      streets.on("error", () => { if (!styled) this.plain(); });
      this.interactive(!this.element.classList.contains("still"));
      this.frame();
    } catch { this.plain(); }
  }
  private plain() {
    this.streets?.remove();
    this.streets = undefined;
    this.ground.replaceChildren();
    this.note.textContent = "Streets could not be drawn here.";
    this.note.hidden = false;
    this.place();
  }
  setTheme(theme: "light" | "dark") { if (theme !== this.theme) { this.theme = theme; this.streets?.setStyle(STYLES[theme] as string | StyleSpecification); } }

  // The map writes the city's name at its middle, where the place asked for often is: then only ours is written.
  private cities() {
    const style: StyleSpecification | undefined = this.streets?.getStyle(); // none until the style has come
    for (const { id, type } of style?.layers ?? []) if (type === "symbol" && /city|capital/.test(id)) this.streets!.setLayoutProperty(id, "visibility",
      this.spot ? "none" : "visible");
  }

  // In the chat the page must scroll past the map, so only full screen can be dragged.
  interactive(on: boolean) {
    for (const handler of ["dragPan", "scrollZoom", "doubleClickZoom", "touchZoomRotate", "keyboard", "boxZoom"] as const) this.streets?.[handler][
      on ? "enable" : "disable"]();
    this.element.classList.toggle("still", !on);
    if (!on) this.touched = false;
    this.reachable();
  }
  // In the chat a place cannot be pressed, so the keyboard passes it by.
  private reachable() { const still = this.element.classList.contains("still");
    for (const node of this.marks.querySelectorAll<HTMLButtonElement>("button.spot")) node.disabled = still; }
  bounds(): Box {
    const b = this.streets?.getBounds();
    return b ? { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() } : this.view;
  }
  // Shows all of a box, unless the person has moved the map themselves.
  fit(box: Box | null, force = false) {
    if (force) this.touched = false;
    if (!box || this.touched) return;
    const pad = Math.max(0, 0.012 - (box.north - box.south)) / 2, to = { south: box.south - pad, north: box.north + pad, west: box.west - pad,
      east: box.east + pad };
    this.view = to;
    this.frame();
    this.place();
  }
  again() { if (this.touched) this.streets?.resize(); else this.frame(); this.place(); }
  // ChatGPT takes a card that is out of sight off the page: it has no size then, and the browser need not say when it is back.
  // The next frame is not drawn before that, so what could not be measured is done again there.
  private sized() {
    if (this.element.clientWidth && this.element.clientHeight) return true;
    if (this.element.isConnected && !this.waits) { this.waits = true; requestAnimationFrame(() => { this.waits = false; if (this.sized()) this.again(); }); }
    return false;
  }
  // Room around the homes: for the credits below and for the buttons over the map, "Open map" below in the chat, the kinds of place above and
  // the zoom at the right in full screen. Areas that are asked about are large, so in the chat they may run under the button: drawn smaller, they would
  // hardly be seen. One that is only the ground under its homes has no name, and gives them their room.
  private room() {
    // What ChatGPT lays over the view, its message box in the full window, covers the foot of a map that is beside the list.
    const covered = innerWidth < 720 ? 0
      : Math.min(this.element.clientHeight / 3, parseFloat(document.documentElement.style.getPropertyValue("--covered")) || 0);
    const still = this.element.classList.contains("still"), named = this.areas.some((a) => a.label !== null);
    const bare = still || (innerWidth < 720 && this.element.closest(".one")); // a small map of one home has no button above
    // A low map gives areas most of the room for its buttons: they stand in the corners, where a circle does not come, but above on a phone.
    if (named && !bare && innerWidth < 720) return { top: innerWidth < 560 ? 72 : 28, bottom: 28, left: 48, right: 84 };
    return { top: bare ? (named ? 12 : 32) : 72, bottom: still ? (named ? 12 : 72) : 56 + covered, left: 48, right: still ? 48 : 84 };
  }
  private frame(maxZoom = 15) {
    if (!this.sized()) return;
    const { south, west, north, east } = this.view;
    this.streets?.resize();
    this.streets?.fitBounds([west, south, east, north],
      { padding: this.room(), animate: false, maxZoom });
  }
  // To one spot, near enough to see the others given around it.
  goTo(spot: Spot, others: Spot[] = []) {
    this.touched = true;
    if (others.length) { this.view = around([spot, ...others])!; this.frame(); return this.place(); }
    if (this.streets) this.streets.jumpTo({ center: [spot.longitude, spot.latitude], zoom: Math.max(this.streets.getZoom(), 13.5) }); else this.zoomBy(1, spot);
  }
  zoom(by: 1 | -1) { this.touched = true; if (this.streets) this.streets.zoomTo(this.streets.getZoom() + by, { animate: false });
    else this.zoomBy(by === 1 ? 0.6 : 1.7); }
  private zoomBy(times: number, spot?: Spot) {
    const v = this.view, lat = spot?.latitude ?? (v.south + v.north) / 2, lon = spot?.longitude ?? (v.west + v.east) / 2, h = ((v.north - v.south) / 2) * times,
      w = ((v.east - v.west) / 2) * times;
    this.view = { south: lat - h, north: lat + h, west: lon - w, east: lon + w };
    this.place();
    this.on.moved(this.view);
  }

  show({ pins, places, rest = [], reach = null, spot, chosen, walk = null, areas = [] }: { rest?: Rest[]; reach?: number | null; areas?: Ground[];
    walk?: Walk | null; pins?: Pin[]; places?: MapPlace[]; spot?: (Spot & { label: string }) | null; chosen?: string | null }) {
    this.pins = pins ?? this.pins; this.places = places ?? this.places;
    if (rest !== this.rest) { this.rest = rest; this.bunched = ""; }
    if (spot !== undefined && Boolean(spot) !== Boolean(this.spot)) { this.spot = spot; this.cities(); }
    if (spot !== undefined) this.spot = spot;
    if (chosen !== undefined) this.chosen = chosen;
    if (JSON.stringify(areas) !== JSON.stringify(this.areas)) {
      this.areas = areas;
      this.shapes.replaceChildren(
        ...areas.map((a) => { const g = document.createElementNS(SVG, "g");
        g.append(...a.parts.map(() => document.createElementNS(SVG, "circle"))); return g; }));
    }
    areas.forEach((a, i) => this.shapes.children[i]!.classList.toggle("on", a.id === this.chosen));
    const now = new Map<string, { node: HTMLElement; at: Spot }>();
    const keep = (key: string, at: Spot, make: () => HTMLElement) => { const node = this.drawn.get(key)?.node ?? make();
      now.set(key, { node, at }); return node; };
    if (walk) for (const { miles, text } of RINGS) keep(`ring ${miles} ${walk.from.latitude} ${walk.from.longitude}`, walk.from,
      () => { const node = el("div", "ring", el("span", "", text)); node.dataset.miles = String(miles); return node; });
    for (const p of this.places) keep(`place ${p.kind} ${p.latitude} ${p.longitude}`, p, () => {
      const node = button(`spot ${iconOf(p.kind)}`, () => this.on.place(p), icon(iconOf(p.kind), 12), p.name ? el("span", "", p.name) : null), called = p.name
        ?? p.kind.replaceAll("_", " ");
      node.title = called;
      label(node, `Homes near ${called}`);
      return node;
    });
    // How far from the place homes may be. One home's own rings take its place while that home is open.
    if (reach && this.spot && !walk) { const { latitude, longitude } = this.spot;
      keep(`ring ${reach} ${latitude} ${longitude} reach`, this.spot, () => { const node = el("div", "ring reach", el("span", "", `${reach} mi`));
      node.dataset.miles = String(reach); return node; }); }
    // Last on, first to have room: the nearest is put on last.
    if (walk) for (const s of walk.steps.toReversed()) keep(`place step ${s.kind} ${s.latitude} ${s.longitude}`, s,
      () => el("div", "spot step", dot(s.kind), el("span", "", s.name)));
    if (this.spot) { const { label: text } = this.spot; keep(`near ${text}`, this.spot, () => el("div", "target", el("span", "", text))); }
    for (const [i, p] of this.pins.entries()) {
      const node = keep(`pin ${p.id}`, p, () => {
        const made = button("pin", () => this.on.pick(p.id));
        // A finger opens the home at once, so only a mouse or the keyboard asks for a look at it.
        made.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") this.over(p.id, { x: e.clientX, y: e.clientY }); });
        made.addEventListener("pointerleave", () => this.over(null));
        made.addEventListener("focus", () => { if (made.matches(":focus-visible")) this.over(p.id); });
        made.addEventListener("blur", () => this.over(null));
        return made;
      });
      if (node.dataset.number !== p.number) { // none for a home that is not on the list, and it can come onto one
        node.dataset.number = p.number;
        node.replaceChildren(el("span", "num", p.number || icon("home", 14), el("b", "")),
          hidden(p.number ? ` Home ${p.number}, ${p.name}` : ` Not for sale, ${p.name}`));
      }
      node.querySelector("b")!.textContent = p.price;
      node.classList.toggle("on", p.id === this.chosen); node.classList.toggle("saved", p.saved === true); node.classList.toggle("hollow", p.hollow === true);
      // where two meet, the one higher in the list is on top
      node.style.zIndex = String(p.id === this.chosen ? this.pins.length + 3 : this.pins.length + 2 - i);
    }
    // The first is the best fit, so it is put on last and keeps its words where two would overlap.
    for (const a of areas.toReversed()) if (a.label !== null) {
      const node = keep(`area ${a.id} ${a.label}`, a, () => button("areapin", () => this.on.pick(a.id), el("span", "", a.label), hidden(`, ${a.name}`)));
      node.classList.toggle("on", a.id === this.chosen);
    }
    for (const [key, { node }] of this.drawn) if (!now.has(key)) node.remove();
    for (const [key, { node }] of now) if (!this.drawn.has(key)) this.marks.append(node);
    this.drawn = now;
    this.reachable();
    this.place();
  }
  // A few words beside a home's mark, until told otherwise.
  peek(id: string | null, node?: HTMLElement) {
    this.glance?.node.remove();
    this.glance = id && node ? { id, node } : null;
    if (!this.glance) return;
    this.glance.node.setAttribute("aria-hidden", "true"); // the list says the same
    this.marks.append(this.glance.node);
    this.place();
  }
  private placeGlance(at: (s: Spot) => { x: number; y: number }, w: number) {
    const g = this.glance, pin = g && this.pins.find((p) => p.id === g.id);
    if (!g || !pin || !this.drawn.has(`pin ${g.id}`)) { g?.node.remove(); this.glance = null; return; }
    const { x, y } = at(pin), rest = this.pointer && this.element.getBoundingClientRect();
    // The map moved under a resting pointer: it is no longer on this home.
    if (rest && Math.hypot(this.pointer!.x - rest.left - x, this.pointer!.y - rest.top - y) > 60) return this.over(null);
    const { offsetWidth: wide, offsetHeight: tall } = g.node, above = y - tall - 22;
    g.node.style.transform = `translate(${Math.round(Math.max(8, Math.min(w - wide - 8, x - wide / 2)))}px, ${Math.round(above > 8 ? above : y + 22)}px)`;
  }
  // The rest of the homes that fit, in bunches of those that would lie over each other at this scale. The squares they are gathered by stay
  // where they are on the ground, so that nothing regroups while the map is dragged. Says whether they were gathered anew.
  private gather(at: (s: Spot) => { x: number; y: number }) {
    const { latitude, longitude } = this.rest[0]!, wide = at({ latitude, longitude: longitude + 1 }).x - at({ latitude, longitude })
      .x, step = 2 ** Math.ceil(Math.log2(APART / wide)), key = `${step} ${this.rest.length}`;
    if (key === this.bunched) return false;
    this.bunched = key;
    const squares = Map.groupBy(this.rest, (s) => `${Math.floor(s.longitude / step)} ${Math.floor((mercator(s.latitude) * 180) / Math.PI / step)}`);
    const made: Bunch[] = [];
    for (const one of [...squares.values()].map(join).sort((a, b) => b.homes - a.homes)) {
      const p = at(one.at), close = made.findIndex((o) => { const q = at(o.at); return Math.hypot(p.x - q.x, p.y - q.y) < APART; });
      if (close < 0) made.push(one); else made[close] = join([...made[close]!.spots, ...one.spots]);
    }
    this.apart = made;
    return true;
  }
  // The counts on the map become these. One that stands for the same homes as before keeps its node, and so the keyboard's place on it.
  private draw(bunches: Bunch[]) {
    const same = ({ homes, at }: Bunch) => `${homes} ${at.latitude} ${at.longitude}`, had = new Map(this.bunches.map((b) => [same(b.bunch), b]));
    const now = bunches.map((bunch) => { const old = had.get(same(bunch));
      if (!old || !bunch.spots.every((s, i) => s === old.bunch.spots[i])) return this.count(bunch);
      had.delete(same(bunch)); return old; });
    for (const { node } of had.values()) node.remove();
    // Before the other marks and the largest first, as the Tab key goes through them; one that has the keyboard is not moved, or it would lose it.
    const nodes = now.map((b) => b.node), ours = new Set<Element>(nodes);
    let next = [...this.marks.children].find((n) => !ours.has(n)) ?? null;
    for (const node of nodes.toReversed()) {
      if ((node.nextElementSibling !== next || node.parentNode !== this.marks) && node !== document.activeElement) this.marks.insertBefore(node, next);
      next = node;
    }
    this.bunches = now;
  }
  private count(bunch: Bunch) {
    const from = bunch.price === null ? "" : shortUsd(bunch.price), node = button(`bunch${bunch.homes > 1 ? " many" : ""}`, () => this.into(bunch),
      el("span", "", saidOf(bunch) || icon("home", 12)));
    node.title = bunch.homes > 1 ? `${bunch.homes.toLocaleString("en-US")} more homes that fit${from && `, from ${from}`}`
      : `One more home that fits${from && `, ${from}`}`;
    label(node, node.title);
    return { bunch, node };
  }
  // Closer, until its homes stand apart; those that never will, as in one building, are put on the list.
  private into({ spots }: Bunch) {
    if (this.element.classList.contains("still")) return this.on.larger();
    const box = around(spots)!;
    if (Math.max(box.north - box.south, (box.east - box.west) * Math.cos((box.north * Math.PI) / 180)) * DEGREE < SAME) return this.on.rest(
      spots.flatMap((s) => s.ids));
    this.touched = true; this.view = box;
    this.frame(17);
    this.place();
  }
  private placeRest(at: (s: Spot) => { x: number; y: number }, w: number, h: number, pins: { x: number; y: number }[],
    taken: Rect[], lids: Rect[], still: boolean) {
    if (!this.rest.length) { for (const { node } of this.bunches) node.remove(); this.bunches = []; return; }
    // Nor under the map's credits, which can be folded away and are as wide as their words.
    const ground = this.element.getBoundingClientRect(), credits = this.ground.querySelector(".maplibregl-ctrl-attrib")?.getBoundingClientRect();
    // Nor on what stands still: the place asked for and its words, the miles on a circle, and the buttons that lie over the map.
    // Of "Near a place" only its button, as wide as its words and its rim: the open panel covers what it covers, and goes again.
    const within = ({ left, top, right, bottom }: DOMRect): Rect => [left - ground.left, top - ground.top, right - ground.left, bottom - ground.top];
    const said = this.element.parentElement?.querySelector(".layers .layerson"), edge = said?.closest("summary")?.getBoundingClientRect(),
      words = said && wordsOf(said), zoom = this.element.parentElement?.querySelector(".zoom")?.getBoundingClientRect();
    const buttons = [zoom, words?.width && edge ? new DOMRect(words.left - 15, edge.top - 1, words.width + 30, edge.height + 2) : undefined]
      .filter((button) => button?.width).map((button) => within(button!));
    const lid: Rect[] = [...lids, ...buttons, ...(credits?.width ? [within(credits)] : [])];
    const homes = [...taken, ...lid];
    // A count without room joins its nearest neighbour, whose number grows by it, and all are placed anew: each time there is one fewer. Only
    // on a map at rest, and each time from all of them apart, so that no number changes under a finger and none stays joined once there is room.
    let bunches = this.gather(at) || still ? this.apart : this.bunches.map((b) => b.bunch), stand = this.standing(bunches, at, w, h, pins, homes);
    while (still && stand.full) {
      const { full, onto } = stand, both = join([...onto!.spots, ...full.spots]);
      bunches = bunches.flatMap((b) => b === onto ? both : b === full ? [] : b);
      stand = this.standing(bunches, at, w, h, pins, homes);
    }
    this.draw(bunches);
    for (const [i, { node }] of this.bunches.entries()) {
      const p = stand.places[i];
      node.style.visibility = p ? "" : "hidden";
      if (p) node.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
    }
    taken.push(...lid, ...stand.taken);
  }
  // Where each count stands, none for one off the map, and what they cover; and the first that found no room, with the one that is nearest to it.
  private standing(bunches: Bunch[], at: (s: Spot) => { x: number; y: number }, w: number, h: number, pins: { x: number; y: number }[], homes: Rect[]) {
    const taken = [...homes], stood: { bunch: Bunch; x: number; y: number }[] = [], places: ({ x: number; y: number } | null)[] = [];
    let full: Bunch | undefined, onto: Bunch | undefined;
    for (const bunch of bunches) {
      let { x, y } = at(bunch.at);
      const out = x < -20 || y < -20 || x > w + 20 || y > h + 20, from = { x, y };
      if (out) { places.push(null); continue; }
      // Beside the homes' marks, never under one: the nearest free spot, asked for first on the side away from the home it would lie on.
      const says = saidOf(bunch), half = Math.max(14, 9 + (says ? long(says, 0.8125, 600) / 2 : 6)), open = (all: Rect[]) =>
        (p: { x: number; y: number }) =>
        clear(all, p.x - half, p.y - 14, p.x + half, p.y + 14);
      if (!open(taken)({ x, y })) {
        const near = pins.toSorted((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0],
          away = near ? Math.atan2(y - near.y, x - near.x || 0.01) : 0,
          spots = TURNS.map(({ r, turn }) => ({ x: from.x + r * Math.cos(away + turn), y: from.y + r * Math.sin(away + turn) }));
        // Never pushed off the map: a count nobody can see stands for homes nobody can find.
        const inside = (p: { x: number; y: number }) => p.x >= half && p.y >= 14 && p.x <= w - half && p.y <= h - 14, kept = spots.filter(inside),
          free = kept.find(open(taken)), far = (o: { x: number; y: number }) => Math.hypot(o.x - from.x, o.y - from.y);
        if (!free && !full && stood.length) { full = bunch; onto = stood.reduce((a, b) => (far(b) < far(a) ? b : a)).bunch; }
        ({ x, y } = free ?? kept.find(open(homes)) ?? from); // while the map moves, on another count before on a home
      }
      places.push({ x, y });
      taken.push([x - half, y - 14, x + half, y + 14]);
      stood.push({ bunch, ...from });
    }
    return { places, taken: taken.slice(homes.length), full, onto };
  }
  // The home whose row is under the pointer.
  light(id: string | null) { for (const p of this.pins) this.drawn.get(`pin ${p.id}`)?.node.classList.toggle("lit", p.id === id); }
  // Puts every mark where its spot is on the map now.
  private place(still = true) {
    if (!this.sized()) return;
    const { clientWidth: w, clientHeight: h } = this.element, v = this.view;
    const top = mercator(v.north), tall = top - mercator(v.south), wide = ((v.east - v.west) * Math.PI) / 180,
      room = this.room(), scale = Math.min(Math.max(40, w - room.left - room.right) / wide, Math.max(40, h - room.top - room.bottom) / tall);
    const at = ({ latitude, longitude }: Spot) => this.streets ? this.streets.project([longitude, latitude])
      : { x: (w + room.left - room.right) / 2 + ((longitude - (v.west + v.east) / 2) * Math.PI / 180) * scale, y: (h + room.top - room.bottom) / 2
        + (top - tall / 2 - mercator(latitude)) * scale };
    this.areas.forEach((a, i) => a.parts.forEach((p, j) => {
      const { x, y } = at(p), circle = this.shapes.children[i]!.children[j]!;
      for (const [name, value] of [["cx", x], ["cy", y],
        ["r", Math.max(3, y - at({ ...p, latitude: p.latitude + p.miles / DEGREE }).y)]] as const) circle.setAttribute(name, value.toFixed(1));
    }));
    if (this.glance) this.placeGlance(at, w);
    const home = this.spot && this.pins.find((p) => p.id === this.chosen);
    this.way.style.display = home ? "" : "none";
    if (home) {
      const from = at(home), to = at(this.spot!);
      for (const [name, value] of [["x1", from.x], ["y1", from.y], ["x2", to.x], ["y2", to.y]] as const) this.way.setAttribute(name, value.toFixed(1));
    }
    // Homes always show. A place's name shows only where it covers nothing: the homes come first, then the places in turn.
    const taken: Rect[] = [], free = (l: number, t: number, r: number, b: number, inside = true) => (!inside || (l > 0 && r < w)) && clear(taken, l, t, r, b);
    // A home's number always shows, and its price beside it where that covers no other home's: the best fit is asked first.
    const pins = this.pins.map((p) => { const { x, y } = at(p), number = p.number ? long(p.number, 0.8125, 600) : 14;
      return { x, y, id: p.id, own: [0, 0, 0, 0] as Rect, small: Math.max(14, 7 + number / 2), price: p.price,
        half: 11 + (number + 5 + long(p.price, 0.8125, 500)) / 2 }; })
      .filter((p) => p.x > -20 && p.y > -20 && p.x < w + 20 && p.y < h + 20);
    // Where homes lie on top of each other the open one, the saved ones and then the better fit keep their number, and the others are
    // dots until the map is closer or their row is pointed at.
    const whole: typeof pins = [], first = (id: string) => (id === this.chosen ? 0 : this.pins.find((p) => p.id === id)!.saved ? 1 : 2);
    for (const p of pins.toSorted((a, b) => first(a.id) - first(b.id))) {
      const tiny = whole.some((o) => Math.abs(o.x - p.x) < Math.max(24, o.small + p.small - 4) && Math.abs(o.y - p.y) < 24), r = tiny ? 6 : p.small;
      this.drawn.get(`pin ${p.id}`)?.node.classList.toggle("tiny", tiny);
      if (tiny) this.drawn.get(`pin ${p.id}`)?.node.classList.remove("wide"); else whole.push(p);
      p.own = [p.x - r, p.y - (tiny ? 6 : 14), p.x + r, p.y + (tiny ? 6 : 14)];
      taken.push(p.own);
    }
    // Nor does a price cover the place the homes are to be near, its words or the miles on a circle, or run under "Open map" in the chat, or
    // under the zoom in full screen.
    const near = this.spot && at(this.spot), asked = this.spot ? 4 + long(this.spot.label, 0.75, 600) / 2 : 0;
    const lids: Rect[] = [this.element.classList.contains("still") ? [w - 128, h - 60, w, h] : [w - 60, h - Math.max(56, room.bottom) - 56, w, h]];
    if (near) lids.push([near.x - asked, near.y - 30, near.x + asked, near.y + 7]);
    for (const { node, at: spot } of this.drawn.values()) if (node.dataset.miles) {
      const { x, y } = at(spot), up = y - at({ ...spot, latitude: spot.latitude + Number(node.dataset.miles) / DEGREE }).y,
        half = 6 + long(node.textContent!, 0.75, 600) / 2;
      lids.push([x - half, y - up - 11, x + half, y - up + 11]);
    }
    for (const p of whole) {
      const others = [...lids, ...taken.filter((o) => o !== p.own)], wide = p.price !== ""
        && others.every(([l, t, r, b]) => p.x + p.half < l || p.x - p.half > r || p.y + 14 < t || p.y - 14 > b);
      this.drawn.get(`pin ${p.id}`)?.node.classList.toggle("wide", wide);
      if (wide) taken.push([p.x - p.half, p.y - 14, p.x + p.half, p.y + 14]);
    }
    this.placeRest(at, w, h, whole, taken, lids, still);
    // Seen from far off, a place is a dot in its colour: whole neighborhoods of names say nothing about one home.
    const middle = { latitude: (this.bounds().south + this.bounds().north) / 2, longitude: (this.bounds().west + this.bounds().east) / 2 },
      far = Math.abs(at(middle).y - at({ ...middle, latitude: middle.latitude + 1 / DEGREE }).y) < FAR;
    this.marks.classList.toggle("far", far);
    for (const [key, { node, at: spot }] of [...this.drawn].reverse()) {
      const { x, y } = at(spot), out = x < -20 || y < -20 || x > w + 20 || y > h + 20, name = key.startsWith("place") && node.querySelector("span"),
        place = key.startsWith("place"), dotted = far && place && !key.startsWith("place step");
      node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (key.startsWith("ring")) {
        node.style.setProperty("--r", `${Math.round(y - at({ ...spot, latitude: spot.latitude + Number(node.dataset.miles) / DEGREE }).y)}px`); continue; }
      node.style.visibility = out ? "hidden" : "";
      if (out) continue;
      if (key.startsWith("area")) { // its words where they cover no other's, else a dot that can still be pressed
        // They may stand anywhere on its own ground, so they move aside there for the place asked for, the words on its circle and the buttons.
        const half = 13 + long(node.firstElementChild!.textContent!, 0.8125, 600) / 2,
          room = (rects: Rect[]) => ([a, b]: readonly [number, number]) => clear(rects, x + a - half, y + b - 15, x + a + half, y + b + 15),
          ground = this.areas.find((o) => key === `area ${o.id} ${o.label}`)?.parts.map(
            (p) => ({ x: at(p).x, y: at(p).y, r: at(p).y - at({ ...p, latitude: p.latitude + p.miles / DEGREE }).y })) ?? [],
          own = ([a, b]: readonly [number, number]) => (a === 0 && b === 0) || (x + a > 16 && x + a < w - 16 && y + b > 14 && y + b < h - 14
            && ground.some((g) => Math.hypot(g.x - x - a, g.y - y - b) <= g.r)),
          aside = ASIDE.find((to) => own(to) && room([...lids, ...taken])(to)), fits = aside !== undefined || node.classList.contains("on"),
          [a, b] = aside ?? [0, 0];
        if (a !== 0 || b !== 0) node.style.transform = `translate(${Math.round(x + a)}px, ${Math.round(y + b)}px)`;
        node.classList.toggle("tiny", !fits);
        taken.push(fits ? [x + a - half, y + b - 15, x + a + half, y + b + 15] : [x - 8, y - 8, x + 8, y + 8]);
        continue;
      }
      // Two places on top of each other cannot be read: the first stays. One that is told beside the map always shows.
      if (place && !key.startsWith("place step") && !free(x - 7, y - 7, x + 7, y + 7, false)) { node.style.visibility = "hidden"; continue; }
      if (dotted) { if (name) name.hidden = true; taken.push([x - 4, y - 4, x + 4, y + 4]); continue; }
      if (name) {
        const step = key.startsWith("place step"), right = x + (step ? 18 : 14) + long(name.textContent!, 0.75, step ? 600 : 400),
          fits = free(x + 10, y - 9, right, y + 9) && clear(lids.slice(0, 1), x + 10, y - 9, right, y + 9);
        name.hidden = !fits;
        if (fits) taken.push([x - 9, y - 9, right, y + 9]);
      } else if (key.startsWith("near")) taken.push([x - asked, y - 28, x + asked, y + 6]);
      if (place) taken.push([x - 9, y - 9, x + 9, y + 9]);
    }
  }
}
