// The homes' Quack API process as the tests use it (test/serve.sql): the plugin's own tables, macros and routes on an empty database,
// and one route more that runs the SQL a test makes its homes with. The plugin itself has no such route.
import { spawnSync } from "node:child_process";
import { onTestFinished } from "vitest";
import { fileURLToPath } from "node:url";
import { Homes as Served } from "../src/homes.js";
import { Quack } from "../src/quack.js";
import { Places } from "../src/query.js";
import type { Runner } from "../src/runner.js";

type Value = string | number | boolean | null | undefined;
const literal = (value: Value) => (value === null || value === undefined ? "NULL" : typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));

export class Data extends Quack {
  // Runs one statement, with each ? outside quotes in place of a value, and answers its rows.
  query = async <Row = Record<string, any>>(sql: string, values: Value[] = []): Promise<Row[]> => {
    let next = 0;
    const whole = sql.replace(/'(?:[^']|'')*'|"[^"]*"|--[^\n]*|\?/g, (part) => (part === "?" ? literal(values[next++]) : part));
    const [ran] = await this.rows<{ rows: string }>("/test/run", { sql: whole });
    // The land_records route keeps record_zips in step with the records; a test that writes them itself has it done here.
    if (/\b(INTO|FROM|UPDATE) records\b/i.test(whole) && !/^\s*(SELECT|FROM|WITH)\b/i.test(whole)) await this.rows("/test/run", { sql: "TRUNCATE record_zips; INSERT INTO record_zips BY NAME SELECT zip_code, state, city_key, count(address_key) AS homes, max(fetched_at) AS fetched_at FROM records GROUP BY ALL" });
    // Two small tables are made from the map when a database is set up (db/4_map.sql): a test that puts its own map in place has them made again.
    if (/VIEW static_points\b/i.test(whole)) await this.rows("/test/run", { sql: "CREATE OR REPLACE TABLE tile_states AS FROM tile_states_of_map" });
    if (/VIEW static_zips\b/i.test(whole)) await this.rows("/test/run", { sql: "CREATE OR REPLACE TABLE zip_middles AS FROM zip_middles_of_map" });
    return JSON.parse(ran!.rows) as Row[];
  };
}

// Whether pages of Apartment List, FSBO.com, Xome and Coldwell Banker can be read here: they are read with the webbed extension.
export const webbed = spawnSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", "-c", "LOAD webbed"], { stdio: "ignore" }).status === 0;

// Ends with the test that opened it, or with the file if it was opened for all of them.
export async function database(realMap = false): Promise<Data> {
  const data = new Data(`plugin/test/${webbed ? "with" : "without"}_webbed.sql`, { root: fileURLToPath(new URL("../..", import.meta.url)), env: { REAL_MAP: realMap ? "yes" : "no" } });
  try { onTestFinished(() => data.close()); } catch { /* not inside a test */ }
  await data.start();
  return data;
}

// The map and ChatGPT's own SQL, for a test that needs no homes of its own. `root` is the folder the process for the SQL finds its files in.
export const openPlaces = async (root = "..") => Places.open(await database(), root);

export class Homes extends Served {
  readonly query: Data["query"];
  constructor(data: Data, runner?: Runner) { super(data, runner); this.query = data.query; }
}
