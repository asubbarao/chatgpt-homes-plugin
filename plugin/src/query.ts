// ChatGPT's own questions to the map: one SELECT over the tables db/static/ask.sql opens, and nothing else. The map is in
// a database of its own, with no homes and no control table in it, that can read only the map's files: after ask.sql has
// run, reading anything else, the network and every setting are switched off for good.
import { join, resolve } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { script } from "./fetch.js";
import { message, reader, withConnection } from "./runner.js";

export const MOST_ROWS = 200, MOST_CHARACTERS = 200_000;
const SECONDS = 10; // a question that runs longer is the model's mistake (a join of everything with everything), and is stopped

// The question cannot be answered as written. What it says goes back to ChatGPT, so that it can ask again.
export class BadQuery extends Error {}

export type Column = { table_name: string; column_name: string; meaning: string | null; unit: string | null };
export type Answer = { columns: { name: string; type: string }[]; rows: Record<string, unknown>[]; more: boolean };

export class Places {
  private constructor(private readonly instance: DuckDBInstance, readonly dictionary: Column[]) {}

  // `ask` is the file that opens the tables, `folder` the only place the questions may read from: not the rest of db/static,
  // which holds facts that are deliberately not searchable.
  static async open(ask = "db/static/ask.sql", folder = "db/static/data/ask", root = "."): Promise<Places> {
    const instance = await DuckDBInstance.create(":memory:", { threads: "2", memory_limit: process.env.PLACES_MEMORY ?? "512MB" });
    const dictionary = await withConnection(instance, async (db) => {
      // ask.sql names its files from the repo folder; they are opened by their full path, which is what the lock below compares.
      await db.run(script(join(root, ask)).replaceAll(`'${folder}/`, `'${resolve(root, folder).replaceAll("'", "''")}/`));
      await db.run(`SET allowed_directories = ['${resolve(root, folder).replaceAll("'", "''")}']`);
      await db.run("SET enable_external_access = false");
      await db.run("SET lock_configuration = true");
      return reader(db)<Column>("SELECT table_name, column_name, meaning, unit FROM dictionary ORDER BY table_name, column_name");
    });
    return new Places(instance, dictionary);
  }

  // Exactly one statement, and a SELECT: DuckDB's own parser says so, which no pattern over the text could.
  private async onlyASelect(sql: string) {
    const [parsed] = await withConnection(this.instance, (db) => reader(db)<{ error: string | null; statements: string }>(
      "SELECT j->>'error_message' AS error, coalesce(json_array_length(j->'statements'), 0)::VARCHAR AS statements FROM (SELECT json_serialize_sql(?::VARCHAR)::JSON AS j)", [sql]));
    if (parsed!.error) throw new BadQuery(parsed!.error.startsWith("Only SELECT") ? "Only a SELECT is allowed here." : `That is not SQL DuckDB can read: ${parsed!.error}`);
    if (parsed!.statements !== "1") throw new BadQuery("Ask one SELECT at a time.");
  }

  // The names in the dictionary most like the ones a failed question used, so that the next try can be right.
  private nearest(failure: string): string {
    const named = [...failure.matchAll(/"([^"]+)"/g)].map((m) => m[1]!.toLowerCase().split(".").at(-1)!);
    const score = (column: Column) => Math.max(0, ...named.map((name) => (column.column_name === name || column.table_name === name ? 3
      : column.column_name.includes(name) || name.includes(column.column_name) ? 2 : column.column_name.split("_").some((part) => name.split("_").includes(part)) ? 1 : 0)));
    const close = this.dictionary.map((column) => ({ column, score: score(column) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
    const tables = [...new Set(this.dictionary.map((c) => c.table_name))].join(", ");
    return close.length ? ` Nearest in the dictionary: ${close.map(({ column: c }) => `${c.table_name}.${c.column_name}`).join(", ")}. Tables: ${tables}.` : ` Tables: ${tables}.`;
  }

  async ask(sql: string): Promise<Answer> {
    await this.onlyASelect(sql);
    return withConnection(this.instance, async (db) => {
      let stopped = false;
      const stop = setTimeout(() => { stopped = true; db.interrupt(); }, SECONDS * 1000);
      try {
        // Wrapped, so that the limit is ours whatever the question says, and so that what runs is a query and nothing else. The
        // line break keeps the bracket out of a comment the question may end in. Kept in the map's own memory first and
        // measured there: a few rows can still be hundreds of megabytes, and those must never reach Node.
        await db.run(`CREATE TEMP TABLE answer AS SELECT * FROM (${sql.trim().replace(/;\s*$/, "")}\n) LIMIT ${MOST_ROWS + 1}`);
        const [{ size }] = await reader(db)<{ size: number }>("SELECT coalesce(sum(length(answer::VARCHAR)), 0)::DOUBLE AS size FROM answer") as [{ size: number }];
        if (size > MOST_CHARACTERS) throw new BadQuery(`That answer is ${Math.round(size / 1000).toLocaleString("en-US")} thousand characters, and at most ${MOST_CHARACTERS / 1000} thousand come back. Select fewer columns or rows, or aggregate.`);
        const result = await db.runAndReadAll("FROM answer");
        const rows = result.getRowObjectsJson() as Record<string, unknown>[];
        return { columns: result.columnNames().map((name, i) => ({ name, type: String(result.columnType(i)) })), rows: rows.slice(0, MOST_ROWS), more: rows.length > MOST_ROWS };
      } catch (error) {
        if (error instanceof BadQuery) throw error;
        if (stopped) throw new BadQuery(`That took more than ${SECONDS} seconds and was stopped. Filter on a state or on zip_code, and join tables on their keys.`);
        const failure = message(error).split("\n")[0]!;
        throw new BadQuery(`${failure}${this.nearest(message(error))}`);
      } finally { clearTimeout(stop); }
    });
  }
}
