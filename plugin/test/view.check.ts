// What a person does in the view, done in a real browser against the real tools with made-up homes. The stand-in passes
// messages the way ChatGPT does; what only ChatGPT itself can show is in docs/evaluation/in-chatgpt.md.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type FrameLocator, type Page } from "@playwright/test";

type Seen = { messages: { content: { text: string }[] }[]; context: { content: { text: string }[] }[]; links: { url: string }[]; unanswered: string[] };
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// The heading once all have landed: how many homes fit, and how many more may, where a listing leaves out something required.
const LANDED = /^\d+ homes? (fits?(, \d+ more may)?|may fit)$/;
class Chat {
  readonly view: FrameLocator;
  readonly problems: string[] = [];
  constructor(readonly page: Page) {
    this.view = page.frameLocator("iframe");
    page.on("pageerror", (e) => this.problems.push(e.message));
    page.on("console", (m) => { if (/Content Security Policy/.test(m.text())) this.problems.push(m.text()); });
    page.on("dialog", (d) => { this.problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
  }
  open(query: string) { return this.page.goto(`/?${query}`); }
  seen() { return this.page.evaluate(() => (window as unknown as { seen: Seen }).seen); }
  onScreen() { return this.seen().then((s) => s.context.at(-1)?.content[0]?.text ?? ""); }
  heading(name: string | RegExp) { return this.view.getByRole("heading", { name }); }
  button(name: string | RegExp) { return this.view.getByRole("button", { name }); }
  rows() { return this.view.locator("ol.rows > li:not([aria-hidden])"); }
  landed() { return expect(this.heading(LANDED)).toBeVisible(); }
  // The homes that come after the first ones wait until `land` is called, however slow the machine is. `here`: they have come so far.
  async holds() {
    let land = () => {}, come = () => {};
    const landing = new Promise<void>((is) => { land = is; }), here = new Promise<void>((is) => { come = is; });
    await this.page.route(/\/mcp\//, async (route) => {
      if (!route.request().postData()?.includes('"homes_updates"')) return route.fallback();
      const response = await route.fetch();
      come();
      await landing;
      await route.fulfill({ response });
    });
    return { land, here };
  }
}
// Nothing leaves the machine: photos are a dot, and the street map does not answer.
const test = base.extend<{ chat: Chat }>({
  chat: async ({ page }, use) => {
    await page.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => (route.request().resourceType() === "image" ? route.fulfill({ contentType: "image/png", body: DOT }) : route.abort()));
    const chat = new Chat(page);
    await use(chat);
    await page.unrouteAll({ behavior: "ignoreErrors" }); // an answer may still be on its way when a test is over
    expect(chat.problems).toEqual([]);
  },
});

test("the list fills itself in, and a home keeps its number and place while others land", async ({ chat }) => {
  await chat.open("scene=list");
  await expect(chat.rows()).toHaveCount(3);
  const first = await chat.rows().locator(".name").allTextContents();
  await chat.landed();
  expect(await chat.rows().locator(".name").allTextContents()).toEqual(first);
  await chat.button(/^Show \d+ more$/).click();
  expect((await chat.rows().locator(".name").allTextContents()).slice(0, 3)).toEqual(first);
  const numbers = await chat.rows().locator(".num").allTextContents();
  expect(numbers).toEqual(numbers.map((_, i) => `Home ${i + 1}`));
});

for (const away of [false, true])
  test(`a press that is down while homes land ${away ? "and is let go elsewhere does nothing" : "still counts"}, and what landed is drawn`, async ({ chat }) => {
    const { land, here } = await chat.holds();
    await chat.open("scene=list");
    await expect(chat.rows()).toHaveCount(3);
    const save = chat.rows().first().getByRole("button", { name: /^Save / });
    const landing = chat.page.waitForEvent("requestfinished", (r) => Boolean(r.postData()?.includes('"homes_updates"')));
    await save.hover();
    await here; // the view waits a second for a press to end, so the homes arrive at the very moment
    await chat.page.mouse.down();
    land();
    await landing;
    await chat.page.waitForTimeout(100);
    if (away) await chat.page.mouse.move(1, 1);
    await chat.page.mouse.up();
    await expect(save).toHaveAttribute("aria-pressed", String(!away));
    await chat.landed();
  });

test("a press whose end is never seen holds nothing up", async ({ chat }) => {
  const { land, here } = await chat.holds();
  await chat.open("scene=list");
  await expect(chat.rows()).toHaveCount(3);
  await here;
  await chat.view.locator("body").dispatchEvent("pointerdown");
  land();
  await chat.landed();
});

test("better homes that land later wait below until the person sorts again, and every home keeps its number", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  const names = () => chat.rows().locator(".name").allTextContents(), before = await names();
  const again = chat.button(/^Sort again: \d+ better match(es)? below$/);
  const late = Number(/\d+/.exec((await again.textContent())!)![0]);
  expect(late).toBe(before.length - 3); // ChatGPT showed three: only what came after them is counted
  await again.click();
  await expect(chat.button(/^Sort again/)).toHaveCount(0);
  const after = await names(), numbers = await chat.rows().locator(".num").allTextContents();
  expect(after).not.toEqual(before);
  expect(numbers).toEqual(after.map((name) => `Home ${before.indexOf(name) + 1}`));
});

test("once all has landed the first homes stand by how well they fit, each with its number", async ({ chat }) => {
  await chat.open("scene=fit&full=1");
  await chat.landed();
  await expect(chat.rows().locator(".name").first()).toHaveText("Larkspur Flats"); // the only one of the three with a gym, though named last
  expect((await chat.rows().locator(".num").allTextContents()).slice(0, 3)).toEqual(["Home 3", "Home 1", "Home 2"]);
  await expect.poll(() => chat.onScreen()).toMatch(/3\. Larkspur Flats[^]*1\. 1912 Holly St/);
});

test("a list somebody already uses keeps its order", async ({ chat }) => {
  const { land } = await chat.holds();
  await chat.open("scene=fit&full=1");
  await chat.rows().first().getByRole("button", { name: /^Save/ }).click();
  land();
  await chat.landed();
  await expect(chat.rows().locator(".name").first()).toHaveText("1912 Holly St");
});

test("the list sorts by price, by size and by what was asked to be near, and ChatGPT is told the order", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  const sort = chat.view.getByRole("combobox", { name: "Sort" }), prices = async () => (await chat.rows().locator(".price").allTextContents()).map((t) => Number(/\$([\d,]+)/.exec(t)![1]!.replace(",", "")));
  await sort.selectOption("Lowest price");
  const cheapest = await prices();
  expect(cheapest).toEqual(cheapest.toSorted((a, b) => a - b));
  await sort.selectOption("Nearest to Downtown");
  await expect(chat.rows().first()).toContainText("Red River Lofts");
  await expect.poll(() => chat.onScreen()).toMatch(/(fit|may)\.[^\n]*\n\d+\. Red River Lofts/);
  await expect(chat.rows().first()).toContainText(/closest to Downtown/);
});

test("a place given only as an address is drawn on the map, and homes sort by it", async ({ chat }) => {
  await chat.open("scene=list&full=1&address");
  await chat.landed();
  await expect(chat.view.locator(".target")).toContainText("600 Congress Ave");
  await chat.view.getByRole("combobox", { name: "Sort" }).selectOption("Nearest to 600 Congress Ave, Austin, TX");
  await expect(chat.rows().first()).toContainText("Red River Lofts");
});

test("each home says how long the way to work is, and the open one is joined to it on the map", async ({ chat }) => {
  await chat.open("scene=list&full=1&minutes");
  await chat.landed();
  await expect(chat.rows().first()).toContainText(/About \d+ min by bike to work/);
  await expect(chat.view.locator(".way line")).toBeHidden();
  await chat.rows().first().getByRole("button").first().click();
  await expect(chat.view.locator(".way line")).toBeVisible();
});

test("anything asked can be given up with a tap, and put back", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button(/^\d+ filters?$/).click();
  await chat.button(/^Pets allowed: give it up/).click();
  await expect(chat.view.getByText("Searched without: pets allowed.")).toBeVisible();
  await expect.poll(() => chat.onScreen()).toContain("the person gave up: pets allowed.");
  await chat.button(/^Pets allowed: put it back/).click();
  await chat.landed();
  await expect(chat.view.getByText("Searched without: pets allowed.")).toHaveCount(0);
  await expect(chat.button(/^Pets allowed: give it up/)).toBeVisible();
});

test("the street map is drawn once its library and its style have come, under the marks of homes and areas", async ({ chat }) => {
  await chat.page.route("https://tiles.openfreemap.org/styles/**", (route) => route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: "land", type: "background", paint: { "background-color": "#dde" } }] } }));
  await chat.open("scene=areas");
  await expect(chat.view.locator(".ground canvas")).toBeVisible();
  await expect(chat.view.getByText("Streets could not be drawn here.")).toHaveCount(0);
  const [pin, shade] = [chat.view.locator(".areapin").filter({ hasText: "78704" }), chat.view.locator(".shapes g").nth(1)];
  await expect.poll(async () => { const p = (await pin.boundingBox())!, s = (await shade.boundingBox())!; return p.x + p.width / 2 > s.x && p.x + p.width / 2 < s.x + s.width && p.y + p.height / 2 > s.y && p.y + p.height / 2 < s.y + s.height; }).toBe(true);
});

