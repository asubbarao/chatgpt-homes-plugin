// For the scripts that read a file once and are done: DuckDB's own command line, given the SQL, answers the last statement's rows.
import { execFileSync } from "node:child_process";

export function answer<Row>(sql: string, folder = "."): Row[] {
  const said = execFileSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", "-batch", "-bail", "-json", ":memory:"], { cwd: folder, input: `${sql}\n`, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "inherit"] }).trim();
  return said ? JSON.parse(said) as Row[] : [];
}
export const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;
