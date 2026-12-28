// The map of the country, served by its own Quack API process (db/serve_map.sql). The plugin's fixed questions are routes there
// (db/routes/map.sql). ChatGPT's own SQL goes to one more, /map/ask (db/routes/ask.sql), which runs a single SELECT over the
// tables of db/static/ask.sql and nothing else: the process has no homes in it and can read no file but the map's.
import { detail, Quack, QuackEnded, RouteError } from "./quack.js";

export const MOST_ROWS = 200, MOST_CHARACTERS = 200_000;

// The question cannot be answered as written. What it says goes back to ChatGPT, so that it can ask again.
export class BadQuery extends Error {
  // For the log: whether the query was wrong, or the map could not do it.
  get why() { return { [TOO_LONG]: "query_too_long", [TOO_LARGE]: "answer_too_large", [TOO_MUCH]: "out_of_memory", [STOPPED]: "map_stopped" }[
    this.message] ?? "bad_query"; }
}

export type Column = { table_name: string; column_name: string; meaning: string | null; unit: string | null };
export type Answer = { columns: { name: string; type: string }[]; rows: Record<string, unknown>[]; more: boolean };
type Asked = { problem: string | null; status: number; body: string; columns: Answer["columns"] };

const TOO_LARGE = `That answer is larger than the ${MOST_CHARACTERS / 1000} thousand characters that come back. Select fewer columns or rows, or aggregate.`;
const TOO_LONG = "That took more than 10 seconds and was stopped. Filter on a state or on zip_code, and join tables on their keys.";
const TOO_MUCH = "That needed more memory than the map allows. Select fewer rows or columns, or aggregate.";
const STOPPED = "The map was stopped and started again. Ask again.";

// It may be opened more than once: each opening is a process of its own, which is how the server keeps its own fixed questions
// (what is a walk from a home) from waiting behind the ones ChatGPT writes.
export class Places {
  private constructor(private readonly quack: Quack, readonly dictionary: Column[]) {}

  // `root` is the repo folder. Three gigabytes of address space is about one more than the process ever holds in use.
  static async open(root = "."): Promise<Places> {
    return Places.over(new Quack("db/serve_map.sql", { root, megabytes: 3000 }));
  }
  // Over a server that somebody else set up, as the speed tests do.
  static async over(quack: Quack): Promise<Places> { return new Places(quack, await quack.rows<Column>("/map/dictionary")); }

  // One of the map's own routes. They only read, so one whose process ended meanwhile, as when the machine is out of memory, is
  // asked once more of the new process. ChatGPT's own SQL is not: it may be what ended it.
  async rows<Row>(path: string, body?: unknown): Promise<Row[]> {
    const ask = () => this.quack.rows<Row>(`/map${path}`, body);
    return ask().catch((error: unknown) => { if (error instanceof QuackEnded && path !== "/ask") return ask(); throw error; });
  }

  // The names in the dictionary most like the ones a failed question used, so that the next try can be right.
  private nearest(failure: string): string {
    const named = [...failure.matchAll(/"([^"]+)"/g)].map((m) => m[1]!.toLowerCase().split(".").at(-1)!);
    const score = (column: Column) => Math.max(0, ...named.map((name) => (column.column_name === name || column.table_name === name ? 3
      : column.column_name.includes(name) || name.includes(column.column_name) ? 2 : column.column_name.split("_")
        .some((part) => name.split("_").includes(part)) ? 1 : 0)));
    const close = this.dictionary.map((column) => ({ column, score: score(column) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
    const tables = [...new Set(this.dictionary.map((c) => c.table_name))].join(", ");
    return close.length ? ` Nearest in the dictionary: ${close.map(({ column: c }) => `${c.table_name}.${c.column_name}`).join(", ")}. Tables: ${tables}.`
      : ` Tables: ${tables}.`;
  }

  // Whether the process still answers ChatGPT's questions, asked the way they are. `within` is longer than any question may take.
  async check(within = 15_000): Promise<void> {
    let late: NodeJS.Timeout | undefined;
    const tooLate = new Promise<never>(
      (_, fail) => { late = setTimeout(() => fail(new Error(`the map did not answer within ${within / 1000} seconds`)), within); });
    try {
      const [asked] = await Promise.race([this.rows<Asked>("/ask", { sql: "SELECT 1" }), tooLate]);
      if (asked!.status !== 200) throw new Error(`the map cannot answer SELECT 1: ${detail(asked!.body)}`);
    } finally { clearTimeout(late); }
  }

  // Questions under way, and whether one of them ran out of memory. Once none is left, a process that cannot answer even SELECT 1
  // is ended, and the next question starts a new one.
  private asking = 0;
  private short = false;

  // One SELECT of ChatGPT's own.
  async ask(sql: string): Promise<Answer> {
    this.asking++;
    try { return await this.answer(sql); } catch (error) {
      if (error instanceof BadQuery && error.message === TOO_MUCH) this.short = true;
      throw error;
    } finally {
      if (--this.asking === 0 && this.short) {
        this.short = false;
        await this.check().catch(() => this.asking === 0 && this.close());
      }
    }
  }

  private async answer(sql: string): Promise<Answer> {
    const failed = (status: number, said: string) => new BadQuery(status === 504 ? TOO_LONG : status === 507 ? TOO_LARGE : said.startsWith("Out of Memory")
      ? TOO_MUCH : `${said.split("\n")[0]}${this.nearest(said)}`);
    try {
      const [asked] = await this.rows<Asked>("/ask", { sql });
      const { problem, status, body, columns } = asked!;
      if (problem) throw new BadQuery(problem);
      if (status !== 200) throw failed(status, detail(body));
      if (body.length > MOST_CHARACTERS) throw new BadQuery(TOO_LARGE);
      const rows = JSON.parse(body) as Answer["rows"];
      return { columns, rows: rows.slice(0, MOST_ROWS), more: rows.length > MOST_ROWS };
    } catch (error) {
      if (error instanceof RouteError) throw failed(error.status, error.message);
      if (error instanceof QuackEnded) throw new BadQuery(STOPPED);
      throw error;
    }
  }

  close() { this.quack.close(); }
}