// ChatGPT shows a card from another site, takes it off the page once it is scrolled far away, and the list goes on filling in.
// The browser then says nothing of a new size when the card is back, as it is the size it was.
test("the map fills the card, with every home in its place, after a home changed while the card was out of sight", async ({ chat, baseURL }) => {
  await chat.page.route("https://tiles.openfreemap.org/styles/**", (route) => route.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
  const site = createServer((_, answer) => { answer.setHeader("content-type", "text/html"); answer.end(`<iframe id="card" src="${baseURL}/?scene=swap" style="position:absolute;width:100%;height:800px;border:0"></iframe>`); }).listen(0, "127.0.0.1");
  try {
    await once(site, "listening");
    await chat.page.goto(`http://localhost:${(site.address() as AddressInfo).port}/`);
    const card = chat.page.locator("#card"), view = chat.page.frameLocator("#card").frameLocator("iframe"), canvas = view.locator(".ground canvas"), pins = view.locator(".pin");
    await expect(canvas).toBeVisible();
    await card.evaluate((frame) => { frame.style.top = "9000px"; });
    await chat.page.waitForTimeout(250); // the browser stops drawing what is far away
    await card.evaluate((frame) => { frame.style.display = "none"; });
    await expect(view.locator("h2", { hasText: LANDED })).toHaveCount(1); // all have landed, unseen
    await card.evaluate((frame) => { frame.style.display = ""; frame.style.top = "0"; });
    await expect.poll(() => view.locator(".ground").evaluate((ground) => ground.clientWidth - ground.querySelector("canvas")!.clientWidth)).toBe(0);
    await expect(pins).toHaveCount(3);
    expect(await pins.evaluateAll((all) => all.filter((pin) => !(pin as HTMLElement).style.transform).length)).toBe(0);
  } finally { site.close(); site.closeAllConnections(); }
});

test("areas are drawn on a map, each leads to its homes with everything asked, and back", async ({ chat }) => {
  await chat.open("scene=areas&rent");
  await expect(chat.heading("5 areas to look at")).toBeVisible();
  const areas = chat.view.locator("li.area"), east = areas.filter({ hasText: "78702" });
  await expect(areas).toHaveCount(3);
  await expect(chat.view.locator(".areapin")).toHaveCount(5);
  await expect(east).toContainText(/\$[\d,]+ a month, typical rent/);
  await expect(east).toContainText("Meets: Walkable");
  await expect(east).toContainText(/Meets: [\d.]+\smi to Plaza Saltillo Station/);
  await expect(areas.filter({ hasText: "78704" })).toContainText("Not known: Not marked “near a lake”"); // never said to be so or not so
  await expect(chat.button(/for sale/)).toHaveCount(0); // they want to rent
  await chat.button("See homes to rent in 78702").click();
  await expect(chat.heading(LANDED)).toBeVisible();
  await expect(chat.view.getByText(/No listing says anything about: quiet street/)).toBeVisible(); // the wishes came along
  await expect.poll(() => chat.onScreen()).toMatch(/asked for the homes in 78702[^]*^1\. /m);
  await chat.button("All 5 areas").click();
  await expect(chat.heading("5 areas to look at")).toBeVisible();
  await expect.poll(() => chat.onScreen()).toMatch(/areas on a map in this order: 78702, Austin, TX; 78704/);
});

test("in full screen an area pressed on the map is brought into sight, with the keyboard too", async ({ chat }) => {
  await chat.open("scene=areas");
  await expect(chat.view.locator("li.area").first().locator(".acts button")).toHaveText([/^See homes for sale/, /^See homes to rent/]); // to buy comes first
  await chat.button("Open map").click();
  await expect(chat.view.locator("li.area")).toHaveCount(5);
  await chat.view.locator(".areapin").filter({ hasText: "78741" }).focus();
  await chat.page.keyboard.press("Enter");
  const row = chat.view.locator("li.area.on");
  await expect(row).toContainText("78741");
  await expect(row).toBeInViewport();
  await expect.poll(() => chat.onScreen()).toContain("They are looking at 78741.");
  await chat.button("See homes for sale in 78741").click();
  await expect(chat.button("All 5 areas")).toBeVisible();
});

test("ChatGPT is told what is on screen by the numbers the person sees", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await expect.poll(() => chat.onScreen()).toMatch(/^2\. 1912 Holly St \(x:2\), \$2,195 a month/m);
});

test("what no listing says is called not known, never met", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await expect(chat.view.getByText(/No listing says anything about: quiet street/)).toBeVisible();
  const holly = chat.rows().filter({ hasText: "1912 Holly St" });
  await expect(holly).toContainText("Fits 5 of 6");
  await expect(holly).toContainText("Not known: Pets allowed: not mentioned");
});

test("words from a listing are shown as words, never run", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button(/^Show \d+ more$/).click();
  await expect(chat.button("<img src=x onerror=alert(1)>").last()).toBeVisible();
  await expect(chat.view.locator('img[src="x"]')).toHaveCount(0);
});

test("a home opens in full screen, says what fits and links to its listing", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true }).click();
  await expect(chat.page.locator("body")).toHaveClass(/full/);
  await expect(chat.heading("1. Larkspur Flats")).toBeVisible();
  await expect(chat.heading("What you asked for")).toBeVisible();
  await chat.view.getByRole("link", { name: "See it on Apartment List" }).click();
  await expect.poll(async () => (await chat.seen()).links.map((l) => l.url)).toEqual(["https://www.apartmentlist.com/x:1"]);
  await expect.poll(() => chat.onScreen()).toContain("They are looking at home 1.");
  await chat.button("All homes").click();
  await expect(chat.heading(LANDED)).toBeVisible();
  await expect.poll(() => chat.view.locator(".pin").evaluateAll((pins) => pins.filter((p) => p.style.visibility === "hidden").length)).toBe(0); // the map shows the whole list again
});

test("saved homes are compared inside the view, and ChatGPT can be asked to pick", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.button("Save Larkspur Flats").click();
  await chat.button("Save 1912 Holly St").click();
  await chat.button("Compare 2 saved homes").click();
  await expect(chat.view.getByRole("columnheader", { name: /Larkspur Flats/ })).toBeVisible();
  await expect(chat.view.getByRole("row", { name: /^Price/ })).toContainText("$2,195 a month");
  await chat.button("Ask ChatGPT to pick").click();
  await expect.poll(async () => (await chat.seen()).messages[0]?.content[0]?.text).toBe("Which would you pick for me, and why: Larkspur Flats and 1912 Holly St?");
  // The view closed with that, and what it says now must still hold what there is to weigh: before, ChatGPT was asked to pick and had only the list.
  await expect.poll(() => chat.onScreen()).toMatch(/what is not said is not known:\n1\. Larkspur Flats \(x:1\), .+\. Built: \d{4}.*\n2\. 1912 Holly St \(x:2\), /);
  await chat.button("Save 1912 Holly St").click(); // not saved any more, and another is
  await chat.button("Save 1407 Cherrywood Rd").click();
  await expect.poll(() => chat.onScreen()).toMatch(/what is not said is not known:\n1\. Larkspur Flats .+\n3\. 1407 Cherrywood Rd \(x:3\), [^\n]+$/);
});

test("a home can be saved in the chat, ChatGPT is told, and the saved ones come first when asked for", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button("Save 1407 Cherrywood Rd").click();
  await expect.poll(() => chat.onScreen()).toContain("They saved these homes with the heart: 3 (x:3).");
  await chat.view.getByRole("combobox", { name: "Sort" }).selectOption("Saved first");
  await expect(chat.rows().first()).toContainText("1407 Cherrywood Rd");
  await chat.button("Save Larkspur Flats").click();
  await chat.button("Compare 2 saved homes").click();
  await expect(chat.view.getByRole("columnheader", { name: /1407 Cherrywood Rd/ })).toBeVisible();
});

test("an open home shows every photo its listing gives, and nothing that is not a photo's name", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.view.getByRole("button", { name: "Larkspur Flats", exact: true }).click();
  await expect(chat.view.getByText("3 photos")).toBeVisible();
  const strip = chat.view.getByRole("group", { name: "Photos of Larkspur Flats" });
  expect(await strip.locator("img").evaluateAll((all) => all.map((img) => (img as HTMLImageElement).src))).toEqual(["1", "kitchen", "garden"].map((id) => `https://cdn.apartmentlist.com/${id}.png`));
  await chat.button("Next photo").click();
  await expect.poll(() => strip.evaluate((node) => Math.round(node.scrollLeft / node.clientWidth))).toBe(1);
});

test("the large map gives each home's price, and a row and its pin light up together", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  const pin = chat.view.locator(".pin", { hasText: "Home 6" }), row = chat.rows().nth(5); // it stands apart, so that its price has room on the narrowest map too
  await expect(pin).toHaveClass(/wide/);
  await expect(pin.locator("b")).toHaveText("$790");
  await expect(row).toContainText("$790");
  await row.hover();
  await expect(pin).toHaveClass(/lit/);
  await pin.hover();
  await expect(row).toHaveClass(/lit/);
});

