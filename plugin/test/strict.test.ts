// The strict review itself, run as a pull request runs it: on a copy of the code with one fault planted at a time.
import { expect, test } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { judgeSql } from "../perf/judge.js";

// Mended 2026-12-31 by review/checks/limits.ts: wide_lines and sql_over_limit are among the checks that stop a merge.
// Due 2027-01-07. A bet of the slow loop (loop/ledger.jsonl, 2026-12-31-repeats-1): pull requests 111 and 139 reported a clean strict review
// and left main over a limit that can be read off the text. The review itself runs here, on a copy of the code with one fault planted at a time.
// The limits of the SQL are those of perf/budgets.json as they stand, and a file that is at its limit may still be changed.
test("the strict review stops a line that is too wide and a file of SQL over its limits", () => {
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
