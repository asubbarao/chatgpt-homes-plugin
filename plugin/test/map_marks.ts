// The real map code and styles with 160 made-up homes around a school, on 72 screens: four sizes, three circles, six steps of the zoom.
// No server and no streets. Says how many homes have a mark of their own, for how many the counts stand, and how many counts lie on something
// that stands still, on each other, on a home or wholly outside the map. The credits are not in it: placeRest() knows of them, and view.check.ts looks.
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

const web = new URL("../web/", import.meta.url).pathname;
const CHROMIUM = [process.env.CHROMIUM, chromium.executablePath(), "/opt/pw-browsers/chromium"].find((path) => path && existsSync(path));
export const browser_is_here = CHROMIUM !== undefined;

const SCENE = `import { HomesMap } from "./map.js"; import { el, icon } from "./dom.js";
document.documentElement.style.setProperty("--covered", "0px"); // as the page does when nothing of ChatGPT's lies over it
const no = () => {}, map = new HomesMap({ pick: no, over: no, place: no, rest: no, larger: no, moved: no, link: no });
window.zoom = (n) => map.zoom(n);
window.go = (reach, open, arrow) => {
  // With \`arrow\` the button is as the page builds it, 20 pixels wider; open, its choices take this much room.
  const near = el("details", "layers", el("summary", "", el("span", "layerson", "Near a place", arrow && icon("down", 14, "turns")))),
    zoom = el("div", "zoom", el("button", "round"), el("button", "round")), box = el("div", "mapbox large", map.element, near, zoom);
  if (open) { const choices = el("div", ""); choices.style.cssText = "width: 300px; height: 360px"; near.append(choices); near.open = true; }
  document.body.replaceChildren(el("div", "full host", el("div", "bar-top"), el("div", "panes", el("div", "side"), box)));
  map.interactive(true);
  const spot = { latitude: 30.444, longitude: -97.615, label: "Pflugerville High School" };
  const homes = Array.from({ length: 160 }, (_, i) => ({ id: "m" + i, latitude: 30.44 + 0.032 * Math.sin(i * 2.399) * Math.sqrt(i / 160),
    longitude: -97.62 + 0.036 * Math.cos(i * 2.399) * Math.sqrt(i / 160) }))
    .filter((h) => !reach || Math.hypot((h.latitude - spot.latitude) * 69, (h.longitude - spot.longitude) * 59.5) <= reach);
  map.show({ spot, reach, pins: homes.slice(0, 12).map((h, i) => ({ ...h, number: String(i + 1), price: "$300k", name: "x" })),
    rest: homes.slice(12).map((h) => ({ ...h, homes: 1, price: 300000, ids: [h.id] })) });
  const a = homes.map((h) => h.latitude), o = homes.map((h) => h.longitude);
  map.fit({ south: Math.min(...a), north: Math.max(...a), west: Math.min(...o), east: Math.max(...o) }, true);
  map.start("light");
};
const said = () => [...document.querySelectorAll(".bunch")].map((e) => e.title).sort().join();
// On streets that draw nothing and only say, as the real ones do, "move" while a finger drags them and "moveend" when they are let go: far off to
// each side and back. At rest far off counts may join and part, under the finger none may, and back at the start all are as they were.
window.changes = () => {
  const at = { x: 0, y: 0 }, told = {}, { south, north, west, east } = map.view, k = map.element.clientWidth * 0.7 / (east - west);
  const nothing = new Proxy(() => {}, { get: () => nothing, apply: () => undefined });
  const own = { on: (what, then) => { (told[what] ??= []).push(then); },
    project: ([lon, lat]) => ({ x: at.x + map.element.clientWidth * 0.1 + (lon - west) * k, y: at.y + 90 + (north - lat) * k * 1.16 }) };
  globalThis.streets = { StreetMap: function () { return new Proxy(own, { get: (o, name) => o[name] ?? nothing }); }, AttributionControl: function () {} };
  map.start("light");
  const tell = (what) => told[what].forEach((then) => then()), found = { drags: 0, under_the_finger: 0, at_rest_far_off: 0, back_at_the_start: 0, out_of_order: 0 };
  tell("moveend");
  const first = said(), start = { ...at };
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const far of [100, 200, 300]) {
    let before = said();
    for (const way of [1, -1]) {
      for (let i = 1; i <= 10; i++) { at.x += way * x * far / 10; at.y += way * y * far / 10; tell("move"); if (said() !== before) found.under_the_finger++; }
      tell("moveend"); before = said();
      if (way === 1 && before !== first) found.at_rest_far_off++;
    }
    found.drags++; if (said() !== first) found.back_at_the_start++;
    const drawn = [...document.querySelectorAll(".bunch")], meant = map.bunches.map((b) => b.node);
    if (drawn.some((node, i) => node !== meant[i])) found.out_of_order++;
    Object.assign(at, start);
  }
  return found;
};`;

