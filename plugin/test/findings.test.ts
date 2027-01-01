// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the topmost one first (docs/internal/improvement-loop.md): new ones go on top, and one with a day it is due stands above the rest.
// To see why each one fails: node build.mjs && FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import type { Watched } from "../perf/profiler.js";
import { scenario } from "../perf/scenario.js";
import { branch } from "../review/lib.js";
import { Quack } from "../src/quack.js";
import type { Wants } from "../src/shapes.js";
import { database, Homes, webbed } from "./database.js";

const open = process.env.FINDINGS ? test : test.fails;

// Due 2027-01-08. A bet of the slow loop (loop/ledger.jsonl, 2027-01-01-seeker-1): "No pets allowed" names nothing (features_named in
// db/7_criteria.sql), so a listing that refuses pets is shown to somebody with a dog as one that does not say. home_meets knows a way to say no:
// not_<name>. A line may refuse one animal and take the other, or speak only of a fee or of size: that refuses nobody more than it says.
open("a listing that refuses pets, dogs or cats misses the wish for them", async () => {
  const load = new Homes(await database()), wishes = ["pets_allowed", "dogs_allowed", "cats_allowed"] as const;
  const M = "missed", MET = "met", NO = "not missed"; // what each line says of a wish for pets, for dogs and for cats
  const lines: Record<string, [string, string, string]> = {
    "No pets allowed": [M, M, M], "No pets": [M, M, M], "Pets not allowed": [M, M, M], "Pets allowed: no": [M, M, M], "Pet policy: no pets allowed": [M, M, M], "Sorry, no pets allowed": [M, M, M],
    "Pets are not allowed": [M, M, M], "Pets not permitted": [M, M, M], "Pets: No": [M, M, M], "No dogs or cats": [NO, M, M],
    "No dogs allowed": [NO, M, NO], "Dogs allowed: no": [NO, M, NO], "Dogs not allowed": [NO, M, NO], "No cats": [NO, NO, M], "Cats Allowed: No": [NO, NO, M],
    "Cats allowed, no dogs": [NO, M, NO], "Dogs not allowed, cats allowed": [NO, M, NO], "Dogs allowed, no cats": [NO, NO, M],
    "No pet fee": [NO, NO, NO], "No pet deposit": [NO, NO, NO], "No dogs over 50 lbs": [NO, NO, NO],
    "Dogs not allowed over 50 lbs": [NO, NO, NO], "Pets not allowed in pool area": [NO, NO, NO],
    "Pet fee: none": [NO, NO, NO], "No pet rent": [NO, NO, NO], "No pet restrictions": [NO, NO, NO], "No pet limit": [NO, NO, NO],
    "No smoking": [NO, NO, NO], Pool: [NO, NO, NO],
    "Pets allowed": [MET, NO, NO], "Dogs allowed": [MET, MET, NO], "Cats allowed": [MET, NO, MET],
  };
  for (const [i, line] of Object.keys(lines).entries()) await load.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'a:${i}' AS home_id, 'a' AS source, 'https://a/${i}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'unit' AS listing_level, '${100 + i} Elm St' AS address, 'Petville' AS city, 'TX' AS state, '00003' AS zip_code, 1500 AS price_usd, 'rent_monthly' AS price_kind, [?] AS features`, [line]);
  const ask = async (wants: Wants) => new Map((await load.search({ city: "Petville", state: "TX", looking_to: "rent" }, wants, 50)).homes.map((h) => [Object.keys(lines)[Number(h.home_id.slice(2))]!, h.criteria[0]!.result]));
  const wrong: string[] = [];
  for (const [i, wish] of wishes.entries()) {
    const nice = await ask({ nice_to_have: { features: [wish] } }), must = await ask({ must_have: { features: [wish] } });
    expect(nice.size).toBe(Object.keys(lines).length);
    for (const [line, says] of Object.entries(lines)) {
      const result = nice.get(line)!, due = says[i]!;
      if (due === NO ? result === M : result !== due) wrong.push(`${wish}, "${line}": ${result}`);
      if (must.has(line) !== (due !== M)) wrong.push(`${wish} as a must, "${line}": ${must.has(line) ? "shown" : "left out"}`);
    }
  }
  expect(wrong).toEqual([]);
}, 60_000);

// Due 2027-01-08. A bet of the slow loop (loop/ledger.jsonl, 2027-01-01-repeats-1): the speed test measured a question that found nothing to
// work on, and was green while the route was slow (pull requests 134 and 151). Everything it asks, on the made-up homes of perf/homes.sql, in
// a folder of its own. A route may answer with nothing now and then, but one that does so every time was not measured. Four of them a search or
// a landing page asks by itself: they have to find something there, and not only in a call made up for the count.
// (One cause is known: the made-up page of Rentable has prop-page-link at the start of each card, where the reader ends it, so 30 empty homes land.)
open("the speed test asks no route that never gives back a row", async ({ skip }) => {
  if (!webbed) skip("the own pages of homes for sale are read with the webbed extension, which cannot be downloaded here");
  const plugin = fileURLToPath(new URL("..", import.meta.url)), root = mkdtempSync(join(tmpdir(), "rows-")), most = new Map<string, number>();
  const ask = Quack.prototype.rows, asked_by_itself = ["/fetch/again", "/fetch/details_due", "/fetch/lost", "/fetch/unread"];
  try {
    mkdirSync(join(root, "plugin/dist"), { recursive: true });
    for (const path of ["db", "README.md", "plugin/perf", "plugin/test", "plugin/src"]) symlinkSync(join(plugin, "..", path), join(root, path));
    Quack.prototype.rows = async function <Row>(this: Quack, path: string, body?: unknown) {
      const rows = await ask.call(this, path, body) as Row[];
      const counts = !asked_by_itself.includes(path) || /^(search_homes: |a page of a site lands$)/.test((this as Watched).step);
      most.set(path, Math.max(most.get(path) ?? 0, counts ? rows.length : 0));
      return rows;
    };
    expect((await scenario(false, root)).missed).toEqual([]);
  } finally { Quack.prototype.rows = ask; rmSync(root, { recursive: true }); }
  expect(most.size).toBeGreaterThan(50);
  expect([...most].filter(([path, rows]) => !path.startsWith("/test/") && rows === 0).map(([path]) => path).sort()).toEqual([]);
}, 180_000);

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
