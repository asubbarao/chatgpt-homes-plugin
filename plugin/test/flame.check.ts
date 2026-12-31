// The flame graph's page on a phone and a computer: it opens, a bar can be tapped down to its SQL, and nothing runs off the side.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const SQL = "CREATE ROUTE r AS WITH near AS (SELECT ')' AS a -- it's )\n  FROM homes), best AS (FROM near) FROM best";
const page = (against: string | null) => {
  const names = ["a question", "/homes/rank", "Planning", "Running", "step near", "Sort", "step far"], file = join(mkdtempSync(join(tmpdir(), "flame-page-")), "flame.html");
  const data = { names, stacks: [[[0, 1, 2], [30, 31], against ? [30, 31] : []], [[0, 1, 3, 4, 5], [90, 91], against ? [40, 41] : []], [[0, 1, 3, 6, 5], [8, 8], against ? [8, 8] : []]], routes: { "/homes/rank": { file: "db/x.sql", line: 3, sql: SQL, said: "Puts homes in order." } },
    steps: {}, commit: "abc1234", against, when: "today", rounds: "2 rounds" };
  writeFileSync(file, readFileSync("perf/flame.html", "utf8").replace("/*DATA*/null", () => JSON.stringify(data)));
  return `file://${file}`;
};
test("a bar opens down to the part of the SQL it stands for", async ({ page: tab }) => {
  await tab.goto(page(null));
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("Planning the SQL is 24% of the database's time, and /homes/rank takes the most");
  await tab.locator("#graph button", { hasText: "Running" }).click();
  await tab.locator("#inside button", { hasText: "step near" }).click();
  await expect(tab.locator("mark")).toHaveText("near AS (SELECT ')' AS a -- it's )\n  FROM homes)");
  await expect(tab.locator("#link")).toContainText("The marked part is step near.");
  await expect(tab.locator("#link a")).toHaveAttribute("href", /abc1234\/db\/x\.sql#L3$/);
  await tab.locator("#graph button", { hasText: "Running" }).click();
  await expect(tab.locator("#graph [aria-current]"), "the keyboard stays where it was").toBeFocused();
  await tab.locator("#inside button", { hasText: "step far" }).click();
  await expect(tab.locator("mark")).toHaveCount(0);
  await expect(tab.locator("#link"), "nothing is said to be marked").toContainText("Step far is not written here by that name.");
  await tab.getByRole("button", { name: "By question" }).click();
  await expect(tab.locator("#inside button")).toContainText(["a question"]);
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("a comparison says what became slower", async ({ page: tab }) => {
  await tab.goto(page("def5678"));
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("50 ms slower than def5678, out of 79 ms");
  await tab.locator("#graph button", { hasText: "Planning" }).click();
  await expect(tab.locator("#amount")).toContainText("No real change");
});
