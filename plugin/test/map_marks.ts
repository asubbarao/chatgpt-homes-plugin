// The real map code and styles with 160 made-up homes around a school, on 72 screens: four sizes, three circles, six steps of the zoom.
// No server and no streets. Says how many counts of homes lie on something that stands still, and how many lie on each other.
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

const web = new URL("../web/", import.meta.url).pathname;
const CHROMIUM = process.env.CHROMIUM ?? chromium.executablePath();
export const browser_is_here = existsSync(CHROMIUM);

const SCENE = `import { HomesMap } from "./map.js"; import { el } from "./dom.js";
const no = () => {}, map = new HomesMap({ pick: no, over: no, place: no, rest: no, larger: no, moved: no, link: no });
window.zoom = (n) => map.zoom(n);
window.go = (reach) => {
  const near = el("details", "layers", el("summary", "", el("span", "layerson", "Near a place"))),
    zoom = el("div", "zoom", el("button", "round"), el("button", "round")), box = el("div", "mapbox large", map.element, near, zoom);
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
};`;

export async function counts_on_the_map() {
  const { outputFiles } = await build({ stdin: { contents: SCENE, resolveDir: web }, bundle: true, format: "iife", write: false, target: "es2022" });
  const html = readFileSync(`${web}widget.html`, "utf8"), at = html.lastIndexOf("<style>"), css = html.slice(at, html.indexOf("</style>", at) + 8);
  const browser = await chromium.launch({ executablePath: CHROMIUM }), found = { drawn: 0, on_something: 0, on_each_other: 0 };
  try {
    await Promise.all(([[320, 640], [390, 844], [648, 640], [1200, 900]] as const).map(async ([width, height]) => { for (const reach of [null, 1, 2]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.setContent(`<!doctype html>${css}<body></body>`);
      await page.addScriptTag({ content: outputFiles[0]!.text });
      await page.evaluate(`window.go(${reach})`);
      for (const step of [0, 1, 1, -1, -1, -1]) {
        if (step) await page.evaluate(`window.zoom(${step})`);
        await page.waitForTimeout(100);
        const here = await page.evaluate(() => {
          const seen = (query: string) => [...document.querySelectorAll(query)].filter((e) => e.checkVisibility({ visibilityProperty: true }))
            .map((e) => e.getBoundingClientRect());
          const over = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          const still = seen(".target span, .ring span, .zoom, .layers"), counts = seen(".bunch > span");
          return { drawn: counts.length, on_something: counts.filter((a) => still.some((b) => over(a, b))).length,
            on_each_other: counts.filter((a) => counts.some((b) => a !== b && over(a, b))).length };
        });
        found.drawn += here.drawn; found.on_something += here.on_something; found.on_each_other += here.on_each_other;
      }
      await page.close();
    } }));
  } finally { await browser.close(); }
  return found;
}
