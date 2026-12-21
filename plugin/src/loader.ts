// Fetches what a search needs, when it needs it. Every piece of fetching is one small row in the control
// table (db/0_control.sql); workers here take rows a few at a time, each on its own connection, so sources
// run side by side and a slow or broken one holds up nothing. The SQL in db/ does the parsing.
import { mkdirSync, readFileSync } from "node:fs";
import type { DuckDBConnection, DuckDBInstance, DuckDBValue } from "@duckdb/node-api";

const ZIPS_AT_ONCE = 8;

export type Sources = {
  records: string; // folder of zip=<zip>.parquet and county=<fips>.parquet
  places: string;  // the Census list of which county each place is in
  towns?: string;  // the same for towns, townships and boroughs
};
export const SOURCES: Sources = {
  records: process.env.RECORDS_URL ?? "https://realestatedataset.com/data/latest",
  places: process.env.PLACES_URL ?? "https://www2.census.gov/geo/docs/reference/codes2020/national_place_by_county2020.txt",
  towns: process.env.TOWNS_URL ?? "https://www2.census.gov/geo/docs/reference/codes2020/national_cousub2020.txt",
};

// The db/ files name each other from the repo folder, as the duckdb command line would: follow their .read lines.
export function script(path: string): string {
  return readFileSync(path, "utf8").split("\n").map((line) => {
    const file = /^\.read (.+)$/.exec(line)?.[1];
    return file ? script(file) : line;
  }).join("\n");
}

export type Where = { city: string; state: string; zip_code?: string };
export type Kind = "rent" | "sale" | "any";
// `ready` settles when everything this search waits for has answered. `pending` names what has not yet,
// `failed` what could not be read.
export type Loading = { ready: Promise<void>; pending: () => string[]; failed: () => string[] };
export type Load = (where: Where, kind: Kind, wantsMap: boolean) => Loading;

type Rows = <T>(sql: string, values?: DuckDBValue[]) => Promise<T[]>;
const reader = (db: DuckDBConnection): Rows => async <T>(sql: string, values: DuckDBValue[] = []) =>
  (await db.runAndReadAll(sql, values)).getRowObjectsJson() as T[];
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Which county every city is in. Kept in the database file, so it is fetched once.
export async function readCounties(db: DuckDBConnection, sources: Sources = SOURCES): Promise<void> {
  if ((await reader(db)("FROM city_counties LIMIT 1")).length) return;
  const list = (file: string, name: string, rank: number, only = "true") => `SELECT DISTINCT STATE, unnest(census_names(${name})), concat(STATEFP, COUNTYFP), ${rank}
    FROM read_csv(${literal(file)}, delim = '|', header = true, all_varchar = true) WHERE ${only}`;
  await db.run(`INSERT INTO city_counties ${list(sources.places, "PLACENAME", 1)}
    ${sources.towns ? `UNION ALL ${list(sources.towns, "COUSUBNAME", 2, "regexp_matches(COUSUBNAME, ' (town|township|borough|village|city)$')")}` : ""}`);
}

