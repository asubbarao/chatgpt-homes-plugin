// ChatGPT's own questions to the map: one SELECT over the tables db/static/ask.sql opens, and nothing else. The map is in
// a database of its own, with no homes and no control table in it, that can read only the map's files: after ask.sql has
// run, reading anything else, the network and every setting are switched off for good. That database runs in a process of
// its own (query-worker.ts), because a SELECT can ask DuckDB for more memory than its own limit holds back
// (len(range(100000000))): the worker ends itself when it grows too large, is ended when a question runs too long, and is
// started again, and the server that holds the homes never notices.
import { fork, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFile } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import { script } from "./fetch.js";
import { message, reader, withConnection } from "./runner.js";

export const MOST_ROWS = 200, MOST_CHARACTERS = 200_000;
const SECONDS = 10; // a question that runs longer is the model's mistake (a join of everything with everything), and is stopped

// The question cannot be answered as written. What it says goes back to ChatGPT, so that it can ask again.
export class BadQuery extends Error {}

export type Column = { table_name: string; column_name: string; meaning: string | null; unit: string | null };
export type Answer = { columns: { name: string; type: string }[]; rows: Record<string, unknown>[]; more: boolean };

// The map itself, inside the worker.
export class Engine {
  private constructor(private readonly instance: DuckDBInstance, readonly dictionary: Column[]) {}

