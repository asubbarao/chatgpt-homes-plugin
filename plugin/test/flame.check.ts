// The flame graph's page on a phone and a computer: it opens, a bar can be tapped down to its SQL, and nothing runs off the side.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const SQL = "CREATE ROUTE r AS WITH near AS (SELECT ')' AS a -- it's )\n  FROM homes), best AS (FROM near) FROM best";
const page = (against: string | null) => {
  const names = ["a question", "/homes/rank", "Planning", "Running", "step near", "Sort"], file = join(mkdtempSync(join(tmpdir(), "flame-page-")), "flame.html");
  const data = { names, stacks: [[[0, 1, 2], [30, 31], against ? [30, 31] : []], [[0, 1, 3, 4, 5], [90, 91], against ? [40, 41] : []]], routes: { "/homes/rank": { file: "db/x.sql", line: 3, sql: SQL, said: "Puts homes in order." } },
    steps: {}, commit: "abc1234", against, when: "today", rounds: "2 rounds" };
  writeFileSync(file, readFileSync("perf/flame.html", "utf8").replace("/*DATA*/null", () => JSON.stringify(data)));
  return `file://${file}`;
};
test("a bar opens down to the part of the SQL it stands for", async ({ page: tab }) => {
  await tab.goto(page(null));
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("Planning the SQL is 25% of the database's time, and /homes/rank takes the most");
  await tab.locator("#graph button", { hasText: "Running" }).click();
  await tab.locator("#inside button", { hasText: "step near" }).click();
  await expect(tab.locator("mark")).toHaveText("near AS (SELECT ')' AS a -- it's )\n  FROM homes)");
  await expect(tab.locator("#link a")).toHaveAttribute("href", /abc1234\/db\/x\.sql#L3$/);
  await tab.getByRole("button", { name: "By question" }).click();
  await expect(tab.locator("#inside button")).toContainText(["a question"]);
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("a comparison says what became slower", async ({ page: tab }) => {
  await tab.goto(page("def5678"));
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText("50 ms slower than def5678, out of 71 ms");
  await tab.locator("#graph button", { hasText: "Planning" }).click();
  await expect(tab.locator("#amount")).toContainText("No real change");
});
