// Hands what was seen to DuckDB, which judges it: perf/plans.sql the profiles, perf/rules.sql the SQL itself.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answer, quoted } from "../evals/duckdb.js";
import type { Profile } from "./profiler.js";
import { texts } from "./texts.js";

export type Measure = { budget: string; subject: string; amount: number; step: string | null; seen: string | null };

function judge(table: string, rows: unknown[], columns: string, rules: string): Measure[] {
  const folder = mkdtempSync(join(tmpdir(), "perf-")), file = join(folder, "rows.json");
  try {
    writeFileSync(file, JSON.stringify(rows));
    return answer<Measure>(`CREATE TABLE ${table} AS FROM read_json(${quoted(file)}, columns = ${columns}, maximum_object_size = 500000000);\n${readFileSync(rules, "utf8")}\nFROM measures;`);
  } finally { rmSync(folder, { recursive: true }); }
}
export const judgePlans = (profiles: Omit<Profile, "sql">[]) => judge("profiles", profiles, "{step: 'VARCHAR', path: 'VARCHAR', statement: 'INTEGER', held: 'DOUBLE', plan: 'JSON'}", "perf/plans.sql");
export const judgeSql = (files: { file: string; sql: string }[]) => judge("texts", files.flatMap(({ file, sql }) => texts(file, sql)), "{file: 'VARCHAR', line: 'INTEGER', head: 'VARCHAR', queries: 'VARCHAR[]'}", "perf/rules.sql");
