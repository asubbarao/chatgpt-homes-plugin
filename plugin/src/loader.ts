// Reads listing sites for a city nobody has asked about today. The SQL in db/ does the fetching and parsing.
import { mkdirSync, readFileSync } from "node:fs";
import type { DuckDBConnection, DuckDBValue } from "@duckdb/node-api";

const PAUSE_MS = 2000; // between two pages of the same site

// The db/ files name each other from the repo folder, as the duckdb command line would: follow their .read lines.
export function script(path: string): string {
  return readFileSync(path, "utf8").split("\n").map((line) => {
    const file = /^\.read (.+)$/.exec(line)?.[1];
    return file ? script(file) : line;
  }).join("\n");
}

type Page = { source: string; page: number; url: string; city: string; state: string; kind: string };
export type Kind = "rent" | "sale";
// `listings` settles once the homes are in, `map` once the places around them are too.
export type Load = (city: string, state: string, kind: Kind) => { listings: Promise<void>; map: Promise<void> };

// Expects to run in the repo folder.
export async function siteLoader(db: DuckDBConnection): Promise<Load> {
  mkdirSync("data/raw", { recursive: true });
  await db.run(script("db/load.sql"));
  const merge = ["db/3_places.sql", "db/5_nearby.sql", "db/6_homes.sql"].map(script).join("\n");

  const rows = async <T>(sql: string, values: DuckDBValue[] = []) => (await db.runAndReadAll(sql, values)).getRowObjectsJson() as T[];
  // Searches keep seeing the old homes until the new ones are complete.
  const mergeHomes = async () => {
    await db.run("BEGIN");
    try { await db.run(merge); await db.run("COMMIT"); } catch (error) { await db.run("ROLLBACK"); throw error; }
  };

  const save = async (page: Page): Promise<boolean> => {
    const [sent] = await rows<{ error: string | null }>("SELECT save_page(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR).error AS error", [page.source, page.url, page.city, page.state, page.kind]);
    if (sent?.error) { console.error(`${page.url}: ${sent.error}`); return false; }
    const [saved] = await rows<{ status: number | null }>("SELECT arg_max(status, fetched_at) AS status FROM raw_pages WHERE source = ? AND url = ?", [page.source, page.url]);
    if (saved?.status !== 200) console.error(`${page.url}: the site answered ${saved?.status}; not asking it again today`);
    return saved?.status === 200;
  };
  const refresh = async (sources: string[]) => {
    if (!sources.length) return;
    for (const source of sources) {
      const [done] = await rows<{ error: string | null }>("SELECT refresh_source(?::VARCHAR).error AS error", [source]);
      if (done?.error) console.error(`${source}: kept the listings it had: ${done.error}`);
    }
    await mergeHomes();
  };

  const readSites = async (city: string, state: string, kind: Kind) => {
    for (const [name, value] of Object.entries({ city, state, kind })) await db.run(`SET VARIABLE ${name} = ?`, [value]);
    const due = await rows<Page>("SELECT source, page, url, city, state, kind FROM due_pages ORDER BY source, page");
    const sites = [...Map.groupBy(due, (page) => page.source)];
    // Answer as soon as every site's first page is in; the rest arrives while the person reads.
    const working = await Promise.all(sites.map(async ([source, [first, ...rest]]) => ({ source, rest: (await save(first!)) ? rest : [] })));
    await refresh(sites.map(([source]) => source));
    return working.filter((site) => site.rest.length);
  };
  const readRest = async (sites: { source: string; rest: Page[] }[]) => {
    await Promise.all(sites.map(async ({ rest }) => {
      for (const page of rest) {
        await new Promise((done) => setTimeout(done, PAUSE_MS));
        if (!(await save(page))) return;
      }
    }));
    await refresh(sites.map((site) => site.source));
  };
  const readMap = async () => {
    const [due] = await rows<{ n: number }>("SELECT count(*)::INTEGER AS n FROM addresses_due");
    const errors: (string | null | undefined)[] = [];
    if (due?.n) {
      await db.run("COPY addresses_due TO 'data/addresses.csv' (HEADER false)");
      errors.push((await rows<{ error: string | null }>("SELECT geocode_addresses().error AS error"))[0]?.error);
      await mergeHomes();
    }
    for (const area of await rows<Record<string, DuckDBValue>>("FROM point_areas_due")) {
      const box = [area.west!, area.south!, area.east!, area.north!];
      const [done] = await rows<{ error: string | null }>("SELECT load_points(?::DOUBLE, ?::DOUBLE, ?::DOUBLE, ?::DOUBLE).error AS error", box);
      errors.push(done?.error);
      if (!done?.error) await db.run("INSERT INTO point_areas VALUES (?, ?, ?, ?, ?, ?, now())", [area.city!, area.state!, ...box]);
    }
    for (const error of errors) if (error) console.error(`map: ${error}`);
    if (errors.length) await mergeHomes();
  };

  // One job at a time, because they share a connection; a second ask for the same city joins the first.
  let queue: Promise<unknown> = Promise.resolve();
  const next = <T>(job: () => Promise<T>): Promise<T> => {
    const mine = queue.then(job);
    queue = mine.catch(console.error);
    return mine;
  };
  const running = new Map<string, ReturnType<Load>>();
  return (city, state, kind) => {
    const key = `${city}|${state}|${kind}`.toLowerCase();
    const existing = running.get(key);
    if (existing) return existing;
    const first = next(() => readSites(city, state, kind));
    const map = first.then(() => next(readMap));
    const rest = Promise.all([first, map.catch(() => undefined)]).then(([sites]) => next(() => readRest(sites))).then(() => next(readMap));
    const load = { listings: first.then(() => undefined), map };
    running.set(key, load);
    void rest.catch(() => undefined).finally(() => running.delete(key));
    return load;
  };
}
