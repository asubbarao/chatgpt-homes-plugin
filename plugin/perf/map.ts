// The steps that make the map, one statement after the other in one DuckDB, each with its profile. They run in a folder of their own,
// so that the map in the repo stays as it is.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { quoted } from "../evals/duckdb.js";
import { statements } from "./texts.js";

export type Step = { step: string; path: string; file: string };

export function profileMap(root: string, step: string): Step[] {
  const folder = resolve(root, "plugin/dist/perf/map"), sql = readFileSync(`${root}/db/static/${step}.sql`, "utf8");
  rmSync(folder, { recursive: true, force: true });
  for (const made of ["plans", "db/static/data/ask", "data/static/landed", ...step === "5_derive" ? [] : ["db/static/data/us", "db/static/data/build"]]) mkdirSync(`${folder}/${made}`, { recursive: true });
  for (const name of ["db/addresses.sql", ...readdirSync(`${root}/db/static`).filter((f) => f.endsWith(".sql")).map((f) => `db/static/${f}`)]) cpSync(`${root}/${name}`, `${folder}/${name}`);
  const whole = step === "5_derive"; // the last step reads the map itself; the one before it makes a map, here of one small state
  if (whole) for (const made of ["us", "build", "ask/places.parquet"]) symlinkSync(resolve(root, `db/static/data/${made}`), `${folder}/db/static/data/${made}`);
  else cpSync(`${root}/plugin/perf/landed`, `${folder}/data/static/landed`, { recursive: true });
  const taken = new Map<string, number>(), steps: Step[] = [];
  // DuckDB's shell runs dot commands and statements in order. Only what makes a table or a file is worth a profile.
  const lines = [".bail on", ".output /dev/null", "SET memory_limit = '12GB';", "INSTALL spatial;", ...[...sql.matchAll(/^\.read .*$/gm)].map(([read]) => read),
    // what an earlier step landed, taken back from the map it went into
    ...whole ? ["COPY (SELECT from_zip_code AS origin, to_zip_code AS destination, minutes FROM read_parquet(" + quoted(resolve(root, "db/static/data/ask/drive_times.parquet")) + ")) TO 'data/static/landed/drive_times.parquet';"] : []];
  for (const { sql: statement } of statements(sql)) {
    const made = /^(?:CREATE (?:OR REPLACE )?(?:TEMP )?TABLE (\w+)|(?:INSERT INTO|UPDATE) (\w+)|COPY\b[\s\S]*\bTO '(?:[^']*\/)?([^'/]+)')/i.exec(statement);
    if (!made || /^CREATE[^(]*\bTABLE \w+ \(|^INSERT INTO \w+ VALUES\b/i.test(statement)) { // an empty table, or rows written out: DuckDB has no plan of those
      lines.push(`${statement};`); continue;
    }
    // Many statements fill one table: the first thing they name tells them apart, and a number if that is the same too.
    const said = made[1] ? `table ${made[1]}` : made[2] ? `into ${made[2]} ${/'(\w+)'/.exec(statement)?.[1] ?? ""}`.trim() : made[3]!, times = (taken.get(said) ?? 0) + 1;
    taken.set(said, times);
    const name = `${step}.sql: ${said}${times > 1 ? ` ${times}` : ""}`, file = `plans/${steps.length}.json`;
    steps.push({ step: whole ? "the whole country" : "one small state", path: name, file: `${folder}/${file}` });
    lines.push("SET enable_profiling = 'json';", `SET profiling_output = ${quoted(file)};`, `${statement};`, "RESET enable_profiling;");
  }
  const ran = spawnSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", "-batch", ":memory:"], { cwd: folder, input: `${lines.join("\n")}\n`, encoding: "utf8", maxBuffer: 1 << 28 });
  if (ran.status !== 0) throw new Error(`${step}.sql did not run: ${ran.stderr.slice(-2000)}`);
  const lost = steps.filter((s) => !existsSync(s.file));
  if (lost.length) throw new Error(`no profile of ${lost.map((s) => s.path).join(", ")}`);
  return steps;
}
