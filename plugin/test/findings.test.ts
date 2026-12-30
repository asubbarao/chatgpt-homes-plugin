// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the topmost one first (docs/internal/improvement-loop.md): new ones go on top, and one with a day it is due stands above the rest.
// To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import { branch } from "../review/lib.js";
import { browser_is_here, counts_on_the_map } from "./map_marks.js";

const open = process.env.FINDINGS ? test : test.fails;

// 2026-12-30, a bet of the slow loop, due 2027-01-06 (loop/ledger.jsonl, 2026-12-30-repeats-1): 132 of the counts drawn lie on something, 74 of them
// on the name of the place asked for. Handing `lids` on to placeRest() alone brings that to 10, but then 15 counts lie on each other in place of 2.
// Without a browser this cannot be seen, so there it is skipped and says nothing.
open("no count of homes lies on the place asked for, the miles on a circle or a button", async (context) => {
  if (!browser_is_here) return context.skip();
  const found = await counts_on_the_map();
  expect(found.drawn).toBeGreaterThan(1000);
  expect(found.on_something).toBeLessThanOrEqual(10);
  expect(found.on_each_other).toBeLessThanOrEqual(4);
}, 90_000);

// 2026-12-30, a bet of the slow loop, due 2027-01-06 (loop/ledger.jsonl, 2026-12-30-seeker-1): "within 30 minutes of 78701" leaves out 78701.
// The minutes come from the source, or the dictionary (db/static/5_derive.sql) calls them an estimate. People get it with the next map that goes live.
open("every ZIP code others can drive to has a drive time to itself", () => {
  const sql = `WITH drives AS (FROM read_parquet('db/static/data/ask/drive_times.parquet')),
    itself AS (SELECT to_zip_code FROM drives WHERE from_zip_code = to_zip_code AND minutes > 0)
    SELECT count(*) FROM read_parquet('db/static/data/ask/areas.parquet') WHERE kind = 'zip' AND people > 0
      AND zip_code IN (SELECT to_zip_code FROM drives) AND zip_code NOT IN (FROM itself)`;
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const missing = execFileSync(process.env.DUCKDB ?? "duckdb", ["-init", "/dev/null", "-no-agent", "-noheader", "-list", "-c", sql], { cwd: root, encoding: "utf8" });
  expect(Number(missing)).toBe(0);
});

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