test("“More like this” searches again and leaves out the home itself", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.button("More like this Larkspur Flats").click();
  await expect(chat.heading(/like Larkspur Flats/)).toBeVisible();
  await expect(chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true })).toHaveCount(0);
  await chat.button("All homes").click();
  await expect(chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true })).toBeVisible();
});

test("homes like one keep the budget and the wishes, and the homes saved before", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.button("Save 1912 Holly St").click();
  await chat.button("More like this Medina House").click();
  await expect(chat.heading(/like Medina House/)).toBeVisible();
  await chat.view.getByText("What was checked").click();
  await expect(chat.view.getByText(/up to \$2,400.*pets allowed/i)).toBeVisible();
  await chat.button("All homes").click();
  await expect(chat.button("Save 1912 Holly St")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chat.onScreen()).not.toContain("homes like Medina House");
});

test("homes like one are found from the card too, without leaving the chat", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button("More like this Larkspur Flats").click();
  await expect(chat.heading(/^\d+ homes? like Larkspur Flats$/)).toBeVisible();
  await chat.button("All homes").click();
  await expect(chat.heading(LANDED)).toBeVisible();
});

test("a new search is made in the view, and the one before is a tap away, as it was", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button("Save Larkspur Flats").click();
  await chat.button("New search").click();
  await expect(chat.view.getByLabel("City and state, or ZIP code")).toHaveValue("Austin, TX");
  await chat.view.getByLabel("Up to, in dollars").fill("2.2k");
  await chat.view.getByLabel("Bedrooms").selectOption("2 or more");
  await chat.button("Search").click();
  await chat.landed();
  await expect(chat.rows().locator(".num").first()).toHaveText("Home 1");
  await expect(chat.button("Save 1912 Holly St")).toBeVisible();
  await expect(chat.button(/Larkspur Flats/)).toHaveCount(0); // $2,250
  await expect.poll(() => chat.onScreen()).toMatch(/takes the place of yours.*"max_price_usd":2200/);
  await chat.button("Back to the search before: Rent in Austin, TX").click();
  await expect(chat.button("Save Larkspur Flats")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chat.onScreen()).not.toContain("takes the place of yours");
});

test("a switch leads from homes for rent to those for sale and off the market, with the same wishes, and back to the list as it was", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await expect(chat.button("For rent")).toHaveAttribute("aria-pressed", "true");
  await chat.button("Save Larkspur Flats").click();
  await chat.button(/^For sale$/).click();
  await expect(chat.rows()).toHaveCount(1);
  await expect(chat.rows().first()).toContainText("$589,000");
  await expect(chat.button(/^For sale$/)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chat.onScreen()).toMatch(/takes the place of yours.*"looking_to":"buy"/);
  await expect.poll(() => chat.onScreen()).not.toContain("max_price_usd"); // $2,400 was a rent
  await expect.poll(() => chat.onScreen()).toContain("pets_allowed");
  await chat.button(/^Not for sale$/).click();
  await expect(chat.rows().first()).toContainText("Not on the market");
  await expect(chat.view.getByText("Around the homes you were looking at: ZIP code 78702.")).toBeVisible(); // a whole big city would take too long
  await expect(chat.rows().first()).toContainText("1505 Garden St");
  await expect(chat.button(/^Back to the search before/)).toHaveCount(0); // the switch is the way back
  await chat.button("For rent").click();
  await expect(chat.button("Save Larkspur Flats")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => chat.onScreen()).not.toContain("takes the place of yours");
});

test("homes that are not for sale are put on the map beside the ones on the list, and taken off again", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  const rows = await chat.rows().count();
  await chat.view.getByText("Near a place").click();
  await chat.button(/^Homes not for sale$/).click();
  const hollow = chat.view.locator(".pin.hollow");
  await expect(hollow).toHaveCount(1);
  await expect(hollow).toHaveText(/^ ?Not for sale, 1505 Garden St$/); // no number: it has no row on the list
  await expect(chat.rows()).toHaveCount(rows); // the list stays what it was
  await expect(chat.view.locator(".beside-says")).toBeVisible();
  await expect.poll(() => chat.onScreen()).toMatch(/not for sale or for rent.*\n.*1505 Garden St/);
  await chat.view.locator("summary", { hasText: "Near a place" }).click(); // on a phone the open panel lies over that home
  if (chat.page.viewportSize()!.width < 500) for (let closer = 0; closer < 4 && /tiny/.test((await hollow.getAttribute("class"))!); closer++) await chat.button("Zoom in").click(); // and on a narrow one a numbered home does, until the map is closer
  await hollow.click();
  await expect(chat.view.locator(".detail")).toContainText("Not on the market");
  await expect(chat.view.locator(".detail")).toContainText("Last sold");
  await chat.button("All homes").click();
  await chat.view.getByText("Near a place").click();
  await chat.button(/^Homes not for sale$/).click();
  await expect(hollow).toHaveCount(0);
  await expect.poll(() => chat.onScreen()).not.toContain("1505 Garden St");
});

test("the end of the list leads to homes that are not for sale; the card in the chat leaves that to its switch", async ({ chat }) => {
  await chat.open("scene=yield");
  await expect(chat.rows()).toHaveCount(1);
  await expect(chat.button("Show homes not for sale")).toHaveCount(0);
  await chat.open("scene=yield&full=1");
  await chat.button("Show homes not for sale").click();
  await expect(chat.rows().first()).toContainText("1505 Garden St");
  await expect(chat.button(/^Not for sale$/)).toHaveAttribute("aria-pressed", "true");
  await expect(chat.button("Show homes not for sale")).toHaveCount(0);
});

test("a home for sale says what it costs each month, and the loan is the person's to change", async ({ chat }) => {
  await chat.open("scene=yield&full=1");
  await chat.view.getByRole("button", { name: "901 Chicon St", exact: true }).click();
  const monthly = chat.view.locator(".monthly"), dollars = async () => Number((await monthly.textContent())!.replace(/\D/g, ""));
  await expect(chat.view.locator(".detail")).toContainText("$382"); // 589,000 for 1,540 sq ft
  await expect(chat.view.locator(".parts")).toContainText("$3,183"); // 471,200 over 30 years at 7.15%
  const before = await dollars();
  await chat.view.getByLabel("Loan rate, % a year").fill("6");
  await chat.view.getByLabel("Loan rate, % a year").press("Enter");
  await expect(chat.view.locator(".parts")).toContainText("$2,825");
  expect(await dollars()).toBeLessThan(before);
  await chat.view.getByLabel("You pay down").selectOption("100");
  await expect(chat.view.locator(".parts")).not.toContainText("Loan");
});

test("a loan rate can be typed while news of the home arrives, and the next press counts", async ({ chat }) => {
  await chat.open("scene=yield&full=1");
  await expect(chat.rows()).toHaveCount(1);
  let ready = () => {};
  const picked = new Promise<void>((is) => { ready = is; });
  await chat.page.route(/\/mcp\//, async (route) => { // what the view asks about this home is answered once the old rate is picked out
    const response = await route.fetch();
    await picked;
    await route.fulfill({ response });
  });
  await chat.view.getByRole("button", { name: "901 Chicon St", exact: true }).click();
  const rate = chat.view.getByLabel("Loan rate, % a year"), pick = () => expect(() => rate.selectText({ timeout: 1000 })).toPass(); // again if it was just drawn anew
  await pick();
  const news = chat.page.waitForEvent("requestfinished");
  ready();
  await news;
  await chat.page.waitForTimeout(300);
  await chat.page.keyboard.type("6");
  await chat.page.keyboard.press("Enter");
  await expect(chat.view.locator(".parts")).toContainText("$2,825");
  await pick();
  await chat.page.keyboard.type("7");
  const back = (await chat.button("All homes").boundingBox())!; // the press that ends the typing is on a button
  await chat.page.mouse.click(back.x + back.width / 2, back.y + back.height / 2, { delay: 50 });
  await expect(chat.view.locator(".detail")).toHaveCount(0);
});

test("the keyboard and the mouse go from one loan field to the other", async ({ chat }) => {
  await chat.open("scene=yield&full=1");
  await chat.view.getByRole("button", { name: "901 Chicon St", exact: true }).click();
  const rate = chat.view.getByLabel("Loan rate, % a year"), down = chat.view.getByLabel("You pay down");
  await chat.page.waitForTimeout(1500); // news of the home is in
  await rate.focus();
  await chat.page.keyboard.press("Shift+Tab");
  await expect(down).toBeFocused();
  await rate.focus();
  const menu = await down.elementHandle();
  await down.hover();
  await chat.page.mouse.down(); // opens its menu, which closes when the field is put in place anew
  await chat.page.waitForTimeout(200);
  expect(await menu!.evaluate((field) => field.isConnected)).toBe(true);
  await chat.page.mouse.up();
});

