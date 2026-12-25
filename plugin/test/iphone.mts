// The real Safari of an iPhone, in Apple's Simulator, on a chat with the plugin in it: npm run test:iphone, on a Mac with Xcode.
// Safari's own safaridriver does the tapping. Playwright cannot: it drives browsers of its own, and none runs on iOS.
// The chat is the stand-in of test/chat.host.ts. It looks for what only Safari on a phone does: pages that zoom in when a small
// field is tapped, taps that miss inside a frame in a frame, and cards wider than the screen. Pictures go to dist/iphone/.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { serve } from "./view.mjs";

const PORT = 4460, WAIT = 30_000, KEY = "element-6066-11e4-a52e-4f735466cecf";
type Node = { [KEY]: string };

const site = await serve(); // first: with its port taken there is nothing to try
const driver = spawn("safaridriver", ["-p", String(PORT)], { stdio: "inherit" });
let session = "";
async function ask<T = unknown>(method: string, path: string, body?: object): Promise<T> {
  const answer = await fetch(`http://127.0.0.1:${PORT}${session && `/session/${session}`}${path}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const { value } = await answer.json() as { value: T & { error?: string; message?: string } };
  if (!answer.ok) throw new Error(`${method} ${path}: ${value.error}: ${value.message}`);
  return value;
}
// Tries again until it holds, as pages take their time.
async function until<T>(what: string, look: () => Promise<T>): Promise<NonNullable<T>> {
  let trouble: unknown;
  for (const end = Date.now() + WAIT; Date.now() < end; await new Promise((again) => setTimeout(again, 250))) {
    try { const found = await look(); if (found) return found; trouble = undefined; } catch (error) { trouble = error; }
  }
  throw new Error(`Not within ${WAIT / 1000} s: ${what}${trouble instanceof Error ? ` (${trouble.message})` : ""}`);
}
const run = <T,>(script: string, ...args: unknown[]) => ask<T>("POST", "/execute/sync", { script, args });
const find = (xpath: string) => until(xpath, () => ask<Node>("POST", "/element", { using: "xpath", value: xpath }));
const tap = async (xpath: string) => ask("POST", `/element/${(await find(xpath))[KEY]}/click`, {});
const named = (tag: string, name: string) => `//${tag}[normalize-space(@aria-label)="${name}" or normalize-space(.)="${name}"]`;
const outside = () => ask("POST", "/frame", { id: null });
// Into the newest card: a frame of another site, and the view in a frame of its own inside that.
async function inside(title: string) {
  await outside();
  await ask("POST", "/frame", { id: await find(`(//div[@data-mcp-app-frame]/iframe[@title="${title}"])[last()]`) });
  await ask("POST", "/frame", { id: await find("//iframe") });
}
async function picture(name: string) { writeFileSync(`dist/iphone/${name}.png`, Buffer.from(await ask<string>("GET", "/screenshot"), "base64")); }

const faults: string[] = [];
async function check(what: string, look: () => Promise<string | false | undefined>) {
  try { const wrong = await look(); if (wrong) faults.push(`${what}: ${wrong}`); console.log(`${wrong ? "✘" : "✓"} ${what}${wrong ? `: ${wrong}` : ""}`); }
  catch (error) { faults.push(`${what}: ${error}`); console.log(`✘ ${what}: ${error}`); }
}
// How far the page is zoomed in, and whether anything is wider than the screen.
const scale = async () => { await outside(); const by = await run<number>("return visualViewport.scale"); await inside("Show homes"); return by; };
async function zooms(...taps: string[]) {
  const before = await scale();
  for (const xpath of taps) await tap(xpath);
  await new Promise((wait) => setTimeout(wait, 1500));
  const by = await scale() / before;
  return by > 1.01 && `the page zoomed in ${by.toFixed(2)} times`;
}
// In full screen the page is a .side that scrolls by itself, so it is measured too.
const wide = () => run<string | false>("const e = [document.scrollingElement, ...document.querySelectorAll('.side')].find((e) => e.scrollWidth > e.clientWidth + 1); return !!e && `${e.scrollWidth} px in ${e.clientWidth}`");

// The model's part, as in test/chat.check.ts: search, show the best, say a word.
const MODEL = `const where = { city: "Columbus", state: "OH", looking_to: "buy" }, wants = { must_have: { min_bedrooms: 3, max_price_usd: 400000 }, nearby: [{ kind: "park", max_miles: 1 }] };
  let step = 0;
  window.model = async ({ say, answers }) => {
    const found = answers.at(-1)?.answer;
    if (step === 0) return step++, { tool: "search_homes", args: { ...where, ...wants } };
    if (step === 1) return step++, { tool: "show_homes", args: { ...wants, home_ids: found.homes.map((h) => h.home_id), search: { ...where, marker: found.marker } } };
    return { text: "You said: " + say };
  };`;

mkdirSync("dist/iphone", { recursive: true });
try {
  await until("safaridriver answers", () => ask<{ ready: boolean }>("GET", "/status"));
  const begun = await ask<{ sessionId: string; capabilities: Record<string, unknown> }>("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceType": "iPhone" } } });
  session = begun.sessionId;
  console.log(JSON.stringify(begun.capabilities)); // which iPhone and which iOS

  await ask("POST", "/url", { url: "http://127.0.0.1:3200/chat" });
  await until("the message box", () => run<boolean>("return !document.querySelector('form').hidden"));
  await run(MODEL);
  await ask("POST", `/element/${(await find('//*[@role="textbox"]'))[KEY]}/value`, { text: "3 bedroom house to buy in Columbus under $400,000 near a park\n" });
  await inside("Show homes");
  await check("the card draws homes and says how many fit", async () => { await find('//h2[contains(., "fit")]'); return await run<number>("return document.querySelectorAll('ol.rows > li').length") < 2 && "fewer than two homes"; });
  await check("nothing in the card is wider than the screen", wide);
  await picture("1-card");
  await check("the large map opens over the chat, and nothing is cut off", async () => { await tap(named("button", "Open map")); await outside(); await find('//div[contains(@class, "panel")]'); await inside("Show homes"); return wide(); });
  await picture("2-map");
  await check("the large map closes again", async () => { await outside(); await tap(named("button", "Close")); return false; });
  await inside("Show homes");
  await check("two homes are saved and compared with taps", async () => {
    for (const n of [1, 2]) await tap(`(//ol[contains(@class, "rows")]/li)[${n}]//button[starts-with(@aria-label, "Save ")]`);
    await tap('//button[contains(., "Compare 2 saved")]');
    await find('//tr[contains(., "Price")]');
    return wide();
  });
  await picture("3-compare");
  await check("“Ask ChatGPT to pick” reaches the chat", async () => { await tap(named("button", "Ask ChatGPT to pick")); await outside(); await find('//*[@data-user-message-bubble][contains(., "Which would you pick for me")]'); return false; });
  await picture("4-asked");
  await inside("Show homes");
  await check("typing in a new search does not zoom the page in", () => zooms(named("button", "New search"), "(//input[not(@type) or @type='text' or @type='number' or @type='search'])[1]"));
  await picture("5-new-search");
  await ask("POST", "/refresh", {}); // the chat keeps its cards; the form is closed and the page is at its own size again
  await inside("Show homes");
  await check("choosing how to sort does not zoom the page in", () => zooms("(//select)[1]")); // last, as nothing here closes the menu of an iPhone
  await picture("6-sort");
} finally {
  if (session) await ask("DELETE", "").catch(() => undefined);
  driver.kill();
  site.close();
}
console.log(faults.length ? `\n${faults.length} of the checks failed.` : "\nAll passed. Pictures: dist/iphone/");
process.exit(faults.length ? 1 : 0); // the servers behind the stand-in are still running
