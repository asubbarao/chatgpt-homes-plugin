import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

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
