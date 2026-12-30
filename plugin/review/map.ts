// npm run map
// "Good" on the self-improvement map is a statement about one commit. This says which rows have had code change under them since,
// so that the word does not outlive what it was said of. A row that changed is looked at again, or reads "nearly" until it is.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const PAGE = "docs/internal/self-improvement-map.md";
// The code each part of the map is a statement about.
export const PATHS: Record<string, string[]> = {
  "Finding homes for sale and to rent": ["plugin/src/homes.ts", "plugin/src/shapes.ts", "plugin/src/plan.ts", "plugin/src/fetch.ts", "plugin/src/runner.ts", "db/sources", "db/routes/homes.sql"],
  "Every kind of seeker, investors too": ["plugin/src/money.ts"],
  "Using it inside ChatGPT": ["plugin/src/server.ts", "plugins/homes"],
  "The view": ["plugin/web"],
  "The map of the country": ["db/static", "db/routes/map.sql"],
  "The map refreshing itself": ["deploy/refresh_map.py", ".github/workflows/map.yml"],
  "Speed": ["plugin/perf", "db/routes", "plugin/src/homes.ts", "plugin/src/plan.ts"],
  "Built on the chosen stack": ["db/setup.sql", "db/extensions.sql", "plugin/src/quack.ts"],
  "Code, types and SQL": ["plugin/src", "plugin/web", "db"],
  "Checks and telemetry": ["plugin/test", "plugin/review", "loop", "plugin/src/log.ts", ".github"],
  "Hosting": ["deploy/railway.sh", "deploy/check.sh", "Dockerfile"],
  "The page a reader opens first": ["README.md", "docs/for-hiringcafe.md", "docs/how-it-was-made.md", "docs/design.md"],
};

export type Row = { part: string; state: string; checked: string | null };
// A row's second cell is "Good at `845b49c`", "Nearly" or "Open".
export const rows = (page: string): Row[] => [...page.matchAll(/^\| ([^|]+) \| (Good|Nearly|Open)(?: at `([0-9a-f]{7,40})`)? \|/gm)].map(([, part, state, checked]) => ({ part: part!, state: state!, checked: checked ?? null }));

const git = (...args: string[]) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
// The commits that touched a row's code since it was called good. null: this copy of the repository does not reach back that far.
export function since({ part, checked }: Row): string[] | null {
  try { return git("log", "--no-merges", "--format=%h %s", `${checked}..HEAD`, "--", ...PATHS[part]!).split("\n").filter(Boolean); } catch { return null; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const row of rows(readFileSync(`${ROOT}/${PAGE}`, "utf8"))) {
    const changed = row.state === "Good" ? since(row) : [];
    console.log(`${row.state.padEnd(6)} ${row.part}${row.checked ? `, at ${row.checked}` : ""}${changed === null ? ": history does not reach that commit" : changed.length ? `: ${changed.length} changes since, look again\n${changed.slice(0, 5).map((c) => `         ${c}`).join("\n")}` : ""}`);
  }
}
