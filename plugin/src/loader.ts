// Fetches what a search needs, when it needs it. Every source is its own job on its own connection, so
// they run side by side and a slow or broken one holds up nothing. The SQL in db/ does the parsing.
import { mkdirSync, readFileSync } from "node:fs";
import type { DuckDBConnection, DuckDBInstance, DuckDBValue } from "@duckdb/node-api";

const PAUSE_MS = 2000; // between two pages of the same site
const ZIPS_AT_ONCE = 8;
const RECORDS_FRESH = "INTERVAL 7 DAYS"; // the records are republished monthly

export type Sources = {
  records: string; // folder of zip=<zip>.parquet and county=<fips>.parquet
  places: string;  // the Census list of which county each place is in
};
export const SOURCES: Sources = {
  records: process.env.RECORDS_URL ?? "https://realestatedataset.com/data/latest",
  places: process.env.PLACES_URL ?? "https://www2.census.gov/geo/docs/reference/codes2020/national_place_by_county2020.txt",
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
// `ready` settles when every source has answered once. `pending` names the ones that have not yet,
// `failed` the ones that could not be read.
export type Loading = { ready: Promise<void>; pending: () => string[]; failed: () => string[] };
export type Load = (where: Where, kind: Kind, wantsMap: boolean) => Loading;

type Rows = <T>(sql: string, values?: DuckDBValue[]) => Promise<T[]>;
const reader = (db: DuckDBConnection): Rows => async <T>(sql: string, values: DuckDBValue[] = []) =>
  (await db.runAndReadAll(sql, values)).getRowObjectsJson() as T[];
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Lands one area's home records, whole. A ZIP code is one small file; a city is its county's file, cut to the city.
export async function readRecords(db: DuckDBConnection, where: Where, sources: Sources = SOURCES): Promise<void> {
  const rows = reader(db);
  const area = where.zip_code ? `zip=${where.zip_code}` : `city=${where.city.toLowerCase()}|${where.state.toUpperCase()}`;
  const [fresh] = await rows(`FROM area_reads WHERE source = 'realestatedataset' AND area = ? AND error IS NULL AND read_at > now() - ${RECORDS_FRESH}`, [area]);
  if (fresh) return;
  const land = async (file: string, filter = "", values: DuckDBValue[] = []) => db.run(
    `INSERT INTO landed SELECT 'realestatedataset', ?, now(), r::VARIANT FROM read_parquet(${literal(`${sources.records}/${file}.parquet`)}) r ${filter}`, [area, ...values]);
  try {
    let files: string[] = [`zip=${where.zip_code}`];
    if (!where.zip_code) {
      if (!(await rows("FROM city_counties LIMIT 1")).length) {
        await db.run(`INSERT INTO city_counties SELECT STATE, lower(regexp_replace(PLACENAME, ' [A-Za-z()]+$', '')), concat(STATEFP, COUNTYFP)
          FROM read_csv(${literal(sources.places)}, delim = '|', header = true, all_varchar = true)`);
      }
      const counties = await rows<{ county_fips: string }>("SELECT DISTINCT county_fips FROM city_counties WHERE state = upper(?) AND city = lower(?) ORDER BY 1", [where.state, where.city]);
      if (!counties.length) throw new Error(`the Census list has no place called ${where.city} in ${where.state}`);
      files = counties.map((county) => `county=${county.county_fips}`);
    }
    await db.run("BEGIN");
    await db.run("DELETE FROM landed WHERE source = 'realestatedataset' AND area = ?", [area]);
    for (const file of files) {
      if (where.zip_code) await land(file);
      else await land(file, "WHERE lower(r.city) = lower(?) AND r.state = upper(?)", [where.city, where.state]);
    }
    // Transformation stage, for this area only.
    await db.run("DELETE FROM records WHERE area = ?", [area]);
    await db.run("INSERT INTO records FROM landed_records WHERE area = ?", [area]);
    await db.run("INSERT OR REPLACE INTO area_reads VALUES ('realestatedataset', ?, now(), NULL)", [area]);
    await db.run("COMMIT");
  } catch (error) {
    await db.run("ROLLBACK").catch(() => undefined);
    await db.run("INSERT OR REPLACE INTO area_reads VALUES ('realestatedataset', ?, now(), ?)", [area, String(error)]);
    throw error;
  }
}

type Page = { source: string; page: number; url: string; city: string; state: string; kind: string };
type Job = { label: string; first: Promise<void>; state: "pending" | "done" | "failed" };

// Expects to run in the repo folder.
export async function siteLoader(instance: DuckDBInstance): Promise<Load> {
  mkdirSync("data/raw", { recursive: true });
  const main = await instance.connect();
  await main.run(script("db/load.sql"));
  const merge = ["db/3_places.sql", "db/5_nearby.sql", "db/6_homes.sql"].map(script).join("\n");
  const rows = reader(main);

  // Fetching runs side by side. Only the short local step of folding results in takes turns, on `main`.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(step: () => Promise<T>): Promise<T> => {
    const mine = turn.then(step);
    turn = mine.catch(() => undefined);
    return mine;
  };
  // Searches keep seeing the old homes until the new ones are complete.
  const mergeHomes = () => inTurn(async () => {
    await main.run("BEGIN");
    try { await main.run(merge); await main.run("COMMIT"); } catch (error) { await main.run("ROLLBACK"); throw error; }
  });
  const withConnection = async <T>(work: (db: DuckDBConnection) => Promise<T>): Promise<T> => {
    const db = await instance.connect();
    try { return await work(db); } finally { db.closeSync(); }
  };

  const save = (page: Page) => withConnection(async (db) => {
    const ask = reader(db);
    const [sent] = await ask<{ error: string | null }>("SELECT save_page(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR).error AS error", [page.source, page.url, page.city, page.state, page.kind]);
    if (sent?.error) throw new Error(`${page.url}: ${sent.error}`);
    const [saved] = await ask<{ status: number | null }>("SELECT arg_max(status, fetched_at) AS status FROM raw_pages WHERE source = ? AND url = ?", [page.source, page.url]);
    if (saved?.status !== 200) throw new Error(`${page.url}: the site answered ${saved?.status}; not asking it again today`);
  });
  const refresh = (source: string) => inTurn(async () => {
    const [done] = await rows<{ error: string | null }>("SELECT refresh_source(?::VARCHAR).error AS error", [source]);
    if (done?.error) throw new Error(`${source}: kept the listings it had: ${done.error}`);
  }).then(mergeHomes);

  const readMap = async () => {
    const errors: (string | null | undefined)[] = [];
    await inTurn(async () => {
      const [due] = await rows<{ n: number }>("SELECT count(*)::INTEGER AS n FROM addresses_due");
      if (!due?.n) return;
      await main.run("COPY addresses_due TO 'data/addresses.csv' (HEADER false)");
      errors.push((await rows<{ error: string | null }>("SELECT geocode_addresses().error AS error"))[0]?.error);
    });
    const areas = await inTurn(() => rows<Record<string, DuckDBValue>>("FROM point_areas_due"));
    await Promise.all(areas.map((area) => withConnection(async (db) => {
      const box = [area.west!, area.south!, area.east!, area.north!];
      const [done] = await reader(db)<{ error: string | null }>("SELECT load_points(?::DOUBLE, ?::DOUBLE, ?::DOUBLE, ?::DOUBLE).error AS error", box);
      errors.push(done?.error);
      if (!done?.error) await db.run("INSERT INTO point_areas VALUES (?, ?, ?, ?, ?, ?, now())", [area.city!, area.state!, ...box]);
    })));
    await mergeHomes();
    const failed = errors.filter(Boolean);
    if (failed.length) throw new Error(failed.join("; "));
  };

  // A second ask for the same thing joins the job already running instead of fetching twice.
  const jobs = new Map<string, Job>();
  const job = (key: string, label: string, work: () => Promise<void>, after?: () => Promise<void>): Job => {
    const running = jobs.get(key);
    if (running) return running;
    const mine: Job = { label, state: "pending", first: Promise.resolve() };
    mine.first = work().then(() => { mine.state = "done"; }, (error) => { mine.state = "failed"; console.error(`${label}: ${error instanceof Error ? error.message : error}`); });
    jobs.set(key, mine);
    // Forget the job once all its work is over, so tomorrow's search asks again; what is fresh is then skipped by the SQL.
    void mine.first.then(() => (mine.state === "done" ? after?.() : undefined)).catch((error) => console.error(`${label}: ${error}`)).finally(() => jobs.delete(key));
    return mine;
  };

  const SITE_NAMES: Record<string, string> = { zumper: "Zumper", apartmentlist: "Apartment List" };
  return (where, kind, wantsMap) => {
    const place = `${where.city}|${where.state}`.toLowerCase();
    const records = (zip_code?: string) => job(`records|${place}|${zip_code ?? ""}`, zip_code ? `home records for ${zip_code}` : `home records for all of ${where.city}`,
      () => withConnection((db) => readRecords(db, { ...where, zip_code })).then(mergeHomes));
    // A ZIP code is one small file, read in about a second. A whole city is its county's file, which
    // for a big city takes several seconds, so it starts now and the ZIP codes below overtake it.
    const started: Job[] = [records(where.zip_code)];
    // Which listing pages are due is a quick local question; the sites themselves are asked in the jobs.
    const sites = inTurn(async () => {
      const kinds = kind === "any" ? ["rent", "sale"] : [kind];
      const due = (await Promise.all(kinds.map((k) => rows<Page>("SELECT source, page, url, city, state, kind FROM due_pages(?::VARCHAR, ?::VARCHAR, ?::VARCHAR) ORDER BY source, page", [where.city, where.state, k])))).flat();
      for (const [source, [first, ...rest]] of Map.groupBy(due, (page) => page.source)) {
        started.push(job(`${source}|${place}|${kind}`, SITE_NAMES[source] ?? source,
          // The first page answers the search; the rest arrive while the person reads.
          () => save(first!).then(() => refresh(source)),
          async () => {
            for (const page of rest) { await new Promise((done) => setTimeout(done, PAUSE_MS)); await save(page); }
            if (rest.length) await refresh(source);
          }));
      }
    });
    // The first listings say which ZIP codes people are being shown; read those homes next, side by side.
    const zips = where.zip_code ? sites : sites.then(() => Promise.all(started.slice(1).map((j) => j.first))).then(async () => {
      const busiest = await inTurn(() => rows<{ zip_code: string }>(
        "SELECT zip_code FROM listings WHERE lower(city) = lower(?) AND state = upper(?) AND zip_code IS NOT NULL GROUP BY zip_code ORDER BY count(*) DESC, zip_code LIMIT ?", [where.city, where.state, ZIPS_AT_ONCE]));
      for (const { zip_code } of busiest) started.push(records(zip_code));
    });
    const homes = zips.then(() => Promise.all(started.map((j) => j.first))).then(() => undefined);
    // The map is only fetched for a question about what is nearby, once the homes say where to look.
    const MAP = "schools, stations, parks and groceries nearby";
    let waiting = ["listing sites", ...(wantsMap ? [MAP] : [])];
    void sites.then(() => { waiting = waiting.filter((label) => label !== "listing sites"); }, () => { waiting = []; });
    const map = !wantsMap ? homes : homes.then(() => {
      const j = job(`map|${place}`, MAP, readMap);
      started.push(j);
      waiting = [];
      return j.first;
    });
    return {
      ready: map,
      pending: () => [...started.filter((j) => j.state === "pending").map((j) => j.label), ...waiting],
      failed: () => started.filter((j) => j.state === "failed").map((j) => j.label),
    };
  };
}
