// Reads listing sites for a city nobody has asked about today. The SQL in db/ does the fetching and parsing.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";

const PAUSE_MS = 2000; // between two pages of the same site

// The db/ files are written for the duckdb command line: follow its .read lines and skip its settings.
export function script(path: string, root = dirname(dirname(path))): string {
  return readFileSync(path, "utf8").split("\n").map((line) => {
    const file = /^\.read (.+)$/.exec(line)?.[1];
    return file ? script(join(root, file), root) : line.startsWith(".") ? "" : line;
  }).join("\n");
}

type Page = { source: string; page: number; url: string; city: string; state: string; kind: string };
export type Load = (city: string, state: string, kind: "rent" | "sale") => Promise<void>;

export async function siteLoader(db: DuckDBConnection, setup: string): Promise<Load> {
  await db.run(script(setup));
  const running = new Map<string, Promise<void>>();

  const save = async (page: Page): Promise<boolean> => {
    const [row] = (await db.runAndReadAll(
      "SELECT save_page(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR).error AS error", [page.source, page.url, page.city, page.state, page.kind],
    )).getRowObjectsJson() as { error: string | null }[];
    const [saved] = (await db.runAndReadAll(
      "SELECT arg_max(status, fetched_at)::INTEGER AS status FROM raw_pages WHERE url = ?", [page.url])).getRowObjectsJson() as { status: number | null }[];
    if (row?.error) console.error(`${page.url}: ${row.error}`);
    else if (saved?.status !== 200) console.error(`${page.url}: the site answered ${saved?.status}; not asking it again today`);
    return !row?.error && saved?.status === 200;
  };
  const refresh = async (sources: string[]) => {
    for (const source of sources) {
      const [row] = (await db.runAndReadAll("SELECT refresh_source(?::VARCHAR).error AS error", [source])).getRowObjectsJson() as { error: string | null }[];
      if (row?.error) console.error(`${source}: kept the homes it had: ${row.error}`);
    }
  };

  const load = async (city: string, state: string, kind: string) => {
    await db.run("SET VARIABLE city = ?", [city]);
    await db.run("SET VARIABLE state = ?", [state]);
    await db.run("SET VARIABLE kind = ?", [kind]);
    const due = (await db.runAndReadAll("SELECT source, page, url, city, state, kind FROM due_pages ORDER BY source, page")).getRowObjectsJson() as Page[];
    if (!due.length) return;
    const sites = Map.groupBy(due, (page) => page.source);
    // Answer as soon as every site's first page is in; the rest arrives while the person reads.
    const working = await Promise.all([...sites].map(async ([source, [first, ...rest]]) => ({ source, rest: (await save(first!)) ? rest : [] })));
    await refresh([...sites.keys()]);
    void Promise.all(working.map(async ({ rest }) => {
      for (const page of rest) {
        await new Promise((done) => setTimeout(done, PAUSE_MS));
        if (!(await save(page))) return;
      }
    })).then(() => refresh(working.filter((site) => site.rest.length).map((site) => site.source))).catch(console.error);
  };

  // One city at a time, because the variables are shared; a second ask for the same city joins the first.
  let queue: Promise<void> = Promise.resolve();
  return (city, state, kind) => {
    const key = `${city}|${state}|${kind}`.toLowerCase();
    const existing = running.get(key);
    if (existing) return existing;
    const mine = queue.then(() => load(city, state, kind)).finally(() => running.delete(key));
    queue = mine.catch(() => undefined);
    running.set(key, mine);
    return mine;
  };
}