// With `panel`, "Near a place" is open over the map, as large as its choices make it: the counts are then to stand where they stood.
// With `arrow` its button has the arrow the page gives it. With `font` the page is set in it, where the machine has it: each is wider or narrower.
export async function counts_on_the_map(panel = false, arrow = false, font?: string) {
  const { outputFiles } = await build({ stdin: { contents: SCENE, resolveDir: web }, bundle: true, format: "iife", write: false, target: "es2022" });
  const html = readFileSync(`${web}widget.html`, "utf8"), at = html.lastIndexOf("<style>"), css = html.slice(at, html.indexOf("</style>", at) + 8);
  const browser = await chromium.launch({ executablePath: CHROMIUM });
  const found = { marks: 0, homes: 0, on_something: 0, on_each_other: 0, on_a_home: 0, off_the_map: 0 };
  try {
    await Promise.all(([[320, 640], [390, 844], [648, 640], [1200, 900]] as const).map(async ([width, height]) => { for (const reach of [null, 1, 2]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.setContent(`<!doctype html>${css}<style>:root { ${font ? `--font-sans: "${font}"` : ""} }</style><body></body>`);
      await page.addScriptTag({ content: outputFiles[0]!.text });
      await page.evaluate(`window.go(${reach}, ${panel}, ${arrow})`);
      for (const step of [0, 1, 1, -1, -1, -1]) {
        if (step) await page.evaluate(`window.zoom(${step})`);
        await page.waitForTimeout(100);
        const here = await page.evaluate(() => {
          const shown = (query: string) => [...document.querySelectorAll(query)]
            .filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
          const seen = (query: string) => shown(query).map((e) => e.getBoundingClientRect());
          const over = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          const words = (query: string) => shown(query).map((e) => { const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect(); });
          const still = [...seen(".target span, .ring span, .zoom, .layers:not([open])"), ...words(".layers[open] .layerson")], counts = seen(".bunch > span"), marks = seen(".pin .num");
          return { marks: marks.length, homes: shown(".bunch > span").reduce((sum, e) => sum + (e.textContent!.startsWith("+") ? Number(e.textContent) : 1), 0),
            on_something: counts.filter((a) => still.some((b) => over(a, b))).length,
            on_each_other: counts.filter((a) => counts.some((b) => a !== b && over(a, b))).length,
            on_a_home: counts.filter((a) => marks.some((b) => over(a, b))).length,
            off_the_map: counts.filter((a) => !over(a, document.querySelector(".mapbox")!.getBoundingClientRect())).length };
        });
        for (const key of ["marks", "homes", "on_something", "on_each_other", "on_a_home", "off_the_map"] as const) found[key] += here[key];
      }
      await page.close();
    } }));
  } finally { await browser.close(); }
  return found;
}

// How often what the counts say changes while the map is dragged, once it rests far off, and back where it began.
export async function changes_of_the_counts() {
  const { outputFiles } = await build({ stdin: { contents: SCENE, resolveDir: web }, bundle: true, format: "iife", write: false, target: "es2022" });
  const html = readFileSync(`${web}widget.html`, "utf8"), at = html.lastIndexOf("<style>"), css = html.slice(at, html.indexOf("</style>", at) + 8);
  const browser = await chromium.launch({ executablePath: CHROMIUM }), found: Record<string, number> = {};
  try {
    for (const [width, height] of [[320, 640], [390, 844]] as const) for (const reach of [null, 1, 2]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.setContent(`<!doctype html>${css}<style>:root { --font-sans: "DejaVu Sans" }</style><body></body>`);
      await page.addScriptTag({ content: outputFiles[0]!.text });
      await page.evaluate(`window.go(${reach}, false, true)`);
      for (const [key, times] of Object.entries(await page.evaluate("window.changes()") as Record<string, number>)) found[key] = (found[key] ?? 0) + times;
      await page.close();
    }
  } finally { await browser.close(); }
  return found;
}