  // `ask` is the file that opens the tables, `folder` the only place the questions may read from: not the rest of db/static,
  // which holds facts that are deliberately not searchable.
  static async open(ask = "db/static/ask.sql", folder = "db/static/data/ask", root = "."): Promise<Engine> {
    const instance = await DuckDBInstance.create(":memory:", { threads: "2", memory_limit: process.env.PLACES_MEMORY ?? "512MB" });
    const dictionary = await withConnection(instance, async (db) => {
      // ask.sql names its files from the repo folder; they are opened by their full path, which is what the lock below compares.
      await db.run(script(join(root, ask)).replaceAll(`'${folder}/`, `'${resolve(root, folder).replaceAll("'", "''")}/`));
      await db.run("SET temp_directory = ''"); // nothing is written to disk, however large a question's sort
      await db.run(`SET allowed_directories = ['${resolve(root, folder).replaceAll("'", "''")}']`);
      await db.run("SET enable_external_access = false");
      await db.run("SET lock_configuration = true");
      return reader(db)<Column>("SELECT table_name, column_name, meaning, unit FROM dictionary ORDER BY table_name, column_name");
    });
    return new Engine(instance, dictionary);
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
        await db.run(`CREATE TEMP TABLE homes_plugin_answer AS SELECT * FROM (${sql.trim().replace(/;\s*$/, "")}\n) LIMIT ${MOST_ROWS + 1}`);
        // Column by column, so that no name a question gives a column can stand in for the row.
        const [sizes] = await reader(db)<Record<string, number | null>>("SELECT sum(length(COLUMNS(*)::VARCHAR))::DOUBLE FROM homes_plugin_answer");
        const size = Object.values(sizes ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0);
        if (size > MOST_CHARACTERS) throw new BadQuery(`That answer is ${Math.round(size / 1000).toLocaleString("en-US")} thousand characters, and at most ${MOST_CHARACTERS / 1000} thousand come back. Select fewer columns or rows, or aggregate.`);
        const result = await db.runAndReadAll("FROM homes_plugin_answer");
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

type Reply = { id: number; answer?: Answer; bad?: string; error?: string } | { ready: Column[] } | { failed: string };
const memoryMb = () => Number(process.env.PLACES_PROCESS_MB ?? 1200); // the worker's whole size; DuckDB's own limit is well under it
const PAGE = 4096;
const STOPPED = "The map was stopped and started again, because a question needed more memory or time than it allows. Ask again; select fewer rows or columns, or aggregate.";

// One worker process and the questions waiting on it. It is watched from here, because while DuckDB plans a question the
// worker's own JavaScript does not run: its size is read from /proc every 25 ms and it is killed past the limit. Where
// there is no /proc (a Mac in development) only the worker's own check and the deadline remain.
class Worker {
  private child!: ChildProcess;
  private starting?: Promise<void>;
  private asked = 0;
  private readonly waiting = new Map<number, { answer: (a: Answer) => void; fail: (e: Error) => void }>();
  dictionary: Column[] = [];
  peak = 0; // the largest any worker of this one has been seen, in bytes
  constructor(private readonly args: string[]) {}

  start(): Promise<void> {
    return this.starting ??= new Promise<void>((ready, failed) => {
      const here = fileURLToPath(import.meta.url), file = here.replace(/query\.(ts|js)$/, "query-worker.$1");
      // Under tsx the worker inherits its loader; anything else that runs TypeScript directly (the tests) is given it.
      const execArgv = here.endsWith(".ts") && !process.execArgv.some((a) => a.includes("tsx")) ? ["--import", "tsx"] : process.execArgv;
      const child = this.child = fork(file, this.args, { execArgv, env: { ...process.env, PLACES_PROCESS_MB: String(memoryMb()) }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      const proc = `/proc/${child.pid}`;
      if (existsSync(proc)) {
        writeFile(`${proc}/oom_score_adj`, "1000", () => {}); // if the system runs short all the same, this is what it ends first
        const watch = setInterval(() => {
          try {
            const size = Number(readFileSync(`${proc}/statm`, "utf8").split(" ")[1]) * PAGE;
            this.peak = Math.max(this.peak, size);
            if (size > memoryMb() * 1e6) child.kill("SIGKILL");
          } catch { clearInterval(watch); }
        }, 25);
        child.once("exit", () => clearInterval(watch));
      }
      child.on("message", (reply: Reply) => {
        if ("ready" in reply) { this.dictionary = reply.ready; return ready(); }
        if ("failed" in reply) return failed(new Error(reply.failed));
        const asker = this.waiting.get(reply.id);
        this.waiting.delete(reply.id);
        if (reply.answer) asker?.answer(reply.answer);
        else asker?.fail(reply.bad !== undefined ? new BadQuery(reply.bad) : new Error(reply.error));
      });
      child.on("error", (error) => failed(error)); // a process that cannot be started, or no longer be written to, is not the server's end
      child.once("disconnect", () => { // it can hear no more questions, even if it has not ended yet
        if (this.child === child) this.starting = undefined;
        child.kill("SIGKILL");
      });
      child.once("exit", (code, signal) => {
        if (this.child === child) this.starting = undefined; // the next question starts another
        failed(new Error(`the map's process ended (${code ?? signal}) before it was ready`));
        for (const [id, asker] of this.waiting) {
          this.waiting.delete(id);
          asker.fail(new BadQuery(STOPPED));
        }
      });
    });
  }

  async ask(sql: string): Promise<Answer> {
    await this.start();
    const id = ++this.asked, child = this.child;
    return new Promise<Answer>((answer, fail) => {
      // The worker stops a long question itself; if it cannot even do that, it is ended from here.
      const late = setTimeout(() => child.kill("SIGKILL"), (SECONDS + 5) * 1000);
      this.waiting.set(id, { answer: (a) => { clearTimeout(late); answer(a); }, fail: (e) => { clearTimeout(late); fail(e); } });
      child.send({ id, sql }, (error) => { // it ended just now
        const asker = error && this.waiting.get(id);
        if (asker) { this.waiting.delete(id); asker.fail(new BadQuery(STOPPED)); }
      });
    });
  }

  close() { this.child.kill("SIGKILL"); }
}

// The map as the server sees it. It may be opened more than once: each opening is a process of its own with its own limit,
// which is how the server keeps its own fixed questions (what is a walk from a home) apart from the ones ChatGPT writes.
export class Places {
  private constructor(private readonly worker: Worker) {}

  static async open(ask = "db/static/ask.sql", folder = "db/static/data/ask", root = "."): Promise<Places> {
    const places = new Places(new Worker([ask, folder, root]));
    await places.worker.start();
    return places;
  }

  get dictionary(): Column[] { return this.worker.dictionary; }
  get peak(): number { return this.worker.peak; }
  ask(sql: string): Promise<Answer> { return this.worker.ask(sql); }
  close() { this.worker.close(); }
}
