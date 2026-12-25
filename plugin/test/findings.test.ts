// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the oldest one first (docs/internal/improvement-loop.md). To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import { branch } from "../review/lib.js";

const open = process.env.FINDINGS ? test : test.fails;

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

// 2026-12-25: alok's SQL rules are rows (review/sql_rules.json) that stop a merge for the lines a branch writes. What the server runs was
// brought under them that day (test/review.test.ts keeps it so). The steps that build the map and the crawl of the documents still break
// three: count(*) and count() (18 lines), comma joins and joins ON true (104, of which 91 are the ON true of db/static/questions.sql), AS MATERIALIZED with no measurement beside it (8); VALUES writes rows in 12 places,
// most in the map's checks and questions. A rewrite there is proved by building the map again, old against new, which takes a computer with spatial.
open("no step that builds the map breaks a SQL rule a merge waits for", async () => {
  const { BUILT, allowed, judge } = await import("../review/checks/sql_rules.js"), { sqlFiles } = await import("../review/format_sql.js");
  const left = sqlFiles().filter(([path]) => path.startsWith("db/") && BUILT.test(path))
    .flatMap(([path, text]) => judge(path, text).filter((hit) => hit.level === "block" && !allowed(hit.text)).map((hit) => `${hit.id} ${path}:${hit.line}`));
  expect(left).toEqual([]);
});

// 2026-12-25: found when the rules began to read a query over its line breaks. The server reads this view from a file that belongs to the
// map (a change to db/static/*.sql makes it go back to the map in its image), so it is rewritten with the next map, as unnest([{...}]).
open("the list of facts a search can ask for is not written with VALUES", async () => {
  const { allowed, judge } = await import("../review/checks/sql_rules.js"), { sqlFiles } = await import("../review/format_sql.js");
  const [path, text] = sqlFiles().find(([path]) => path === "db/static/read.sql")!;
  expect(judge(path, text).filter((hit) => hit.id === "values_rows" && !allowed(hit.text)).map((hit) => hit.line)).toEqual([]);
});
