// Watches every request to the two Quack API processes: how long each takes, and on a run of its own, what DuckDB's profiler says of
// the SQL behind it. The plan is taken from the very statement the route runs, with the values of the request, just before it runs.
import { readdirSync, readFileSync } from "node:fs";
import { quoted } from "../evals/duckdb.js";
import { Quack, RouteError } from "../src/quack.js";
import { statements } from "./texts.js";

export type Call = { step: string; path: string; ms: number };
export type Profile = { step: string; path: string; statement: number; sql: string; held: number; plan: unknown };
type Ran = { status: number; body: string };

// What each route takes, as its CREATE ROUTE says: quackapi_routes() does not tell.
export function bodyTypes(folder: string): Map<string, string> {
  const types = new Map<string, string>(), files = readdirSync(folder).map((file) => readFileSync(`${folder}/${file}`, "utf8"));
  const prefixes = new Map(files.flatMap((sql) => [...sql.matchAll(/CREATE OR REPLACE GROUP (\w+) WITH \(prefix='([^']+)'/g)].map(([, group, prefix]) => [group!, prefix!] as const))); // a group's routes may be in several files
  for (const sql of files) for (const [, path, group, type] of sql.matchAll(/CREATE OR REPLACE ROUTE \w+ (?:POST|GET) '([^']+)' GROUP (\w+)\s+BODY TYPE '([^']+)'/g)) types.set(`${prefixes.get(group!)}${path}`, type!);
  return types;
}

export class Watched extends Quack {
  readonly calls: Call[] = [];
  readonly profiles: Profile[] = [];
  readonly unprofiled: string[] = []; // kept here, because what calls a route may live with its failing
  step = "";
  private handlers?: Map<string, string>;
  private turn: Promise<unknown> = Promise.resolve();
  constructor(private readonly plans: boolean, private readonly types: Map<string, string>, ...given: ConstructorParameters<typeof Quack>) { super(...given); }

  async routes(): Promise<Map<string, string>> {
    // The server for ChatGPT's SQL answers before it has read this route, which comes last (serve_sql.sql).
    const read = async (tries: number): Promise<{ path: string; handler: string }[]> => {
      try { return await super.rows("/test/routes"); } catch (error) {
        if (!(error instanceof RouteError && error.status === 404) || !tries) throw error;
        await new Promise((go) => setTimeout(go, 50));
        return read(tries - 1);
      }
    };
    return this.handlers ??= new Map((await read(100)).map((r) => [r.path, r.handler]));
  }

  override rows<Row>(path: string, body?: unknown): Promise<Row[]> {
    if (!this.plans) return this.timed(path, body);
    // One at a time: a plan is taken by running the statement and undoing it, which must not meet another one's rows.
    const mine = this.turn.then(async () => { await this.profile(path, body).catch((e: unknown) => { this.unprofiled.push(String(e)); }); return this.timed<Row>(path, body); });
    this.turn = mine.catch(() => undefined);
    return mine;
  }

  private async timed<Row>(path: string, body?: unknown): Promise<Row[]> {
    const { step } = this, began = performance.now();
    try { return await super.rows<Row>(path, body); } finally { this.calls.push({ step, path, ms: performance.now() - began }); }
  }

  async run(sql: string): Promise<Ran> { return (await super.rows<Ran>("/test/run", { sql }))[0]!; }

  private async profile(path: string, body: unknown = {}) {
    const handler = (await this.routes()).get(path), type = this.types.get(path);
    if (!handler) throw new Error(`no route ${path}`);
    const values = type ? `(body := from_json(${quoted(JSON.stringify(body))}, ${quoted(type)}))`
      : Object.keys(body as object).length ? `(${Object.entries(body as object).map(([name, value]) => `${name} := ${typeof value === "string" ? quoted(value) : String(value)}`).join(", ")})` : "";
    const asked = (sql: string) => `PREPARE asked AS ${sql.replace("$most", "200")}`;
    const inner = /quackapi_selfdispatch/i.test(handler) ? await this.run(`${asked(handler.replaceAll(/quackapi_selfdispatch/gi, "would_run"))}; EXECUTE asked${values}`) : null;
    if (!inner) return this.explain(path, [asked(handler)], `EXECUTE asked${values}`);
    const would = /WOULD RUN ([\s\S]*)/.exec((JSON.parse(inner.body) as { detail?: { msg: string }[] }).detail?.[0]?.msg ?? "")?.[1];
    if (!would) throw new Error(`${path} did not say what it would run: ${inner.body.slice(0, 500)}`);
    const before: string[] = [];
    for (const { sql: statement } of statements(would)) {
      if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(statement)) continue;
      await this.explain(path, before, statement);
      before.push(statement);
    }
  }

  // Everything before it runs in the same transaction, which nobody commits. The memory DuckDB holds before is not this statement's.
  private async explain(path: string, before: string[], statement: string) {
    const [held] = JSON.parse((await this.run("SELECT coalesce(sum(memory_usage_bytes), 0)::DOUBLE AS held FROM duckdb_memory()")).body) as { held: number }[];
    const { status, body } = await this.run(["BEGIN", ...before, `EXPLAIN (ANALYZE, FORMAT json) ${statement}`].join("; "));
    if (status !== 200) throw new Error(`${path}: ${body.slice(0, 800)}\n${statement.slice(0, 500)}`);
    const plan = JSON.parse((JSON.parse(body) as { explain_value: string }[])[0]!.explain_value) as unknown;
    this.profiles.push({ step: this.step, path, statement: before.length, sql: statement, held: held!.held, plan });
  }
}
