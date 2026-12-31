// The limits that can be read off the text: how wide a line may be, and how much of what makes a query slow a file of SQL may hold.
// The tests hold both for the whole repository (test/review.test.ts, test/perf.test.ts), but a pull request that ran the strict review alone
// twice left main over one of them. So the strict review says it too, of what the branch wrote.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { judgeSql } from "../../perf/judge.js";
import { WIDTH } from "../format_sql.js";
import { lead, type Check } from "../lib.js";

const BROKEN = /^(db\/.*\.sql|plugin\/(src|web)\/[^/]*\.ts)$/, JUDGED = /^(db\/.*|plugin\/perf\/[^/]*)\.sql$/;
const PLUGIN = fileURLToPath(new URL("../..", import.meta.url));

export const wide_lines: Check = ({ files }) => files.filter((f) => BROKEN.test(f.path)).flatMap((f) => f.text.split("\n").flatMap((text, i) =>
  f.added.has(i + 1) && text.length > WIDTH ? [lead(f.path, i + 1, `${text.length} characters: ${text.trim().slice(0, 60)}`, `Over ${WIDTH} characters. \`npm run format\` breaks it.`)] : []));

type Budgets = { sql: { all: number; known: Record<string, number> } };
// perf/rules.sql counts, DuckDB being the one that reads SQL. Only the files the branch changed are counted, each against its own limit.
export const sql_over_limit: Check = ({ files }) => {
  const changed = files.filter((f) => JUDGED.test(f.path) && f.text); // a file that only lost lines can be worse for it; one that is gone cannot
  if (!changed.length) return [];
  const { all, known } = (JSON.parse(readFileSync(`${PLUGIN}perf/budgets.json`, "utf8")) as Budgets).sql, home = process.cwd();
  process.chdir(PLUGIN); // the judge reads perf/rules.sql from the plugin's folder
  try {
    return judgeSql(changed.map((f) => ({ file: f.path, sql: f.text }))).filter((m) => m.amount > Math.max(all, known[m.subject] ?? 0)).map((m) => {
      const at = m.subject.lastIndexOf(": "), limit = Math.max(all, known[m.subject] ?? 0);
      return lead(m.subject.slice(0, at), 0, `${m.subject.slice(at + 2)}: ${m.amount}, and ${limit} is the limit`,
        "More of this than the file may hold (plugin/perf/budgets.json). `npm run perf -- sql` says where and what to write instead.");
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [lead(changed[0]!.path, 0, "NOT RUN: DuckDB is not here (DUCKDB names one)", "The limits of the SQL could not be counted, so nothing says they hold.")];
  } finally { process.chdir(home); }
};
