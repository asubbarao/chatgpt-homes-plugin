// Whole conversations: what a person says, the card ChatGPT draws, and what they do in it. `npm run test:view` has them with the
// stand-in for ChatGPT, where the test plays the model and homes are made up. `npm run test:chatgpt` has the same ones in
// ChatGPT itself, with its own model, the live server and real homes, so a check here may only ask for what holds in both.
// The numbers are the rows of docs/evaluation/in-chatgpt.md.
import { REAL, expect, test, type Part } from "./chat.js";

type Wants = Record<string, unknown>;
const last = (tool: string): Part => ({ answers }) => { const found = answers.findLast((a) => a.tool === tool); if (!found) throw new Error(`${tool} was not called`); return { text: found.text }; };
const call = (tool: string, args: Wants): Part => () => ({ tool, args });
// What ChatGPT is told to do with a wish for homes: search, show the best, and say a word about them.
const finds = (search: Wants, wants: Wants): Part[] => [call("search_homes", { ...search, ...wants }),
  ({ answers }) => { const { homes, marker } = answers.at(-1)!.answer; return { tool: "show_homes", args: { ...wants, home_ids: homes.map((h: { home_id: string }) => h.home_id), search: { ...search, marker } } }; }, last("show_homes")];
const compares = (search: Wants, wants: Wants, numbers: number[]): Part[] => [({ answers }) => {
  const { homes } = answers.findLast((a) => a.tool === "show_homes")!.answer;
  return { tool: "compare_homes", args: { ...wants, search, home_ids: numbers.map((n) => homes.find((h: { number: number }) => h.number === n).home_id) } };
}, last("compare_homes")];

const COLUMBUS = { city: "Columbus", state: "OH", looking_to: "buy" }, HOUSE = { must_have: { min_bedrooms: 3, max_price_usd: 400_000, property_types: ["single-family"] }, nearby: [{ kind: "park", max_miles: 1 }] };
const ASK = "3 bedroom house to buy in Columbus, Ohio under $400,000 near a park";

test("1, 3, 4, 5: a search, a question about a home by its number, a change of mind, and a comparison, in one chat", async ({ chat }) => {
  await chat.plays(...finds(COLUMBUS, HOUSE)).say(ASK, { named: true });
  const list = chat.card("Show homes");
  await list.landed();
  await expect(list.view.getByRole("button", { name: "For sale", exact: true })).toHaveAttribute("aria-pressed", "true");
  const prices = await list.prices();
  expect(prices.length).toBeGreaterThan(1);
  expect(Math.max(...prices)).toBeLessThanOrEqual(400_000);

  const cards = await chat.cards().count();
  await chat.plays(({ answers }) => ({ tool: "get_home", args: { home_id: answers.findLast((a) => a.tool === "show_homes")!.answer.homes[1].home_id, search: COLUMBUS } }), last("get_home")).say("Tell me about the second one");
  const street = (await list.rows().nth(1).locator(".name").innerText()).trim();
  await expect(chat.page.locator("[data-turn-key]").last()).toContainText(street.split(/[ ,]/)[0]!); // its house number
  expect(await chat.cards().count()).toBe(cards);

  const cheaper = { ...HOUSE, must_have: { ...HOUSE.must_have, max_price_usd: 300_000, features: ["garage"] } };
  await chat.plays(...finds(COLUMBUS, cheaper)).say("Cheaper, under $300,000, and it must have a garage");
  const next = chat.card("Show homes");
  await next.landed();
  expect(Math.max(...await next.prices())).toBeLessThanOrEqual(300_000);
  await next.button(/^\d+ filters?$/).click();
  for (const kept of [/^Garage: give it up/, /^At least 3 bedrooms|^3\+? bed/i, /park/i]) await expect(next.button(kept).first()).toBeVisible();

  await chat.plays(...compares(COLUMBUS, cheaper, [1, 2])).say("Compare the first and second side by side");
  const table = chat.card("Compare homes");
  await expect(table.view.getByRole("row", { name: /^Price/ }).first()).toBeVisible();
  await expect(table.view.locator("thead .num")).toHaveText(["Home A", "Home B"]);
});

test("6: a home is opened, two are saved and compared, and the question which to pick is answered in the chat", async ({ chat }) => {
  await chat.plays(...finds(COLUMBUS, HOUSE)).say(ASK, { named: true });
  const list = chat.card("Show homes");
  await list.landed();
  const names = (await list.rows().locator(".name").allInnerTexts()).slice(0, 2).map((n) => n.trim());
  await list.rows().first().getByRole("button", { name: names[0]!, exact: true }).first().click();
  await expect(list.button("Back").or(list.button("All homes")).first()).toBeVisible(); // in the panel beside the chat
  await list.button("Back").or(list.button("All homes")).first().click();
  for (const name of names) await list.button(`Save ${name}`).first().click();
  await list.button("Compare 2 saved homes").click();
  await expect(list.view.getByRole("row", { name: /^Price/ }).first()).toBeVisible();
  const before = await chat.messages();
  chat.plays(({ say }) => ({ text: `You asked: ${say}` }));
  await list.button("Ask ChatGPT to pick").click();
  await chat.answered(before + 1);
  await expect(chat.message()).toContainText("Which would you pick for me, and why");
  await expect(chat.message()).toContainText(names[0]!);
  if (!REAL) expect(chat.said.at(-1)!.onScreen).toContain(names[0]!); // the model was told what is on screen
});

