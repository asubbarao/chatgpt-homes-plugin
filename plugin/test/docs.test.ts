import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { PAGE, PATHS, rows } from "../review/map.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
// Pages copied from others keep the links of the site they came from.
const pages = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "*.md"], { cwd: root, encoding: "utf8" })
  .split("\n").filter((p) => p && existsSync(join(root, p)) && !/^(docs\/research\/plugin-docs|\.claude)\//.test(p));

test("every link from one page to another file leads somewhere", () => {
  const broken = pages.flatMap((page) => [...readFileSync(join(root, page), "utf8").matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1]!).filter((to) => !/^(https?:|mailto:|#)/.test(to))
    .filter((to) => !existsSync(join(root, dirname(page), to.split("#")[0]!))).map((to) => `${page}: ${to}`));
  expect(broken).toEqual([]);
});

test("no page a reader is sent to describes how it used to be built", () => {
  const old = /DuckDB inside|being replaced|not yet been run inside|called directly/;
  const read = pages.filter((p) => p === "README.md" || /^docs\/(internal\/)?[^/]+\.md$/.test(p));
  expect(read.length).toBeGreaterThan(5);
  expect(read.filter((p) => old.test(readFileSync(join(root, p), "utf8")))).toEqual([]);
});

// On 2026-12-22 a check at every push used up the month's free minutes; from then on GitHub refused every run, and mailed each as a failure.
test("no workflow starts at a push, at a pull request or every day", () => {
  const folder = join(root, ".github/workflows"), files = readdirSync(folder);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const starts = /^on:.*\n((?:[ \t].*\n|\n)*)/m.exec(readFileSync(join(folder, file), "utf8"))![0].replace(/#.*$/gm, "");
    expect(starts.replace(/^\s+push: \{ tags: .*$/m, ""), file).not.toMatch(/\bpush\b|\bpull_request/);
    for (const [, cron] of starts.matchAll(/cron: "([^"]+)"/g)) expect(cron!.split(" ").slice(2), `${file} runs too often: ${cron}`).not.toEqual(["*", "*", "*"]);
  }
});

// Nobody counted the minutes until they were gone. So the count is made here, before anything runs: the most a month of schedules can cost,
// if every job of a scheduled workflow ran to its time limit. Half of the free 2,000 is left for runs started by hand.
const MINUTES_A_MONTH = 1000;
test("every job has a time limit, and a month of schedules cannot cost more than the budget", () => {
  const folder = join(root, ".github/workflows");
  let most = 0;
  for (const file of readdirSync(folder)) {
    const text = readFileSync(join(folder, file), "utf8").replace(/#.*$/gm, "");
    const jobs = [...text.matchAll(/^ {4}runs-on:/gm)].length, limits = [...text.matchAll(/^ {4}timeout-minutes: (\d+)$/gm)].map((m) => Number(m[1]));
    expect(limits.length, `${file}: a job without timeout-minutes can run for six hours`).toBe(jobs);
    // Only two shapes are counted, so only those two are let in: one day of the week (five at most in a month) or one day of the month.
    const crons = [...text.matchAll(/cron:\s*["']?([^"'\n}]+)/g)].map((m) => m[1]!.trim());
    for (const cron of crons) expect(cron, `${file}: a schedule this test cannot count`).toMatch(/^\d+ \d+ (\* \* \d|\d+ \* \*)$/);
    const runs = crons.reduce((n, cron) => n + (cron.split(" ")[2] === "*" ? 5 : 1), 0);
    most += runs * limits.reduce((a, b) => a + b, 0);
  }
  expect(most).toBeLessThanOrEqual(MINUTES_A_MONTH);
});

// "Good to send" was said, and 21 faults were found in the 15 hours after it: the word had outlived the code it was said of.
test("every part of the map is known to the script that watches it, and a good one names the commit it was good at", () => {
  const all = rows(readFileSync(join(root, PAGE), "utf8"));
  expect(all.map((row) => row.part).sort()).toEqual(Object.keys(PATHS).sort());
  for (const row of all.filter((r) => r.state === "Good")) {
    expect(row.checked, `${row.part} is called good without a commit`).not.toBeNull();
  }
  for (const paths of Object.values(PATHS)) for (const path of paths) expect(existsSync(join(root, path)), path).toBe(true);
});

// The repository is public: a machine in somebody's home keeps its address to itself. (The stand-in in test/deploy.test.ts is example.ts.net.)
test("no page of the repository names a private machine's Tailscale address", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", "*.md", "*.ts", "*.sh", "*.json", "*.yml", "*.toml", "*.sql"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\0").filter((path) => path && existsSync(join(root, path)));
  const named = tracked.filter((path) => /\b(?!example\.)[\w-]+\.ts\.net\b/i.test(readFileSync(join(root, path), "utf8")));
  expect(named).toEqual([]);
});