test("a press counts when a photo fails at that moment", async ({ chat }) => {
  let fail = () => {};
  const pressed = new Promise<void>((is) => { fail = is; });
  await chat.page.route("https://cdn.apartmentlist.com/**", async (route) => { await pressed; await route.abort(); });
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.view.getByRole("button", { name: "Larkspur Flats", exact: true }).click();
  const save = chat.view.locator(".detail").getByRole("button", { name: /^Save / });
  await save.hover();
  const failed = chat.page.waitForEvent("requestfailed");
  await chat.page.mouse.down();
  fail();
  await failed;
  await chat.page.waitForTimeout(150);
  await chat.page.mouse.up();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await expect(chat.view.locator(".detail img")).toHaveCount(0); // and the photos that failed are gone
});

test("a pin gives a look at its home, and the arrows lead from one home to the next", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.view.locator(".pin", { hasText: "Home 2, 1912 Holly St" }).hover();
  await expect(chat.view.locator(".peek")).toContainText("$2,195");
  await chat.rows().first().hover();
  await expect(chat.view.locator(".peek")).toHaveCount(0);
  await chat.view.getByRole("button", { name: "Larkspur Flats", exact: true }).click();
  await expect(chat.button("Home before")).toBeDisabled();
  await chat.button("Next home").click();
  await expect(chat.heading("2. 1912 Holly St")).toBeVisible();
  await chat.button("Home before").click();
  await expect(chat.heading("1. Larkspur Flats")).toBeVisible();
});

test("homes sorted by what they would bring say so, and how much", async ({ chat }) => {
  await chat.open("scene=yield");
  await expect(chat.rows().first()).toContainText(/About \d+(\.\d+)?% of the price a year if you let it, before costs/);
});

test("a list left while it was filling in takes no numbers from the next one", async ({ chat }) => {
  const { land } = await chat.holds();
  await chat.open("scene=list");
  await expect(chat.rows().first()).toBeVisible();
  await chat.button(/^Not for sale$/).click(); // homes for rent are still on their way
  land();
  await expect(chat.rows().first()).toContainText("1505 Garden St");
  await expect(chat.rows().locator(".num").first()).toHaveText("Home 1");
  await chat.button("For rent").click();
  await chat.landed();
  await expect(chat.rows().locator(".num").first()).toHaveText("Home 1");
});

test("a new search can be for homes off the market, which have no price to ask for", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.button("New search").click();
  await chat.button(/^Not for sale$/).click();
  await expect(chat.view.getByLabel("Up to, in dollars")).toBeHidden();
  await chat.button("Search").click();
  await expect(chat.rows().first()).toContainText("1505 Garden St");
});

test("a new chat offers the searches made before, and they can be cleared", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.open("scene=none");
  await chat.button("New search").click();
  await chat.button(/^Rent in Austin, TX 2\+ bedrooms, up to \$2,400.*just now$/).click();
  await chat.landed();
  await expect(chat.rows()).toHaveCount(3);
  await chat.button("New search").click();
  await chat.button("Search").click(); // the same place, anything in it
  await chat.landed();
  await chat.button("New search").click();
  await chat.button("Clear these").click();
  await expect(chat.heading("Go back to a search")).toHaveCount(0);
  await chat.button("This list").press("Enter"); // with the keyboard: in Safari a press with the finger or the mouse gives no button the focus
  await expect(chat.button("New search")).toBeFocused();
});

test("a place nobody can find is said in the form, with what was typed still there", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.button("New search").click();
  await chat.view.getByLabel("City and state, or ZIP code").fill("somewhere 12");
  await chat.button("Search").click();
  await expect(chat.view.getByRole("alert")).toContainText("such as Boise, ID, or a ZIP code");
  await chat.view.getByLabel("City and state, or ZIP code").fill("00000");
  await chat.button("Search").click();
  await expect(chat.view.getByRole("alert")).toContainText("The map has no such place");
  await expect(chat.view.getByLabel("City and state, or ZIP code")).toHaveValue("00000");
  await chat.button("This list").click();
  await expect(chat.rows().first()).toBeVisible();
});

test("a search the server turns down says why, and what was given up can be put back", async ({ chat }) => {
  await chat.open("scene=busy");
  await chat.landed();
  await chat.button(/^\d+ filters$/).click();
  await chat.button(/^Up to \$2,400: give it up/).click();
  await expect(chat.view.locator(".warn", { hasText: "Many people are searching new cities right now." })).toBeVisible();
  await expect(chat.view.getByText("Looking for homes")).toHaveCount(0);
  await expect(chat.button(/put it back and search again$/)).toBeVisible();
});

test("a new search that keeps the rest names all of it, the kind of home too", async ({ chat }) => {
  await chat.open("scene=crowd");
  await chat.landed();
  await chat.button("New search").click();
  await expect(chat.view.locator(".keepit")).toContainText("house, near a public elementary school and near a park");
  await chat.view.getByRole("checkbox").check();
  await chat.view.getByLabel("Anything else, in your own words").fill("quiet street");
  await chat.button("Search").click();
  await expect.poll(async () => (await chat.seen()).messages.at(-1)?.content[0]?.text).toContain("house, near a public elementary school");
});

test("words of one's own in a new search go to ChatGPT with the rest of it", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.button("New search").click();
  await chat.button(/^For sale$/).click();
  await chat.view.getByLabel("City and state, or ZIP code").fill("boise idaho");
  await chat.view.getByLabel("Up to, in dollars").fill("450,000");
  await chat.view.getByRole("checkbox").check();
  await chat.view.getByLabel("Anything else, in your own words").fill("a big yard");
  await chat.button("Search").click();
  await expect.poll(async () => (await chat.seen()).messages.at(-1)?.content[0]?.text).toMatch(/^Find homes to buy in boise, ID, up to \$450,000, pets allowed.*Also: a big yard$/);
});

test("ChatGPT is told when a home is closed, and the keyboard goes on from that home", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true }).focus();
  await chat.page.keyboard.press("Enter");
  await expect.poll(() => chat.onScreen()).toContain("They are looking at home 1.");
  await expect(chat.button("All homes")).toBeFocused();
  await chat.page.keyboard.press("Enter");
  await expect.poll(() => chat.onScreen()).not.toContain("They are looking at");
  await expect(chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true })).toBeFocused();
});

test("when nothing fits, dropping one wish searches again and ChatGPT hears of it", async ({ chat }) => {
  await chat.open("scene=none");
  await expect(chat.heading("No home in Austin fits all of that")).toBeVisible();
  await chat.button(/^Drop “/).first().click();
  await expect(chat.view.getByText(/^Searched without: /)).toBeVisible();
  await expect(chat.rows().first()).toBeVisible();
  await expect.poll(() => chat.onScreen()).toContain("In the view the person gave up:");
});

test("two homes side by side, when ChatGPT compares them", async ({ chat }) => {
  await chat.open("scene=compare");
  await expect(chat.view.getByRole("row", { name: /^Price/ })).toContainText("$2,395 a month");
  await expect(chat.heading("The same for both")).toBeVisible();
  await expect(chat.view.getByRole("cell", { name: "$2,250 a month Lowest" })).toBeVisible();
  await expect(chat.view.locator("thead .num")).toHaveText(["Home A", "Home B"]); // a number belongs to the list
});

test("two homes for sale side by side also show what a buyer weighs, and a bill that is partly unknown has no sum", async ({ chat }) => {
  await chat.open("scene=compare&sale");
  await expect(chat.view.getByRole("row", { name: /^Price per sq ft/ })).toHaveText(/\$465Lowest\$479/);
  await expect(chat.view.getByRole("row", { name: /^Land/ })).toHaveText(/9,583 sq ft0\.7 acresLargest/);
  await expect(chat.view.getByRole("row", { name: /^Tax, insurance, power/ })).toHaveText(/About \$790 a monthNot known/);
  await expect(chat.view.getByRole("row", { name: /^Status/ })).toHaveText(/Active\s*Pending/);
  await expect(chat.view.getByRole("row", { name: /^On the market/ })).toHaveText(/12 days\s*97 days/);
  await expect(chat.view.getByRole("row", { name: /^If you let it/ })).toHaveText(/5\.5% of the price a year, before costsHighest4\.5%/);
});

test("an open home for sale says what its own page says, and what it would let for", async ({ chat }) => {
  await chat.open("scene=compare&full=1&sale");
  await chat.view.getByRole("button", { name: "Larkspur Flats", exact: true }).click();
  await expect(chat.view.locator(".detail")).toContainText("$40 a month");
  await expect(chat.view.locator(".detail")).toContainText("12 days");
  await expect(chat.view.locator(".detail")).toContainText("rents for about $1,840 a month");
});

// The card is as tall as what is in it, so the chat scrolls: a new page in it must not start out of sight.
test("the search form opens at its top when the list was scrolled, and nothing moves up when the sites are done", async ({ chat, page }) => {
  await chat.open("scene=list");
  await chat.landed();
  await expect(chat.view.locator(".sites")).toContainText("Apartment List");
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  await chat.rows().nth(1).scrollIntoViewIfNeeded();
  await chat.button("New search").evaluate((node) => (node as HTMLElement).click()); // without the scrolling a test's own click does
  await expect(chat.heading("New search")).toBeInViewport();
});