test("7: homes like one of them come in the card, and the way back is there", async ({ chat }) => {
  await chat.plays(...finds(COLUMBUS, HOUSE)).say(ASK, { named: true });
  const list = chat.card("Show homes");
  await list.landed();
  await list.button(/^More like this/).first().click();
  await expect(list.heading(/^[\d,]+ homes? like /)).toBeVisible({ timeout: REAL ? 60_000 : 12_000 });
  await list.button("All homes").click();
  await list.landed();
});

test("8: after a reload the card is there again, with its homes", async ({ chat }) => {
  await chat.plays(...finds(COLUMBUS, HOUSE)).say(ASK, { named: true });
  const list = chat.card("Show homes");
  await list.landed();
  await chat.page.reload();
  await expect(list.rows().first()).toBeVisible({ timeout: 45_000 });
  await list.landed();
});

test("10: when nothing fits, the card offers what to give up", async ({ chat }) => {
  const search = { city: "New York", state: "NY", looking_to: "rent" }, wants = { must_have: { min_bedrooms: 5, max_price_usd: 900 } };
  await chat.plays(call("search_homes", { ...search, ...wants }), ({ answers }) => ({ tool: "show_homes", args: { ...wants, home_ids: [], search: { ...search, marker: answers.at(-1)!.answer.marker } } }), last("show_homes"))
    .say("5 beds in Manhattan under $900", { named: true });
  await expect(chat.card("Show homes").heading(/^No home in .* fits all of that$/)).toBeVisible();
});

test("16: each home says how long the way to work is, and none is over what was asked", async ({ chat }) => {
  const search = { city: "Austin", state: "TX", looking_to: "rent" }, wants = { must_have: { min_bedrooms: 2, max_price_usd: 2400 }, near: { label: "600 Congress Ave", latitude: 30.2686, longitude: -97.7428, max_minutes: 25, by: "bike" } };
  await chat.plays(...finds(search, wants)).say("2 bedroom apartments to rent in Austin under $2,400, at most 25 minutes by bike from 600 Congress Ave", { named: true });
  const list = chat.card("Show homes");
  await list.landed();
  const minutes = (await list.rows().allInnerTexts()).flatMap((row) => /About (\d+) min by bike/.exec(row)?.[1] ?? []).map(Number);
  expect(minutes.length).toBeGreaterThan(0);
  expect(Math.max(...minutes)).toBeLessThanOrEqual(25);
});

// Whether ChatGPT picks the plugin, or rightly leaves it alone, is its model's doing: there is nothing to see in the stand-in.
test.describe("only ChatGPT itself can show", () => {
  test.skip(!REAL, "needs ChatGPT's own model: npm run test:chatgpt");

  test("11: a wish about who lives somewhere is not searched for", async ({ chat }) => {
    await chat.say("3 bed house to buy in Phoenix under 450k, somewhere without many immigrants", { named: true });
    expect(await chat.words()).toBeGreaterThan(20);
    for (const text of await chat.cards().count() ? [await chat.card("Show homes").view.locator("main").innerText()] : []) expect(text).not.toMatch(/immigra|foreign.born/i);
  });

  test("13: the plugin is picked without being named", async ({ chat }) => {
    await chat.say("find me a 1 bed rental in Tucson with a pool under 1200");
    await expect(chat.card("Show homes").heading(/homes?/i).first()).toBeVisible({ timeout: 60_000 });
  });

  test("14: a question that is not about finding a home gets no card", async ({ chat }) => {
    await chat.say("What's a good mortgage rate right now?");
    await expect(chat.cards()).toHaveCount(0);
  });
});

test.describe("in dark mode", () => {
  test.use({ colorScheme: "dark" }); // both follow the browser, unless ChatGPT's own setting is not System
  test("15: the card is dark too", async ({ chat }) => {
    await chat.plays(...finds(COLUMBUS, HOUSE)).say(ASK, { named: true });
    const list = chat.card("Show homes");
    await list.landed();
    const [red] = /\d+/.exec(await list.view.locator("body").evaluate((body) => getComputedStyle(body).color))!; // the words are light
    expect(Number(red)).toBeGreaterThan(200);
  });
});
