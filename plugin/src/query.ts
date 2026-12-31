// The two Quack API processes, as the tools use them. The plugin's fixed questions to the map are routes of the homes' process
// (db/routes/map.sql). SQL that ChatGPT wrote goes to POST /sql of a second one (db/serve_sql.sql), which runs a single SELECT over the
// tables of db/static/ask.sql, and over the homes a search saved for it, and nothing else.
import { detail, Quack, QuackEnded, RouteError } from "./quack.js";

export const MOST_ROWS = 200, MOST_CHARACTERS = 200_000;

// The question cannot be answered as written. What it says goes back to ChatGPT, so that it can ask again.
export class BadQuery extends Error {
  // For the log: whether the query was wrong, or the map could not do it.
  get why() { return { [TOO_LONG]: "query_too_long", [TOO_LARGE]: "answer_too_large", [TOO_MUCH]: "out_of_memory", [STOPPED]: "map_stopped" }[
    this.message] ?? "bad_query"; }
}

// The file that a search saved is no longer there.
export class HomesGone extends BadQuery {}

export type Column = { table_name: string; column_name: string; meaning: string | null; unit: string | null };
export type Answer = { columns: { name: string; type: string }[]; rows: Record<string, unknown>[]; more: boolean };
type Asked = { problem: string | null; status: number; body: string; columns: Answer["columns"] };

const TOO_LARGE = `That answer is larger than the ${MOST_CHARACTERS / 1000} thousand characters that come back. Select fewer columns or rows, or aggregate.`;
const TOO_LONG = "That took more than 10 seconds and was stopped. Filter on a state or on zip_code, and join tables on their keys.";
const TOO_MUCH = "That needed more memory than the map allows. Select fewer rows or columns, or aggregate.";
const GONE = "The homes of that search are no longer held. Call search_homes again and pass the new homes_table.";
const STOPPED = "The map was stopped and started again. Ask again.";

// The table a question may ask beside the map's: the homes of a search (db/routes/saved.sql).
export const HOMES_COLUMNS: Column[] = ([
  ["*", "One row per home read so far that meets a search's must-haves. Only with homes_table from search_homes.", null], ["home_id", "For show_homes.", null],
  ["fits_for_sure", "False: its listing leaves out something that was required.", null], ["status", "for_sale, for_rent or not_listed.", null],
  ["property_type", "Such as single-family, condo, townhouse or apartment.", null], ["address", null, null], ["city", null, null],
    ["state", "Two letters.", null],
  ["zip_code", "Joins areas where kind = 'zip', and the other tables.", null], ["latitude", null, null], ["longitude", null, null],
  ["price_usd", "The asking price, or the rent of a month. A building's lowest.", "dollars"],
    ["usd_per_sqft", "Where there is one price and it can be trusted.", "dollars"],
  ["price_max_usd", "A building's highest.", "dollars"],
    ["price_note", "Set when the price may not be the whole home's: leave such a home out of averages.", null],
  ["bedrooms", null, null], ["bathrooms", null, null], ["sqft", null, "square feet"], ["lot_sqft", null, "square feet"], ["year_built", null, "year"],
  ["hoa_usd_month", "Its own page's; most were not read.", "dollars a month"], ["tax_usd_year", "Its own page's; most were not read.", "dollars a year"],
  ["days_on_market", null, "days"], ["last_sold_usd", null, "dollars"], ["last_sold_date", null, null],
  ["rent_yield_percent", "A year of the ZIP code's fair rent for its bedrooms, of the price.", "percent"], ["miles_away", "From the search's near.", "miles"],
  ["features", "A list: list_contains(features, '...').", null], ["source", "The site.", null], ["source_url", null, null],
] as [string, string | null, string | null][]).map(([column_name, meaning, unit]) => ({ table_name: "homes", column_name, meaning, unit }));

export class Places {
  private constructor(private readonly own: Quack, private readonly sql: Quack, readonly dictionary: Column[]) {}