// ChatGPT on the web opens the view in its side panel at once, which it calls full screen (seen 2026-12-22).
test("a comparison that opens in ChatGPT's side panel is still side by side, and leads to the map and back to the chat", async ({ chat }) => {
  await chat.open("scene=compare&full=1");
  await expect(chat.view.getByRole("row", { name: /^Price/ })).toContainText("$2,395 a month");
  await expect(chat.view.locator("thead .num")).toHaveText(["Home A", "Home B"]);
  await chat.button("Larkspur Flats").click();
  await expect(chat.heading(/Larkspur Flats$/)).toBeVisible();
  await chat.button("Comparison").click();
  await chat.button("On the map").click();
  await expect(chat.rows()).toHaveCount(2);
});

test("a comparison in the chat stays side by side when it is made larger", async ({ chat }) => {
  await chat.open("scene=compare");
  await expect(chat.view.getByRole("row", { name: /^Price/ })).toBeVisible();
  await chat.page.evaluate(() => (window as unknown as { enlarge: () => void }).enlarge());
  await expect(chat.view.getByRole("heading", { name: "2 homes side by side" })).toBeVisible();
  await expect(chat.view.getByRole("row", { name: /^Price/ })).toBeVisible();
});

test("when no home would fit even with one thing less, each thing can still be given up", async ({ chat }) => {
  await chat.open("scene=nothing&full=1");
  await expect(chat.heading("No home in Austin fits all of that")).toBeVisible();
  await expect(chat.view.getByText("Could not read Rentable. Homes found only there are missing.")).toBeVisible(); // the other site answered, with nothing
  await expect(chat.view.getByText(/Even with one thing less, none of the homes read so far would fit/)).toBeVisible();
  await expect(chat.button("Drop “2+ bedrooms”")).toBeVisible();
  await chat.button("Drop “up to $500”").click();
  await expect(chat.view.getByText("Searched without: up to $500.")).toBeVisible();
});

test("a site that could not be read is named", async ({ chat }) => {
  await chat.open("scene=partial");
  await expect(chat.view.getByText("Rentable, could not be read")).toBeVisible(); // while the other is still read, and with no tick
  await expect(chat.view.getByText("Could not read Rentable. Homes found only there are missing.")).toBeVisible();
});

// What a list as long as a real one looks like: one line for the sites, one for the controls, and a map on which numbers can be read.
test("a long list keeps its head short, and no two numbers on the map cover each other", async ({ chat }) => {
  await chat.open("scene=crowd&full=1&font=usual"); // in a wide font the controls take two lines on a phone
  await chat.landed();
  const tops = await chat.view.locator(".controls > *").evaluateAll((all) => all.map((node) => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2)));
  expect(tops).toHaveLength(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1); // sorting, filters and a new search on one line
  const sites = chat.view.locator(".sites");
  await expect(sites.locator("summary")).toHaveText("939 listings read on 3 sites");
  await expect(sites.getByText("Xome, 636 read")).toBeHidden();
  await sites.locator("summary").click();
  await expect(sites.getByText("Xome, 636 read")).toBeVisible();
  const whole = chat.view.locator(".pin:not(.tiny)"), tiny = chat.view.locator(".pin.tiny");
  await expect(tiny).not.toHaveCount(0);
  const spots = await whole.evaluateAll((all) => all.map((pin) => { const { x, y, width, height } = pin.getBoundingClientRect(); return [x + width / 2, y + height / 2] as const; }));
  expect(spots.filter(([x, y], i) => spots.some(([x2, y2], j) => j > i && Math.abs(x - x2) < 23 && Math.abs(y - y2) < 23))).toEqual([]);
  const id = /Home (\d+)/.exec((await tiny.first().textContent())!)![1]!; // its row brings its number back
  await chat.rows().filter({ has: chat.view.locator(".num", { hasText: new RegExp(`^Home ${id}$`) }) }).hover();
  await expect(chat.view.locator(".pin.tiny.lit .num")).toHaveCSS("height", "28px");
});

test("what the map shows is chosen from one button, which a press on the map puts away", async ({ chat }) => {
  await chat.open("scene=crowd&full=1");
  await chat.landed();
  const parks = chat.button("Parks");
  await expect(parks).toBeHidden();
  await chat.view.getByText("Near a place").click();
  await expect(chat.button("Public elementary schools")).toHaveAttribute("aria-pressed", "true");
  await expect(chat.view.locator(".spot.park").first()).toBeAttached();
  await parks.click();
  await expect(parks).toHaveAttribute("aria-pressed", "false");
  await expect(chat.view.locator(".spot.park")).toHaveCount(0);
  await chat.view.locator(".map").click({ position: { x: 8, y: 200 } });
  await expect(parks).toBeHidden();
});

// Seen in ChatGPT on 2026-12-23: the map moved and was drawn again under a resting pointer, so its pin never told that the pointer left.
test("the look at a home goes away with the pointer, also when the list was drawn again meanwhile", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.landed();
  await chat.view.locator(".pin").filter({ hasText: "1912 Holly St" }).hover();
  await expect(chat.view.locator(".peek")).toBeVisible();
  await chat.button("Zoom in").evaluate((zoom) => { (zoom as HTMLElement).click(); (zoom as HTMLElement).click(); document.querySelector<HTMLElement>("[data-key='save x:1']")!.click(); }); // the map moves and the list is drawn again, at once
  await chat.rows().first().hover();
  await expect(chat.view.locator(".peek")).toHaveCount(0);
});

test("the look at a home goes when the pointer leaves the view, and when the map moves away under it", async ({ chat }) => {
  await chat.open("scene=list&full=1");
  await chat.page.addStyleTag({ content: "body.full #chat { padding-left: 200px }" }); // the chat beside the view
  await chat.landed();
  await chat.view.locator(".pin").filter({ hasText: "1912 Holly St" }).hover();
  await expect(chat.view.locator(".peek")).toBeVisible();
  await chat.page.mouse.move(60, 200);
  await expect(chat.view.locator(".peek")).toHaveCount(0);
  await chat.view.locator(".pin").filter({ hasText: "1407 Cherrywood Rd" }).hover(); // the furthest from the middle, which zooming in leaves where it is
  await expect(chat.view.locator(".peek")).toBeVisible();
  for (let i = 0; i < 3; i++) await chat.button("Zoom in").evaluate((zoom) => (zoom as HTMLElement).click());
  await expect(chat.view.locator(".peek")).toHaveCount(0);
});

test("of a big city a part is read, and the person can have more looked through", async ({ chat }) => {
  await chat.open("scene=further");
  const further = chat.button("Look through more homes");
  await expect(further).toBeVisible();
  await chat.button(/^Show \d+ more$/).click();
  await expect(chat.view.getByText("Comal Yard").first()).toBeHidden(); // it is on a page that was not read
  await further.click();
  await expect(chat.view.getByText("Comal Yard").first()).toBeVisible();
  await expect(further).toBeHidden(); // nothing is left to read
});

test("a chat app that hides the view-only part of an answer still gets the homes", async ({ chat }) => {
  await chat.open("scene=bare");
  await expect(chat.rows().first()).toContainText("Larkspur Flats");
});

test("a failed call says so in the view", async ({ chat }) => {
  await chat.open("scene=error");
  await expect(chat.view.getByText("No homes to show. Ask ChatGPT to search again.")).toBeVisible();
});

test("updates that fail end in words, with the homes still there", async ({ chat }) => {
  await chat.open("scene=broken");
  await expect(chat.view.getByText("The rest could not be loaded here. Ask ChatGPT to search again for more.")).toBeVisible({ timeout: 30_000 });
  await expect(chat.rows()).toHaveCount(3);
});

// Reported of ChatGPT (community.openai.com 1393276): calls the view makes are never passed on.
test("a view that is never handed an answer says so within a minute", async ({ chat }) => {
  await chat.page.clock.install();
  await chat.open("scene=waiting");
  await expect(chat.view.locator(".bone").first()).toBeVisible();
  await chat.page.clock.runFor(61_000);
  await expect(chat.view.getByText("No homes to show. Ask ChatGPT to search again.")).toBeVisible();
});

test("a chat app that never answers the view's calls says so within about a minute, homes still there", async ({ chat }) => {
  await chat.page.clock.install();
  await chat.open("scene=list&deaf");
  await expect(chat.rows()).toHaveCount(3);
  await expect.poll(async () => (await chat.seen()).unanswered).toContain("homes_updates"); // the minute starts when it asks
  await chat.page.clock.runFor(65_000);
  await expect(chat.view.getByText("The rest could not be loaded here. Ask ChatGPT to search again for more.")).toBeVisible();
  await expect(chat.rows()).toHaveCount(3);
});

test("a reloaded view is as the person left it, where the chat app keeps it", async ({ chat }) => {
  await chat.open("scene=list&full=1&keep");
  await chat.landed();
  await chat.button("Save Larkspur Flats").click();
  await expect.poll(() => chat.page.evaluate(() => sessionStorage.getItem("kept"))).toContain('"picked":["x:1"]');
  await chat.page.reload();
  await expect(chat.button("Save Larkspur Flats")).toHaveAttribute("aria-pressed", "true");
});