// Lands one area's home records, whole, then transforms them. A ZIP code is one small file; a city is its
// county's file, cut to the city.
export async function readRecords(db: DuckDBConnection, where: Where, sources: Sources = SOURCES): Promise<void> {
  const rows = reader(db);
  const area = where.zip_code ? `zip=${where.zip_code}` : `city=${where.city.toLowerCase()}|${where.state.toUpperCase()}`;
  const land = async (file: string, filter = "", values: DuckDBValue[] = []) => db.run(
    `INSERT INTO landed SELECT 'realestatedataset', ?, now(), r::VARIANT FROM read_parquet(${literal(`${sources.records}/${file}.parquet`)}) r ${filter}`, [area, ...values]);
  let files: string[] = [`zip=${where.zip_code}`];
  if (!where.zip_code) {
    await readCounties(db, sources);
    const counties = await rows<{ county_fips: string }>(`SELECT DISTINCT county_fips FROM city_counties WHERE state = upper(?) AND city = city_key(?)
      QUALIFY rank = min(rank) OVER () ORDER BY 1`, [where.state, where.city]);
    if (!counties.length) throw new Error(`the Census list has no place called ${where.city} in ${where.state}`);
    files = counties.map((county) => `county=${county.county_fips}`);
  }
  await db.run("BEGIN");
  try {
    await db.run("DELETE FROM landed WHERE source = 'realestatedataset' AND area = ?", [area]);
    for (const file of files) {
      if (where.zip_code) await land(file);
      else await land(file, "WHERE city_key(r.city) = city_key(?) AND r.state = upper(?)", [where.city, where.state]);
    }
    // Transformation stage, for this area only.
    await db.run("DELETE FROM records WHERE area = ?", [area]);
    await db.run("INSERT INTO records FROM landed_records WHERE area = ?", [area]);
    await db.run("COMMIT");
  } catch (error) {
    await db.run("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

type Page = { source: string; page: number; url: string; city: string; state: string; kind: string };
type Settled = "done" | "failed";
// One row of fetch_tasks, as a search asks for it.
export type Task = { task: string; source: string; label: string; detail: Record<string, string | number | undefined>; priority: 1 | 2 };
export type Work = (task: Task["detail"] & { task: string; source: string }) => Promise<void>;

// Runs the control table. `work` does one task; `asked` adds tasks and says how each ends. A task that is
// fresh is not fetched again, and one already asked for by another search is simply waited for.
export async function taskRunner(main: DuckDBConnection, work: Work) {
  const rows = reader(main);
  // The table is only touched in turns, on one connection; each touch is a few quick local statements.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(step: () => Promise<T>): Promise<T> => {
    const mine = turn.then(step);
    turn = mine.catch(() => undefined);
    return mine;
  };
  const waiting = new Map<string, { ended: Promise<Settled>; end: (state: Settled) => void }>();
  const waitFor = (task: string) => {
    let waiter = waiting.get(task);
    if (!waiter) {
      let end!: (state: Settled) => void;
      waiter = { ended: new Promise<Settled>((resolve) => { end = resolve; }), end };
      waiting.set(task, waiter);
    }
    return waiter.ended;
  };
  const resting = new Set<string>(); // sources in the pause after a request

  const finish = async (task: string, source: string, pause_ms: number, error?: unknown) => {
    const state: Settled = error === undefined ? "done" : "failed";
    if (error !== undefined) console.error(`${task}: ${error instanceof Error ? error.message : error}`);
    await inTurn(() => main.run(`UPDATE fetch_tasks SET state = ?, finished_at = now(), seconds = epoch(now() - started_at), error = ?,
        due_again = now() + (SELECT CASE WHEN ? = 'failed' THEN retry_after_failure ELSE fresh_for END FROM fetch_sources WHERE source = ?)
      WHERE task = ?`, [state, error === undefined ? null : String(error instanceof Error ? error.message : error), state, source, task]));
    waiting.get(task)?.end(state);
    waiting.delete(task);
    if (pause_ms) { resting.add(source); setTimeout(() => { resting.delete(source); void start(); }, pause_ms); }
    void start();
  };
  const start = () => inTurn(async () => {
    for (const next of await rows<{ task: string; source: string; detail: string; pause_ms: number }>("FROM tasks_to_start")) {
      if (resting.has(next.source)) continue;
      await main.run("UPDATE fetch_tasks SET state = 'running', started_at = now() WHERE task = ?", [next.task]);
      const detail = typeof next.detail === "string" ? JSON.parse(next.detail) : next.detail;
      void work({ ...detail, task: next.task, source: next.source }).then(() => finish(next.task, next.source, next.pause_ms), (error) => finish(next.task, next.source, next.pause_ms, error ?? "failed"));
    }
  }).catch((error) => console.error(`control table: ${error}`));

  const asked = (tasks: Task[]): Promise<Promise<Settled>[]> => inTurn(async () => {
    const ends: Promise<Settled>[] = [];
    for (const t of tasks) {
      await main.run(`INSERT INTO fetch_tasks (task, source, label, detail, priority, state, asked_at) VALUES (?, ?, ?, ?::JSON, ?, 'due', now())
        ON CONFLICT (task) DO UPDATE SET state = 'due', priority = excluded.priority, asked_at = excluded.asked_at, started_at = NULL, error = NULL
        WHERE fetch_tasks.state IN ('done', 'failed') AND fetch_tasks.due_again <= now()`, [t.task, t.source, t.label, JSON.stringify(t.detail), t.priority]);
      // A search now waits for something that was only queued for later: move it up.
      await main.run("UPDATE fetch_tasks SET priority = ? WHERE task = ? AND state = 'due' AND priority > ?", [t.priority, t.task, t.priority]);
      const [row] = await rows<{ state: string }>("SELECT state FROM fetch_tasks WHERE task = ?", [t.task]);
      ends.push(row!.state === "done" || row!.state === "failed" ? Promise.resolve(row!.state) : waitFor(t.task));
    }
    return ends;
  }).finally(() => void start());

  return { asked, inTurn, rows, start };
}

// Expects to run in the repo folder.
export async function siteLoader(instance: DuckDBInstance): Promise<Load> {
  mkdirSync("data/raw", { recursive: true });
  const main = await instance.connect();
  await main.run(script("db/load.sql"));
  const merge = ["db/3_places.sql", "db/5_nearby.sql", "db/6_homes.sql"].map(script).join("\n");
  const withConnection = async <T>(doing: (db: DuckDBConnection) => Promise<T>): Promise<T> => {
    const db = await instance.connect();
    try { return await doing(db); } finally { db.closeSync(); }
  };

  const save = (page: Page) => withConnection(async (db) => {
    const ask = reader(db);
    const [sent] = await ask<{ error: string | null }>("SELECT save_page(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR).error AS error", [page.source, page.url, page.city, page.state, page.kind]);
    if (sent?.error) throw new Error(sent.error);
    const [saved] = await ask<{ status: number | null }>("SELECT arg_max(status, fetched_at) AS status FROM raw_pages WHERE source = ? AND url = ?", [page.source, page.url]);
    if (saved?.status !== 200) throw new Error(`the site answered ${saved?.status}`);
  });
  const readMap = async () => {
    const errors: (string | null | undefined)[] = [];
    await runner.inTurn(async () => {
      const [due] = await runner.rows<{ n: number }>("SELECT count(*)::INTEGER AS n FROM addresses_due");
      if (!due?.n) return;
      await main.run("COPY addresses_due TO 'data/addresses.csv' (HEADER false)");
      errors.push((await runner.rows<{ error: string | null }>("SELECT geocode_addresses().error AS error"))[0]?.error);
    });
    const areas = await runner.inTurn(() => runner.rows<Record<string, DuckDBValue>>("FROM point_areas_due"));
    await Promise.all(areas.map((area) => withConnection(async (db) => {
      const box = [area.west!, area.south!, area.east!, area.north!];
      const [done] = await reader(db)<{ error: string | null }>("SELECT load_points(?::DOUBLE, ?::DOUBLE, ?::DOUBLE, ?::DOUBLE).error AS error", box);
      errors.push(done?.error);
      if (!done?.error) await db.run("INSERT INTO point_areas VALUES (?, ?, ?, ?, ?, ?, now())", [area.city!, area.state!, ...box]);
    })));
    const failed = errors.filter(Boolean);
    if (failed.length) throw new Error(failed.join("; "));
  };
  // Folding new rows into the homes table is short and local. Searches keep seeing the old homes until it is complete.
  const mergeHomes = () => runner.inTurn(async () => {
    await main.run("BEGIN");
    try { await main.run(merge); await main.run("COMMIT"); } catch (error) { await main.run("ROLLBACK"); throw error; }
  });

  const runner = await taskRunner(main, async (task) => {
    const [what] = task.task.split("|");
    if (what === "page") {
      try { await save(task as unknown as Page); } catch (error) {
        // A site that refuses its first page is not asked for the later ones.
        await runner.inTurn(() => main.run(`UPDATE fetch_tasks SET state = 'failed', finished_at = now(), error = 'not asked: an earlier page of this site failed',
          due_again = now() + INTERVAL 24 HOURS WHERE source = ? AND state = 'due' AND detail->>'city' = ? AND detail->>'state' = ?`, [task.source, String(task.city), String(task.state)]));
        throw error;
      }
      const [parsed] = await runner.inTurn(() => runner.rows<{ error: string | null }>("SELECT refresh_source(?::VARCHAR).error AS error", [task.source]));
      if (parsed?.error) throw new Error(`kept the listings it had: ${parsed.error}`);
    } else if (what === "records") {
      await withConnection((db) => readRecords(db, { city: String(task.city), state: String(task.state), zip_code: task.zip_code === undefined ? undefined : String(task.zip_code) }));
    } else await readMap();
    await mergeHomes();
  });

  await runner.start(); // whatever a stopped server left unfinished

  const SITE_NAMES: Record<string, string> = { zumper: "Zumper", apartmentlist: "Apartment List" };
  const MAP = "schools, stations, parks and groceries nearby";
  return (where, kind, wantsMap) => {
    const city = where.city.toLowerCase(), state = where.state.toUpperCase();
    const mine = new Map<string, { label: string; state: "pending" | Settled }>();
    let planning = ["listing sites", ...(wantsMap ? [MAP] : [])]; // not in the table yet
    // Add tasks, and settle when the ones this search waits for (priority 1) have ended.
    const want = async (tasks: Task[]) => {
      const urgent = tasks.filter((t) => t.priority === 1);
      for (const t of urgent) mine.set(t.task, { label: t.label, state: "pending" });
      const ends = await runner.asked(tasks);
      await Promise.all(tasks.map(async (t, i) => { const ended = await ends[i]!; if (t.priority === 1) mine.get(t.task)!.state = ended; }));
    };
    const records = (zip_code?: string): Task => ({
      task: zip_code ? `records|zip=${zip_code}` : `records|city=${city}|${state}`, source: "realestatedataset",
      label: zip_code ? `home records for ${zip_code}` : `home records for all of ${where.city}`, detail: { city: where.city, state, zip_code }, priority: 1,
    });
    // A ZIP code is one small file, read in about a second. A whole city is its county's file, which for a
    // big city takes several seconds, so it starts now and the ZIP codes below overtake it.
    const whole = want([records(where.zip_code)]);
    // Each site's first page answers the search; its later pages are queued for while the person reads.
    const sites = (async () => {
      const kinds = kind === "any" ? ["rent", "sale"] : [kind];
      const pages = (await Promise.all(kinds.map((k) => runner.inTurn(() => runner.rows<Page>(
        "SELECT source, page, url, city, state, kind FROM city_pages(?::VARCHAR, ?::VARCHAR, ?::VARCHAR) ORDER BY source, page", [where.city, where.state, k]))))).flat();
      const asking = want(pages.map((page) => ({ task: `page|${page.url}`, source: page.source, label: SITE_NAMES[page.source] ?? page.source, detail: page, priority: page.page === 1 ? 1 : 2 })));
      planning = planning.filter((label) => label !== "listing sites");
      await asking;
    })();
    // The first listings say which ZIP codes people are being shown; read those homes next, side by side.
    const zips = where.zip_code ? sites : sites.then(async () => {
      const busiest = await runner.inTurn(() => runner.rows<{ zip_code: string }>(
        "SELECT zip_code FROM listings WHERE lower(city) = lower(?) AND state = upper(?) AND zip_code IS NOT NULL GROUP BY zip_code ORDER BY count(*) DESC, zip_code LIMIT ?", [where.city, where.state, ZIPS_AT_ONCE]));
      await want(busiest.map(({ zip_code }) => records(zip_code)));
    });
    const homes = Promise.allSettled([whole, zips]);
    // The map is only fetched for a question about what is nearby, once the homes say where to look.
    const ready = homes.then(async () => {
      if (!wantsMap) return;
      const asking = want([{ task: `map|${city}|${state}`, source: "map", label: MAP, detail: { city: where.city, state }, priority: 1 }]);
      planning = [];
      await asking;
    }).finally(() => { planning = []; });
    const labels = (state: string) => [...new Set([...mine.values()].filter((t) => t.state === state).map((t) => t.label))];
    return { ready, pending: () => [...labels("pending"), ...planning], failed: () => labels("failed") };
  };
}