  // `own` is the homes' process, `root` the repo folder. The process for ChatGPT's SQL may ask for 500 MB more than it stands at once it answers; 16
  // questions at once over the whole country ask for 200. With the live server's SQL_MEMORY of 180 MB, what DuckDB's own limit does not count can then
  // take no more than about 350 MB of memory; under the 3,000 MB of addresses it had before that was 2,200, on a server with 1,000
  // (docs/evaluation/speed.md).
  static async open(own: Quack, root = "."): Promise<Places> {
    return Places.over(own, new Quack("db/serve_sql.sql", { root, megabytes: 3000, room: 500 }));
  }
  // Over a server that somebody else set up, as the speed tests do.
  static async over(own: Quack, sql: Quack): Promise<Places> { return new Places(own, sql, await sql.rows<Column>("/dictionary")); }

  // One of the map's own routes. They only read, so one whose process ended meanwhile, as when the machine is out of memory, is
  // asked once more of the new process. ChatGPT's own SQL is not: it may be what ended it.
  async rows<Row>(path: string, body?: unknown): Promise<Row[]> {
    const ask = () => this.own.rows<Row>(`/map${path}`, body);
    return ask().catch((error: unknown) => { if (error instanceof QuackEnded) return ask(); throw error; });
  }

  // The names in the dictionary most like the ones a failed question used, so that the next try can be right.
  private nearest(failure: string, homes?: string): string {
    const dictionary = homes ? [...HOMES_COLUMNS, ...this.dictionary] : this.dictionary;
    const named = [...failure.matchAll(/"([^"]+)"/g)].map((m) => m[1]!.toLowerCase().split(".").at(-1)!);
    const score = (column: Column) => Math.max(0, ...named.map((name) => (column.column_name === name || column.table_name === name ? 3
      : column.column_name.includes(name) || name.includes(column.column_name) ? 2 : column.column_name.split("_")
        .some((part) => name.split("_").includes(part)) ? 1 : 0)));
    const close = dictionary.map((column) => ({ column, score: score(column) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
    const tables = [...new Set(dictionary.map((c) => c.table_name))].join(", ");
    return close.length ? ` Nearest in the dictionary: ${close.map(({ column: c }) => `${c.table_name}.${c.column_name}`).join(", ")}. Tables: ${tables}.`
      : ` Tables: ${tables}.`;
  }

  // Whether the process for ChatGPT's questions still answers them, asked the way they are. `within` is longer than any question may take.
  async check(within = 15_000): Promise<void> {
    let late: NodeJS.Timeout | undefined;
    const tooLate = new Promise<never>(
      (_, fail) => { late = setTimeout(() => fail(new Error(`the map did not answer within ${within / 1000} seconds`)), within); });
    try {
      const [asked] = await Promise.race([this.sql.rows<Asked>("/sql", { sql: "SELECT 1" }), tooLate]);
      if (asked!.status !== 200) throw new Error(`the map cannot answer SELECT 1: ${detail(asked!.body)}`);
    } finally { clearTimeout(late); }
  }

  // Questions under way, and whether one of them ran out of memory. Once none is left, a process that cannot answer even SELECT 1
  // is ended, and the next question starts a new one.
  private asking = 0;
  private short = false;

  // One SELECT of ChatGPT's own. `homes` names the homes a search saved, if it asks about those (Homes.saved).
  async ask(sql: string, homes?: string): Promise<Answer> {
    this.asking++;
    try { return await this.answer(sql, homes); } catch (error) {
      if (error instanceof BadQuery && error.message === TOO_MUCH) this.short = true;
      throw error;
    } finally {
      if (--this.asking === 0 && this.short) {
        this.short = false;
        await this.check().catch(() => this.asking === 0 && this.close());
      }
    }
  }

  private async answer(sql: string, homes?: string): Promise<Answer> {
    const failed = (status: number, said: string) => homes && said.includes("No files found") ? new HomesGone(GONE)
      : new BadQuery(status === 504 ? TOO_LONG : status === 507 ? TOO_LARGE : /^(\{"exception_type":")?Out of Memory/.test(said)
      ? TOO_MUCH : `${said.split("\n")[0]}${this.nearest(said, homes)}`);
    try {
      const [asked] = await this.sql.rows<Asked>("/sql", { sql, homes: homes ?? "" });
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

  close() { this.sql.close(); }
}
