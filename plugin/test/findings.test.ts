// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the topmost one first (docs/internal/improvement-loop.md): new ones go on top, and one with a day it is due stands above the rest.
// To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test, type TestContext } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import { branch } from "../review/lib.js";
import { browser_is_here, counts_on_the_map } from "./map_marks.js";

const open = process.env.FINDINGS ? test : test.fails;
// A test that cannot run says nothing about the fault: it is skipped, and with FINDINGS set it says what is missing.
const here = (context: TestContext, there: boolean, what: string) => {
  if (!there && process.env.FINDINGS) throw new Error(`NOT RUN: ${what} is not here`);
  return there || context.skip(`NOT RUN: ${what} is not here`);
};

// 2026-12-31, found by the reader of the change that took the counts off the place asked for (test/map_marks.test.ts): that test draws
// "Near a place" without its arrow. With the arrow, as the page draws it, the button is 20 pixels wider and 8 counts lie on each other where
// 2 did. A margin round each count made it worse (15, 28) and finer steps did nothing (7): on a phone there are more counts than room, so the
// mend is most likely in bunch(), which should put together counts that stand closer than a count is wide.
open("with the button as the page draws it, no more counts of homes lie on each other than before", async (context) => {
  if (!here(context, browser_is_here, "Chromium (CHROMIUM names one)")) return;
  const found = await counts_on_the_map(false, true);
  expect(found.homes).toBeGreaterThanOrEqual(6276);
  expect(found).toMatchObject({ on_something: 0, on_a_home: 0 });
  expect(found.on_each_other).toBeLessThanOrEqual(2);
  expect(found.off_the_map).toBeLessThanOrEqual(11);
}, 90_000);

// 2026-12-24: `npm run review` has said this on main since the check was written, and nobody acted on it.
open("the sitemap extension is put to its job", async () => {
  expect((await chosen_stack(branch("HEAD"))).map((lead) => lead.text)).toEqual([]);
});

// 2026-12-24: seen when the long lines were broken. widget.ts draws every screen and keeps what all of them share at its top: parting it
// needs a place for that first. (homes.ts was the other one; what the tools take and give now stands in shapes.ts.)
open("no file of TypeScript is over 1,000 lines", () => {
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  const long = ["src", "web"].flatMap((folder) => readdirSync(`${plugin}${folder}`).filter((file) => file.endsWith(".ts"))
    .map((file) => [`${folder}/${file}`, readFileSync(`${plugin}${folder}/${file}`, "utf8").split("\n").length] as const)).filter(([, lines]) => lines > 1000);
  expect(long).toEqual([]);
});
