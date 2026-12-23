// Drives a chat with the plugin in it, the way a person does: types, waits for the answer, uses the card. The same for the stand-in
// (test/chat.host.ts) and for chatgpt.com, so what is specific to ChatGPT's page is all here. It uses names a person could read
// where there are any, because ChatGPT's own ids change: #prompt-textarea, which most examples on the web use, was gone by 2026-12-23.
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test as base, type FrameLocator, type Locator, type Page } from "@playwright/test";

export type Said = { say: string; onScreen: string; answers: { tool: string; error: boolean; answer: Record<string, any>; text: string }[] };
export type Move = { tool: string; args: Record<string, unknown> } | { text: string };
export type Part = (said: Said) => Move;

export const REAL = process.env.IN_CHATGPT === "1", PLUGIN = process.env.PLUGIN_NAME ?? "Doorstep Homes";
export const PROFILE = process.env.CHATGPT_PROFILE ?? join(homedir(), ".doorstep-homes", "chatgpt"); // a browser profile of its own, outside the repository
// Listing sites are read while the person waits, and the model thinks: a whole answer took 14 to 46 s in ChatGPT.
const ANSWER = REAL ? 120_000 : 15_000;

export class Chat {
  readonly said: Said[] = [];
  readonly problems: string[] = [];
  private parts: Part[] = [];
  constructor(readonly page: Page) {}

  // A new chat. In ChatGPT it needs a person who has signed in; a question whether a person is there is theirs to answer, so it stops.
  async start() {
    await this.page.goto(REAL ? "https://chatgpt.com/" : "/chat");
    const profile = this.page.getByRole("button", { name: "Open profile menu" }).filter({ visible: true }); // the side bar has a second one, folded away
    try { await expect(this.box()).toBeVisible(); await expect(profile.first()).toBeVisible(); } catch {
      throw new Error(`No signed-in chat at ${new URL(this.page.url()).host} (the page is called "${await this.page.title()}"). Run npm run chatgpt:sign-in, sign in and answer anything ChatGPT asks there, close that browser, and try again.`);
    }
  }

  box() { return this.page.getByRole("textbox", { name: "Ask ChatGPT" }); }
  private turns() { return this.page.locator("[data-turn-key]"); }
  // What the model does in the stand-in for the next message: tools in order, then words. ChatGPT's own model decides for itself.
  plays(...parts: Part[]) { this.parts.push(...parts); return this; }
  move = (said: Said): Move => { this.said.push(said); return this.parts.shift()?.(said) ?? { text: "Nothing was planned for this message." }; };

  // `named`: with @ and the plugin picked from the list, as a person does to be sure.
  async say(text: string, { named = false } = {}) {
    const before = await this.turns().count();
    await this.box().click();
    if (named) {
      await this.page.keyboard.type(`@${PLUGIN.split(" ")[0]}`, { delay: 40 });
      await expect(this.page.getByText("Find US homes to rent or buy by what matters to you.").first()).toBeVisible();
      await this.page.keyboard.press("Enter");
      await expect(this.box().locator(`[app-mention-display-name="${PLUGIN}"]`)).toBeVisible();
    }
    await this.page.keyboard.type(named ? ` ${text}` : text);
    await this.page.keyboard.press("Enter");
    await this.answered(before + 1);
  }
  // The nth message and its answer are there, and nothing more is being written.
  async answered(n: number) {
    await expect(this.turns()).toHaveCount(n, { timeout: ANSWER });
    await expect(this.turns().last().locator('[data-talvt-turn-state="complete"]').first()).toBeAttached({ timeout: ANSWER });
    await expect(this.page.getByRole("button", { name: "Stop", exact: true })).toBeHidden({ timeout: ANSWER });
  }
  messages() { return this.turns().count(); }
  message() { return this.turns().last().locator("[data-user-message-bubble]"); }
  // How much ChatGPT wrote under the last message. Its words are looked at in the page and never kept.
  words() { return this.turns().last().innerText().then((text) => text.split(/\s+/).length); }

  cards() { return this.page.locator("[data-mcp-app-frame] iframe"); }
  // The newest card, by the title of the tool that drew it. ChatGPT puts the view in a frame within a frame.
  card(title: "Show homes" | "Compare homes" | "Show areas") { return new Card(this.page.locator(`[data-mcp-app-frame] iframe[title="${title}"]`).last()); }
}

export class Card {
  readonly view: FrameLocator;
  constructor(readonly frame: Locator) { this.view = frame.contentFrame().frameLocator("iframe").first(); }
  heading(name: string | RegExp) { return this.view.getByRole("heading", { name }); }
  button(name: string | RegExp) { return this.view.getByRole("button", { name }); }
  rows() { return this.view.locator("ol.rows > li:not([aria-hidden])"); }
  // The first price of each row, in dollars.
  prices() { return this.rows().locator(".price").allTextContents().then((all) => all.map((t) => Number(/\$([\d,]+)/.exec(t)?.[1]?.replaceAll(",", "")))); }
  // All that was on its way has landed, and the heading says how many fit.
  landed() { return expect(this.heading(/^[\d,]+ homes? (fits?(, [\d,]+ more may)?|may fit)$/)).toBeVisible({ timeout: ANSWER }); }
}

const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// In ChatGPT: Chrome with a window, from a profile a person signed in with. It does not hide that a program drives it.
export const test = base.extend<{ chat: Chat }>({
  context: async ({ context, colorScheme, viewport }, use) => {
    if (!REAL) return use(context);
    const own = await chromium.launchPersistentContext(PROFILE, { channel: "chrome", headless: false, colorScheme, viewport });
    await use(own);
    await own.close();
  },
  chat: async ({ page, baseURL }, use) => {
    const chat = new Chat(page);
    if (!REAL) {
      await page.exposeFunction("model", chat.move);
      // Nothing leaves the machine: photos are a dot, and the street map does not answer.
      await page.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => (route.request().resourceType() === "image" ? route.fulfill({ contentType: "image/png", body: DOT }) : route.abort()));
    }
    // ChatGPT's page has errors of its own; only what comes from the plugin's view counts.
    page.on("console", (m) => { if (/Content Security Policy/.test(m.text()) && (!REAL || /tiles\.openfreemap|web-sandbox/.test(m.text()))) chat.problems.push(m.text()); });
    page.on("pageerror", (e) => { if (!REAL) chat.problems.push(`${baseURL}: ${e.message}`); });
    await chat.start();
    await use(chat);
    expect(chat.problems).toEqual([]);
  },
});
export { expect };
