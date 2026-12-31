// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the topmost one first (docs/internal/improvement-loop.md): new ones go on top, and one with a day it is due stands above the rest.
// To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import { judgeSql } from "../perf/judge.js";
import { branch } from "../review/lib.js";
import { database } from "./database.js";

const open = process.env.FINDINGS ? test : test.fails;

// Due 2027-01-07. A bet of the slow loop (loop/ledger.jsonl, 2026-12-31-repeats-1): pull requests 111 and 139 reported a clean strict review
// and left main over a limit that can be read off the text. The review itself runs here, on a copy of the code with one fault planted at a time.
// The limits of the SQL are those of perf/budgets.json as they stand, and a file that is at its limit may still be changed.
open("the strict review stops a line that is too wide and a file of SQL over its limits", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url)), copy = mkdtempSync(join(tmpdir(), "strict-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: copy, stdio: "pipe" });
  try {
    for (const path of execFileSync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter((p) => /^(plugin|db|deploy)\/|^[^/]+$/.test(p) && !p.endsWith(".parquet") && existsSync(join(root, p)))) {
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      copyFileSync(join(root, path), join(copy, path));
    }
    symlinkSync(join(root, "plugin/node_modules"), join(copy, "plugin/node_modules"));
    git("init", "-q");
    writeFileSync(join(copy, ".git/info/exclude"), "node_modules\ndist\n");
    execFileSync(process.execPath, ["build.mjs"], { cwd: join(copy, "plugin"), stdio: "pipe" });
    git("add", "-A");
    git("commit", "-qm", "as it is");
    const stops = (path: string, lines: string) => {
      appendFileSync(join(copy, path), `\n${lines}\n`);
      writeFileSync(join(copy, "plugin/test/planted.test.ts"), "// a test changed too\n");
      const ran = spawnSync(process.execPath, ["--import", "tsx", "review/run.ts", "--strict", "--base", "HEAD"], { cwd: join(copy, "plugin"), encoding: "utf8", maxBuffer: 1 << 28 });
      git("checkout", "-q", "--", ".");
      if (ran.status !== 0 && !ran.stderr.includes("Not to be merged as it is")) throw new Error(`the review itself broke: ${ran.stderr}`);
      return ran.status === 1 && ran.stdout.includes(path);
    };
    const xome = "db/sources/xome.sql", limit = (JSON.parse(readFileSync(join(root, "plugin/perf/budgets.json"), "utf8")) as { sql: { known: Record<string, number> } }).sql.known[`${xome}: regex`]!;
    const there = judgeSql([{ file: xome, sql: readFileSync(join(root, xome), "utf8") }]).find((m) => m.subject === `${xome}: regex`)!.amount;
    const wide = "x".repeat(170), patterns = (n: number) => Array.from({ length: n }, (_, i) => `SELECT regexp_extract(page, 'a${i}') AS found FROM pages;`).join("\n");
    expect({
      "a line like any other": stops("plugin/web/map.ts", "export const planted = 1;"), "a file at its limit, changed": stops(xome, "SELECT home_id FROM homes;"),
      "a wide line in web": stops("plugin/web/map.ts", `export const planted = "${wide}";`), "a wide line in src": stops("plugin/src/words.ts", `export const planted = "${wide}";`),
      "a wide line of SQL": stops("db/routes/homes.sql", `SELECT home_id AS ${wide} FROM homes;`),
      "over its own limit": stops(xome, patterns(limit - there + 1)), "over the limit of all": stops("db/log.sql", patterns(1)),
    }).toEqual({ "a line like any other": false, "a file at its limit, changed": false, "a wide line in web": true, "a wide line in src": true, "a wide line of SQL": true,
      "over its own limit": true, "over the limit of all": true });
  } finally { rmSync(copy, { recursive: true }); }
}, 120_000);

// Due 2027-01-07. A bet of the slow loop (loop/ledger.jsonl, 2026-12-31-seeker-2): somebody who asks for good schools in Austin was led to
// Pflugerville, Cedar Park, Round Rock and Buda first. Only the first few ZIP codes are searched for homes. The towns beside it still follow, and
// around a spot the nearest stay first, whatever city was named with it.
open("the ZIP codes of the city asked for come before those of the towns beside it", async () => {
  type Found = { zip_code: string; own: boolean; homes: number; miles: number | null };
  const data = await database(true);
  const found = (city: string, state: string, facts: string, asks: string, spot = "NULL, NULL, NULL") => data.query<Found>(`
    SELECT a.zip_code, coalesce(city_key(?) IN (city_key(z.post_city), city_key(z.place)), false) AS own, a.homes, a.miles_from_spot AS miles
    FROM (SELECT *, row_number() OVER () AS nth FROM areas_for(?, ?, ${spot}, ${asks}::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, max_miles DOUBLE, min_count INTEGER, min_students INTEGER, max_students INTEGER)[],
      ${facts}::STRUCT(fact VARCHAR, min DOUBLE, max DOUBLE)[], NULL, NULL)) AS a JOIN static_zips AS z USING (zip_code, state) ORDER BY a.nth`, [city, state, city]);
  const schools = "[{'fact': 'school_rank', 'min': 50, 'max': NULL}]", park = "[{'kind': 'park', 'detail': NULL, 'name': NULL, 'max_miles': 1, 'min_count': 1, 'min_students': NULL, 'max_students': NULL}]";
  const late: Record<string, number> = {};
  for (const [city, state] of [["Austin", "TX"], ["Phoenix", "AZ"], ["Columbus", "OH"], ["Denver", "CO"], ["Seattle", "WA"]] as const) for (const [what, facts, asks] of [["schools", schools, "[]"], ["a park", "[]", park]] as const) {
    const all = await found(city, state, facts, asks), own = all.filter((a) => a.own);
    expect(own.length, `${city}, ${what}`).toBeGreaterThan(0);
    expect(all.length, `${city}, ${what}: the towns beside it follow`).toBeGreaterThan(own.length);
    if (what === "schools") {
      const [fit] = await data.query<{ zips: number }>(`SELECT count(DISTINCT zip_code)::INTEGER AS zips FROM static_zips
        WHERE state = ? AND school_rank >= 50 AND homes.total IS DISTINCT FROM 0 AND zip_code IN (SELECT zip_code FROM zips_of(?, ?))`, [state, city, state]);
      expect(all.length, `${city}: every ZIP code that fits is still there`).toBe(fit!.zips);
      expect(own.map((a) => a.homes), `${city}: the largest first among its own`).toEqual(own.map((a) => a.homes).sort((a, b) => b - a));
    }
    late[`${city}, ${what}`] = all.slice(0, own.length).filter((a) => !a.own).length;
  }
  const around = (await found("Austin", "TX", "[]", "[]", "30.4394, -97.62, 8")).map((a) => a.miles!);
  expect(around).toEqual(around.toSorted((a, b) => a - b));
  expect(late).toEqual(Object.fromEntries(Object.keys(late).map((what) => [what, 0])));
}, 120_000);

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
