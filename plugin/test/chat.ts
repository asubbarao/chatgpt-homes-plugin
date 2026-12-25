// Drives a chat with the plugin in it, the way a person does: types, waits for the answer, uses the card. What it holds on to is
// what chatgpt.com's own page had on 2026-12-23, copied in test/chat.host.ts.
import { stripVTControlCharacters } from "node:util";
import { expect, test as base, type FrameLocator, type Locator, type Page } from "@playwright/test";

export type Said = { say: string; onScreen: string; answers: { tool: string; error: boolean; answer: Record<string, any>; text: string }[] };
export type Move = { tool: string; args: Record<string, unknown> } | { text: string };
export type Part = (said: Said) => Move;

const PLUGIN = "Doorstep Homes", ANSWER = 15_000; // a whole answer: the tools, the card and the words

export class Chat {
  readonly said: Said[] = [];
  readonly problems: string[] = [];
  private parts: Part[] = [];
  constructor(readonly page: Page) {}

  async start() {
    await this.page.goto("/chat");
    await expect(this.box()).toBeVisible();
  }

  box() { return this.page.getByRole("textbox", { name: "Ask ChatGPT" }); }
  private turns() { return this.page.locator("[data-turn-key]"); }
  // What the model does for the next message: tools in order, then words.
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

  cards() { return this.page.locator("[data-mcp-app-frame] iframe"); }
  // The newest card, by the title of the tool that drew it. ChatGPT puts the view in a frame within a frame.
  card(title: "Show homes" | "Compare homes" | "Show areas") { return new Card(this.page.locator(`[data-mcp-app-frame] iframe[title="${title}"]`).last()); }
}

// Playwright pressed and heard nothing back. When something else took the press, its log goes on after this line.
const UNANSWERED = /performing click action\s*$/;

export class Card {
  readonly view: FrameLocator;
  constructor(readonly frame: Locator) { this.view = frame.contentFrame().frameLocator("iframe").first(); }
  heading(name: string | RegExp) { return this.view.getByRole("heading", { name }); }
  button(name: string | RegExp) { return this.view.getByRole("button", { name }); }
  // Scrolls the chat to it as a thumb does, then taps. Safari does not scroll the chat for a card from another site, and the message
  // box would lie over what is low on the screen.
  // A slow machine can take the press and answer Playwright too late. Pressing again would undo a switch, so it is pressed again only while
  // the button is there and as it was. A view that is itself slow to answer passes here too.
  async tap(what: Locator, within = ANSWER) {
    await expect(what).toBeVisible();
    const looks = () => what.evaluateAll(([b]) => b ? `${b.ariaPressed} ${b.ariaExpanded}` : "gone"), before = await looks();
    let pressed = false;
    await expect(async () => { // again when the chat grew meanwhile
      if (pressed && (await looks()) !== before) return;
      const { y } = (await what.boundingBox({ timeout: 2000 }))!;
      await this.frame.page().evaluate((by) => scrollBy(0, by - innerHeight / 3), y);
      await what.click({ timeout: 2000 }).catch((e: Error) => { pressed ||= UNANSWERED.test(stripVTControlCharacters(e.message)); throw e; });
    }).toPass({ timeout: within });
  }
  rows() { return this.view.locator("ol.rows > li:not([aria-hidden])"); }
  // The first price of each row, in dollars.
  prices() { return this.rows().locator(".price").allTextContents().then((all) => all.map((t) => Number(/\$([\d,]+)/.exec(t)?.[1]?.replaceAll(",", "")))); }
  // All that was on its way has landed, and the heading says how many fit.
  landed() { return expect(this.heading(/^[\d,]+ homes? (fits?(, [\d,]+ more may)?|may fit)$/)).toBeVisible({ timeout: ANSWER }); }
}

const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export const test = base.extend<{ chat: Chat }>({
  chat: async ({ page }, use) => {
    const chat = new Chat(page);
    await page.exposeFunction("model", chat.move);
    // Nothing leaves the machine: photos are a dot, and the street map does not answer.
    await page.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => (route.request().resourceType() === "image" ? route.fulfill({ contentType: "image/png", body: DOT }) : route.abort()));
    page.on("console", (m) => { if (/Content Security Policy/.test(m.text())) chat.problems.push(m.text()); });
    page.on("pageerror", (e) => chat.problems.push(e.message));
    await chat.start();
    await use(chat);
    expect(chat.problems).toEqual([]);
  },
});
export { expect };