test("everything can be reached with the keyboard", async ({ chat }) => {
  await chat.open("scene=list");
  await chat.landed();
  await chat.rows().getByRole("button", { name: "Larkspur Flats", exact: true }).focus();
  await chat.page.keyboard.press("Enter");
  await expect(chat.heading("1. Larkspur Flats")).toBeVisible();
  await chat.button("All homes").focus();
  await chat.page.keyboard.press("Enter");
  await expect(chat.button("Save Larkspur Flats")).toBeVisible();
});

// Safari on an iPhone zooms the page in, and leaves it so, when a field with letters under 16 pixels is tapped.
test("on a touch screen every field has letters of 16 pixels or more", async ({ chat }, { project }) => {
  test.skip(!project.use.hasTouch, "a mouse zooms nothing in");
  await chat.open("scene=list");
  await chat.landed();
  const small = () => chat.view.locator("select, input:not([type=checkbox], [type=radio], [type=range])").evaluateAll((all) => all.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.outerHTML.slice(0, 80)));
  await expect(chat.view.locator("select").first()).toBeVisible();
  expect(await small()).toEqual([]);
  await chat.button("New search").click();
  expect(await small()).toEqual([]);
});

for (const theme of ["light", "dark"]) for (const scene of ["list", "list&full=1", "crowd&full=1", "list&new", "areas", "compare", "none"])
  test(`no accessibility fault and nothing cut off: ${scene}, ${theme}`, async ({ chat }) => {
    await chat.open(`scene=${scene}&theme=${theme}`);
    if (/^(list|crowd)/.test(scene)) await chat.landed();
    else await expect(chat.view.getByRole("heading").first()).toBeVisible();
    if (scene.endsWith("new")) await chat.button("New search").click();
    // The view is see-through and lies on the chat's own colour, which axe takes for white. A pin sits where its home is, and
    // every home and area on the map is in the list too, so pins may touch.
    await chat.view.locator("body").evaluate((body) => { body.style.background = "var(--bg)"; });
    const { violations } = await new AxeBuilder({ page: chat.page as never }).include("iframe").exclude(["iframe", ".pin"]).exclude(["iframe", ".areapin"]).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    // Places stand where they stand, as homes do: a target on a map may lie closer to the next one than 24 pixels (WCAG 2.5.8, essential).
    const faults = violations.map((v) => ({ ...v, nodes: v.nodes.filter((n) => v.id !== "target-size" || !/class="spot/.test(n.html)) })).filter((v) => v.nodes.length);
    expect(faults.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`)).toEqual([]);
    // In full screen the page is a .side that scrolls by itself.
    expect(await chat.view.locator("html, .side").evaluateAll((all) => Math.max(...all.map((e) => e.scrollWidth - e.clientWidth))), "wider than the screen").toBeLessThanOrEqual(0);
  });

// ?scene=many: 174 homes fit and the list holds twelve.
const others = (chat: Chat) => chat.view.locator(".bunch").evaluateAll((marks) => marks.reduce((n, m) => n + Number(/^([\d,]+) more/.exec((m as HTMLElement).title)?.[1]?.replace(",", "") ?? 1), 0));
test("every home that fits is on the map: numbered, or in a bunch that comes apart up close, down to a list of those in one building", async ({ chat }) => {
  await chat.open("scene=many&full=1");
  await expect(chat.heading("174 homes fit")).toBeVisible();
  const listed = await chat.rows().count();
  await expect.poll(() => others(chat)).toBe(174 - listed);
  for (let i = 0; i < 3; i++) await chat.button("Zoom out").click();
  expect(await others(chat)).toBe(174 - listed);
  const bunches = await chat.view.locator(".bunch").count();
  expect(bunches).toBeLessThan(20);
  await chat.view.locator(".bunch.many:visible").first().click();
  await expect.poll(() => chat.view.locator(".bunch").count()).toBeGreaterThan(bunches);
  expect(await others(chat)).toBe(174 - listed);
  await chat.button(/^Show 12 more/).click();
  await expect(chat.rows()).toHaveCount(listed + 12);
  await expect.poll(() => others(chat)).toBe(174 - listed - 12);
});

// Seen in ChatGPT on 2026-12-25: "+70" stood under a home's number and a dot, and only its 0 could be read.
// Each device draws the words in its own font, so what may not be covered is looked at in a wide one too. Found on 2026-12-26, when these
// tests first ran on a machine with such a font: the map took every letter to be as wide as the average one of a narrow font.
for (const font of ["usual", "wide"]) test(`the number of a bunch is never under a home's mark, near or from far off, in ${font} letters`, async ({ chat }) => {
  await chat.open(`scene=many&full=1&font=${font}`);
  await expect(chat.view.locator(".bunch").first()).toBeAttached();
  const covered = () => chat.view.locator(".map").first().evaluate((map) => {
    const seen = (what: string) => [...map.querySelectorAll<HTMLElement>(what)].filter((e) => getComputedStyle(e).visibility === "visible").map((e) => ({ text: e.textContent, box: e.getBoundingClientRect() }));
    const pins = seen(".pin .num");
    return seen(".bunch > span").filter(({ box: a }) => pins.some(({ box: b }) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1)).map((b) => b.text);
  });
  for (let i = 0; i < 4; i++) {
    await expect.poll(covered, `after ${i} steps out`).toEqual([]);
    await chat.button("Zoom out").click();
  }
});

// What lies over what on the map: numbers, prices, counts, names and distances, each by the box it is drawn in.
// Numbers and counts have an edge of 2 pixels, so two of them may meet by those and by the pixel their places are rounded to.
const onTop = (chat: Chat, full = false) => chat.view.locator(".mapbox").first().evaluate((map, full) => {
  const seen = (kind: string, what: string) => [...map.querySelectorAll<HTMLElement>(what)].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => ({ kind, says: `${kind} ${e.textContent}`, box: e.getBoundingClientRect() }));
  const all = [...seen("number", ".pin:not(.tiny, .wide) .num"), ...seen("price", ".pin.wide .num"), ...seen("count", ".bunch > span"), ...seen("name", ".spot > span:not([hidden])"), ...seen("asked", ".target span"), ...seen("miles", ".ring span"), ...seen("area", ".areapin:not(.tiny) > span:first-child")];
  // A number always shows, so it may lie on the words of the place asked for or of a circle; where no spot is free near its homes, a count lies on another one or on a home.
  const may = new Set(["number asked", "number miles", "count count", "asked miles", ...(full ? ["number count", "price count"] : [])]);
  const mark = /number|price|count/, over = (a: typeof all[number], b: typeof all[number]) => { const by = mark.test(a.kind) && mark.test(b.kind) ? 5.5 : 1;
    return a.box.left < b.box.right - by && a.box.right > b.box.left + by && a.box.top < b.box.bottom - by && a.box.bottom > b.box.top + by; };
  return all.flatMap((a, i) => all.slice(i + 1).filter((b) => !may.has(`${a.kind} ${b.kind}`) && over(a, b)).map((b) => `${a.says} on ${b.says}`));
}, full);
for (const font of ["usual", "wide"]) test(`numbers of three figures, prices, counts and names stay clear of each other on a full map, in ${font} letters`, async ({ chat, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chat.open(`scene=many&full=1&font=${font}`);
  await expect(chat.view.locator(".bunch").first()).toBeAttached();
  await expect.poll(() => onTop(chat), "twelve homes").toEqual([]);
  // Words a quarter larger, as a person may have set, are as wide as no font makes them.
  if (font === "wide") await chat.view.locator("html").evaluate((e) => { e.style.fontSize = "20px"; });
  for (const step of ["Zoom in", "Zoom in", "Zoom in"]) { await chat.button(step).click(); await expect.poll(() => onTop(chat), "twelve homes, closer").toEqual([]); }
  for (const step of ["Zoom out", "Zoom out", "Zoom out"]) await chat.button(step).click();
  const more = chat.button(/^Show \d+ more/);
  for (let n = 0; (n = await chat.rows().count()) < 120;) { await more.click(); await expect.poll(() => chat.rows().count()).toBeGreaterThan(n); }
  await expect.poll(() => onTop(chat, true), "120 homes").toEqual([]);
  await chat.button("Zoom in").click();
  await expect.poll(() => onTop(chat, true), "120 homes, closer").toEqual([]);
});

test("the places around an open home, and their distances, stay clear of prices in wide letters", async ({ chat, page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await chat.open("scene=crowd&full=1&font=wide");
  await chat.landed();
  await chat.rows().first().locator(".name").click();
  await expect(chat.view.locator(".detail")).toBeVisible();
  await expect(chat.view.locator(".ring span").first()).toBeAttached();
  await expect.poll(() => onTop(chat)).toEqual([]);
  await chat.view.locator("html").evaluate((e) => { e.style.fontSize = "20px"; }); // as in the test above
  for (const step of ["Zoom out", "Zoom in", "Zoom in"]) { await chat.button(step).click(); await expect.poll(() => onTop(chat), step).toEqual([]); }
});

test("the map places its words again when their font changes, and when one comes late", async ({ chat, page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await chat.open("scene=areas&full=1&font=usual");
  await expect(chat.view.locator(".areapin")).toHaveCount(5);
  await expect.poll(() => onTop(chat)).toEqual([]);
  const wide = () => chat.view.locator(".areapin:not(.tiny) > span:first-child").first().evaluate((e) => e.getBoundingClientRect().width), narrow = await wide();
  await page.evaluate(() => (window as unknown as { letters: (face: string) => unknown }).letters('Verdana, "DejaVu Sans"'));
  await expect.poll(wide).toBeGreaterThan(narrow + 4); // else this shows nothing
  await expect.poll(() => onTop(chat), "another font").toEqual([]);
  await page.evaluate(() => (window as unknown as { letters: (face: string) => unknown }).letters('Late, Arial, "Liberation Sans"'));
  await expect.poll(wide).toBeLessThan(narrow + 1);
  await chat.view.locator("body").evaluate(() => { const face = new FontFace("Late", 'local("Verdana"), local("DejaVu Sans")'); document.fonts.add(face); return face.load().then(() => undefined); });
  await expect.poll(wide).toBeGreaterThan(narrow + 2); // its bold is made from the regular letters, which not every machine widens as much
  await expect.poll(() => onTop(chat), "a font that came late").toEqual([]);
});

test("a home pressed on the map that was not on the list joins it and opens", async ({ chat }) => {
  await chat.open("scene=many&full=1");
  await expect(chat.view.locator(".bunch").first()).toBeAttached();
  const listed = await chat.rows().count(), alone = chat.view.locator(".bunch:not(.many)");
  for (let i = 0; i < 4 && !(await alone.count()); i++) await chat.button("Zoom in").click(); // on a low screen all are in bunches at first
  await alone.first().dispatchEvent("click");
  await expect(chat.view.locator(".detail")).toBeVisible();
  await chat.button("All homes").click();
  await expect(chat.rows()).toHaveCount(listed + 1);
});

test("a place pressed on the map draws a circle and lists the homes in it, at the distance chosen, and the whole list is a tap away", async ({ chat }) => {
  await chat.open("scene=many");
  await chat.button("Near a place").click();
  await expect(chat.view.getByRole("textbox", { name: "A place to be near" })).toBeVisible();
  const place = chat.view.locator("button.spot.school").first(), name = (await place.getAttribute("aria-label"))!.replace("Homes near ", "");
  await place.dispatchEvent("click");
  await expect(chat.view.locator(".circle")).toContainText(name);
  await expect(chat.view.locator(".ring.reach")).toContainText("1 mi");
  const fit = async () => Number(/^\d+/.exec((await chat.heading(/^\d+ homes? fits?/).textContent())!)![0]);
  await expect.poll(fit).toBeLessThan(174);
  const wide = await fit();
  await chat.view.getByRole("combobox", { name: `How far from ${name}` }).selectOption("0.5");
  await expect(chat.view.locator(".ring.reach")).toContainText("0.5 mi");
  await expect.poll(fit).toBeLessThan(wide);
  await expect.poll(() => chat.onScreen()).toContain(name);
  await chat.button(`Leave ${name} and go back to the whole list`).click();
  await expect(chat.heading("174 homes fit")).toBeVisible();
  await expect(chat.view.locator(".circle, .ring.reach")).toHaveCount(0);
});

test("an empty circle offers the next two distances, and the map goes with it", async ({ chat }) => {
  await chat.open("scene=many");
  await chat.button("Near a place").click();
  await chat.view.getByRole("textbox", { name: "A place to be near" }).fill("100 Main St"); // miles from every home
  await chat.button("Find it").click();
  // How much of the map the circle takes up: 0.55 on the lowest screen to 0.8 when the map was drawn to it, half or twice that when the map stayed.
  const share = () => chat.view.locator(".ring.reach").evaluate((n) => { const { width, height } = n.closest(".mapbox")!.getBoundingClientRect(); return (2 * parseFloat(getComputedStyle(n).getPropertyValue("--r"))) / Math.min(width, height); });
  await expect(chat.heading(/^No home/)).toBeVisible();
  await expect(chat.view.locator(".ring.reach")).toContainText("1 mi");
  await chat.view.getByRole("combobox", { name: "How far from 100 Main St" }).selectOption("0.5");
  await expect(chat.view.locator(".ring.reach")).toContainText("0.5 mi");
  await expect(chat.button(/^Look within /)).toHaveCount(2);
  await expect.poll(share).toBeGreaterThan(0.5);
  await chat.button("Look within 1 mi of 100 Main St").click();
  await expect(chat.view.locator(".ring.reach")).toContainText("1 mi");
  await expect(chat.heading(/^No home/)).toBeVisible();
  await expect.poll(share).toBeLessThan(1);
  await expect.poll(share).toBeGreaterThan(0.5);
  await chat.button("Look within 2 mi of 100 Main St").click();
  await expect(chat.heading("1 home fits")).toBeVisible();
});

test("a place can be written down: by its name, or as an address", async ({ chat }) => {
  await chat.open("scene=many");
  await chat.button("Near a place").click();
  const box = chat.view.getByRole("textbox", { name: "A place to be near" });
  await box.fill("park");
  await box.press("Enter");
  await chat.view.locator("[data-key^=hit]").first().click();
  await expect(chat.view.locator(".circle")).toContainText(/park/i);
  await chat.button(/^Leave /).click();
  await chat.view.locator("summary", { hasText: "Near a place" }).click();
  await box.fill("100 Main St");
  await chat.button("Find it").click();
  await expect(chat.view.locator(".circle")).toContainText("100 Main St");
  await expect(chat.view.locator(".target")).toContainText("100 Main St");
});

test("when far more fit than fit on a list, one more wish leaves as many as it says", async ({ chat }) => {
  await chat.open("scene=many&full=1");
  const wish = chat.button(/^Up to \$[\d,]+: \d+ homes$/), left = Number(/: (\d+)/.exec((await wish.textContent())!)![1]);
  await wish.click();
  await expect(chat.heading(`${left} homes fit`)).toBeVisible();
});

// Found on 2026-12-26 in ChatGPT, on the version that was sent.
test("the arrow of the sort menu stands clear of its edge, and the wishes clear of the button above them", async ({ chat }) => {
  await chat.open("scene=many");
  const sort = chat.view.getByRole("combobox", { name: "Sort" }), look = await sort.evaluate((e) => {
    const s = getComputedStyle(e); return { own: s.appearance, room: parseFloat(s.paddingRight), arrow: s.backgroundImage.includes("gradient") }; });
  expect(look.own, "a browser draws its own arrow on the round edge").toBe("none");
  expect(look.arrow).toBe(true);
  expect(look.room).toBeGreaterThanOrEqual(26);
  const more = (await chat.button(/^Show \d+ more/).boundingBox())!, next = (await chat.view.getByText("One more wish leaves fewer:").boundingBox())!;
  expect(next.y - more.y - more.height).toBeGreaterThanOrEqual(12);
});

const CREDITED = { json: { version: 8, layers: [{ id: "x", type: "line", source: "x" }],
  sources: { x: { type: "geojson", attribution: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", data: { type: "FeatureCollection", features: [] } } } } };
test("the sort menu shows that it opens in forced colours, and its order whole where the menu cannot size itself", async ({ chat, page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await chat.open("scene=many");
  const sort = chat.view.getByRole("combobox", { name: "Sort" });
  expect(await sort.evaluate((e) => getComputedStyle(e).appearance)).toBe("auto");
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 390, height: 720 });
  // An older browser: the rules below @supports (field-sizing: content) are not there.
  const cut = await sort.evaluate((e: HTMLSelectElement) => {
    for (const sheet of document.styleSheets) for (let i = sheet.cssRules.length - 1; i >= 0; i--) if (sheet.cssRules[i] instanceof CSSSupportsRule
      && sheet.cssRules[i]!.cssText.includes("field-sizing")) sheet.deleteRule(i);
    const whole = e.cloneNode() as HTMLSelectElement;
    whole.append(new Option(e.selectedOptions[0]!.text)); whole.style.cssText = "position:absolute;min-width:0;max-width:none;width:max-content";
    e.after(whole);
    const by = whole.offsetWidth - e.offsetWidth;
    whole.remove();
    return by;
  });
  expect(cut).toBeLessThanOrEqual(0);
});

for (const width of [390, 647]) test(`no count of homes lies under the map's credits on a map ${width} wide`, async ({ chat, page }) => {
  await page.route("https://tiles.openfreemap.org/styles/**", async (route) => { await new Promise((go) => setTimeout(go, 2500)); await route.fulfill(CREDITED); }); // after the homes
  await page.setViewportSize({ width, height: 630 });
  await chat.open("scene=many&full=1");
  await expect(chat.view.locator(".maplibregl-ctrl-attrib")).toBeVisible();
  await expect(chat.view.locator(".bunch").first()).toBeAttached();
  const under = () => chat.view.locator(".map").first().evaluate((map) => {
    const c = map.querySelector(".maplibregl-ctrl-attrib")!.getBoundingClientRect();
    return [...map.querySelectorAll<HTMLElement>(".bunch > span")].filter((e) => e.checkVisibility({ visibilityProperty: true })).filter((e) => {
      const b = e.getBoundingClientRect(); return b.left < c.right - 1 && b.right > c.left + 1 && b.top < c.bottom - 1 && b.bottom > c.top + 1; }).map((e) => e.textContent);
  });
  for (let near = 0; near < 5; near++) { await expect.poll(under, `${near} times closer`).toEqual([]); await chat.button("Zoom in").click(); }
  const fold = chat.view.locator(".maplibregl-ctrl-attrib-button");
  await fold.click();
  await chat.button("Zoom out").click();
  await fold.click();
  await expect.poll(under, "opened again").toEqual([]);
});

test("a home that two sites list says where they differ", async ({ chat }) => {
  await chat.open("scene=many&full=1");
  await chat.rows().first().locator(".name").click();
  await expect(chat.view.getByText("Coldwell Banker says 1,350 sq ft and Xome says 1,100 sq ft.")).toBeVisible();
  await expect(chat.view.getByText(/Coldwell Banker says 3 bedrooms and Xome says 2 bedrooms/)).toBeVisible();
});

// Found on 2026-12-25 by looking at pictures of every screen, at the width of a phone and of the smallest one.
const STREETS = { json: { version: 8, sources: {}, layers: [] } }; // a street map with nothing on it, which is measured as the real one is
const DRAWN = [{ streets: false, font: "usual" }, { streets: true, font: "own" }, { streets: false, font: "wide" }], drawn = ({ streets, font }: typeof DRAWN[number]) => `${streets ? "with" : "without"} streets, in ${font} letters`;
for (const how of DRAWN) for (const width of [320, 390]) test(`on a screen ${width} wide every word and mark can be read and pressed, ${drawn(how)}`, async ({ chat, page }) => {
  const { streets, font } = how;
  if (streets) await page.route("https://tiles.openfreemap.org/styles/**", (route) => route.fulfill(STREETS));
  await page.setViewportSize({ width, height: 720 });
  type Side = { left: number; right: number; top: number; bottom: number };
  const under = () => chat.view.locator(".map").first().evaluate((map) => {
    const box = (e: Element) => e.getBoundingClientRect(), seen = (what: string) => [...document.querySelectorAll<HTMLElement>(what)].filter((e) => e.checkVisibility({ visibilityProperty: true }));
    const over = (a: Side, b: Side) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    const lids = [...seen(".mapbox > .layers, .mapbox > .zoom, .mapbox > button"), ...map.querySelectorAll(".target")];
    return seen(".pin .num").filter((pin) => lids.some((lid) => over(box(pin), box(lid))) || box(pin).top < box(map).top).map((pin) => pin.textContent);
  });
  for (const scene of ["list", "crowd", "list&full=1", "crowd&full=1"]) {
    await chat.open(`scene=${scene}&font=${font}`);
    await chat.landed();
    await expect(chat.view.locator(".ground canvas")).toHaveCount(streets ? 1 : 0);
    await expect.poll(under, `homes under a button or on the place asked for: ${scene}`).toEqual([]);
    expect(await chat.view.locator("html").evaluate((e) => e.scrollWidth - e.clientWidth), `the page moves sideways: ${scene}`).toBe(0);
    const short = await chat.view.locator("body").evaluate((body) => {
      const sort = body.querySelector("select")!, whole = sort.cloneNode() as HTMLSelectElement;
      whole.append(new Option(sort.selectedOptions[0]!.text)); whole.style.cssText = "position:absolute;max-width:none;width:max-content";
      sort.after(whole);
      const cut = whole.offsetWidth - sort.offsetWidth;
      whole.remove();
      const words = [...body.querySelectorAll(".walk")].flatMap((walk) => { const at = [...walk.querySelectorAll(".tickmark")].map((t) => { const r = document.createRange(); r.selectNodeContents(t); return r.getBoundingClientRect(); });
        return at.slice(1).map((r, i) => r.left - at[i]!.right); });
      return { sort: Math.max(0, cut), lines: new Set([...body.querySelectorAll(".controls > *")].map((e) => Math.round(e.getBoundingClientRect().top / 20))).size, wide: [...body.querySelectorAll(".pad *, .side *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length, miles: words.filter((gap) => gap < 2).length, switch: [...body.querySelectorAll(".kind")].filter((k) => (k as HTMLElement).offsetHeight > 46).length };
    });
    expect(short, scene).toEqual({ sort: 0, lines: font === "usual" && width === 390 && scene.endsWith("full=1") ? 1 : expect.any(Number), wide: 0, miles: 0, switch: 0 });
  }
  await chat.view.locator(".layers summary").click();
  const last = chat.button("Groceries"), at = (await last.boundingBox())!, frame = (await page.locator("iframe").boundingBox())!;
  expect(await last.evaluate((b, p) => b.contains(document.elementFromPoint(p.x, p.y)), { x: at.x - frame.x + at.width - 8, y: at.y - frame.y + at.height / 2 })).toBe(true);
  await chat.open(`scene=areas&rent&font=${font}`); // the homes of one area, drawn on its ground
  await chat.button("See homes to rent in 78702").click();
  await chat.landed();
  await expect.poll(under, "homes of an area").toEqual([]);
  if (width < 390) return; // two homes side by side need more than the smallest screen has: there the table is pushed sideways
  await chat.open(`scene=compare&font=${font}`);
  await expect(chat.view.locator("table")).toBeVisible();
  expect(await chat.view.locator(".scroll").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(await chat.view.getByRole("row", { name: /^Price/ }).locator("td > *, td").first().evaluate((e) => e.getClientRects().length)).toBe(1);
});

test("an area around the very place asked for keeps its name on the map", async ({ chat }) => {
  await chat.open("scene=areas&inside");
  const pin = chat.view.locator(".areapin").filter({ hasText: "78702" }), target = chat.view.locator(".target");
  await expect(pin).toBeVisible();
  const [a, b] = [(await pin.boundingBox())!, (await target.boundingBox())!];
  expect(Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(30); // else this shows nothing
  await expect(pin).not.toHaveClass(/tiny/);
});

// Found on 2026-12-25 on the second look at every picture.
for (const how of DRAWN) for (const [width, height] of [[320, 640], [390, 844], [648, 640]] as const) test(`the names of areas cover neither each other, the place asked for nor a button, ${width} wide, ${drawn(how)}`, async ({ chat, page }) => {
  const { streets, font } = how;
  if (streets) await page.route("https://tiles.openfreemap.org/styles/**", (route) => route.fulfill(STREETS));
  await page.setViewportSize({ width, height });
  for (const scene of ["areas", "areas&full=1"]) {
    await chat.open(`scene=${scene}&font=${font}`);
    await expect(chat.view.locator(".areapin")).toHaveCount(5);
    await expect(chat.view.locator(".ground canvas")).toHaveCount(streets ? 1 : 0);
    await expect.poll(() => chat.view.locator(".mapbox").first().evaluate((map) => {
      const seen = (what: string) => [...map.querySelectorAll<HTMLElement>(what)].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => ({ words: e.textContent, box: e.getBoundingClientRect() }));
      const names = seen(".areapin:not(.tiny) > span:first-child"), rest = [...names, ...seen(".target, .target span, .ring.reach span, .layers, .zoom"), ...seen(".mapbox > button")];
      return { dots: map.querySelectorAll(".areapin.tiny").length, over: names.flatMap((a) => rest.filter((b) => a !== b && a.box.left < b.box.right - 1 && a.box.right > b.box.left + 1 && a.box.top < b.box.bottom - 1 && a.box.bottom > b.box.top + 1).map((b) => `${a.words} on ${b.words}`)) };
    }), scene).toEqual({ dots: width === 320 && scene !== "areas" ? expect.any(Number) : 0, over: [] }); // the smallest screen has no room for all five names
    if (scene === "areas") continue;
    const away = () => chat.view.locator(".mapbox").first().evaluate((map) => { // a name off the map, or on another area's ground
      const all = map.getBoundingClientRect(), grounds = [...map.querySelectorAll("svg g")].filter((g) => g.querySelector("circle")).reverse(); // the first area is drawn last
      return [...map.querySelectorAll<HTMLElement>(".areapin")].flatMap((pin, i) => {
        if (pin.classList.contains("tiny") || !pin.checkVisibility({ visibilityProperty: true })) return [];
        const b = pin.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        const own = [...grounds[i]!.querySelectorAll("circle")].some((c) => { const r = c.getBoundingClientRect(); return Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y) <= r.width / 2 + 2; });
        return own && x > all.left && x < all.right && y > all.top && y < all.bottom ? [] : [pin.textContent];
      });
    });
    expect(await away(), "as it opens").toEqual([]);
    await chat.button("Zoom out").click();
    await expect.poll(away, "from further off").toEqual([]);
  }
});

test("a card in the chat has one ground, also behind the names of the rows that stay in sight", async ({ chat }) => {
  await chat.open("scene=compare&theme=dark");
  await expect(chat.view.locator("table")).toBeVisible();
  const [ground, names] = await chat.view.locator("body").evaluate((body) => [getComputedStyle(body).backgroundColor, getComputedStyle(body.querySelector("tbody th")!).backgroundColor]);
  expect(ground).toBe(names);
});
