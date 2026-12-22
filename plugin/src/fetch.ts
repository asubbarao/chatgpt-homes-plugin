// How each kind of task is fetched. Every one has a connection of its own and writes only its own rows, so none waits
// for another. The SQL in db/ does the parsing.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { laterPage, type Page } from "./plan.js";
import { message, reader, Refused, taskRunner, withConnection, type Rows, type Runner, type Task, type Work } from "./runner.js";

const RECORDS = process.env.RECORDS_URL ?? "https://realestatedataset.com/data/latest";
const ADDRESSES_AT_ONCE = 200;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// The db/ files name each other from the repo folder, as the duckdb command line would: follow their .read lines.
export function script(path: string): string {
  return readFileSync(path, "utf8").split("\n").map((line) => {
    const file = /^\.read (.+)$/.exec(line)?.[1];
    return file ? script(file) : line;
  }).join("\n");
}

async function inTransaction(db: DuckDBConnection, steps: () => Promise<unknown>) {
  await db.run("BEGIN");
  try { await steps(); await db.run("COMMIT"); } catch (error) { await db.run("ROLLBACK").catch(() => undefined); throw error; }
}
// Saves what a query gives as one file, which has its final name only once it is whole.
async function save(db: DuckDBConnection, query: string, folder: string, name: string): Promise<string> {
  const file = `${folder}/${name}.parquet`, partial = `${file}.${randomUUID()}`;
  mkdirSync(folder, { recursive: true });
  try { await db.run(`COPY (${query}) TO ${literal(partial)} (FORMAT parquet)`); renameSync(partial, file); } finally { rmSync(partial, { force: true }); }
  return file;
}

// Until when a refusal holds: as long as the site says, up to a month, else a day.
export function refusedUntil(retryAfter: string | null, now = new Date()): Date {
  const seconds = Number(retryAfter), date = new Date(retryAfter ?? "");
  const day = 864e5, asked = retryAfter && Number.isFinite(seconds) ? now.getTime() + seconds * 1000 : retryAfter && date > now ? date.getTime() : now.getTime() + day;
  return new Date(Math.min(Math.max(asked, now.getTime()), now.getTime() + 30 * day)); // a header that says a century is not believed past a month
}

// One page of one site: saved as it came, then read. Leads to its later pages, and to the places of homes the site does not locate.
async function page(db: DuckDBConnection, source: string, reading: string, p: Page, ask: (tasks: Task[]) => Promise<void>) {
  const rows = reader(db);
  const file = await save(db, `FROM page_answer(${[p.url, p.city, p.state, p.kind].map(literal).join(", ")})`,
    `data/raw/source=${source}/day=${new Date().toISOString().slice(0, 10)}`, randomUUID());
  const [answer] = await rows<{ status: number; retry_after: string | null; challenge: boolean }>("SELECT status, headers->>'$.retry-after[0]' AS retry_after, is_challenge(body) AS challenge FROM read_parquet(?)", [file]);
  const { status, retry_after, challenge } = answer!;
  if (status === 401 || status === 403 || status === 429 || challenge) throw new Refused(challenge ? "it asked for proof of a browser" : status, refusedUntil(retry_after));
  if (status === 404 || status === 410) return firstPageSays(rows, source, reading, p, 0, 1); // the site has no such page: it says it lists nothing there, which is not a page that changed
  if (status !== 200) throw new Error(`the site answered ${status}`);
  await readPage(db, source, reading, p, file, ask);
}

// Kept to compare with what we read (db/5_coverage.sql).
async function firstPageSays(rows: Rows, source: string, reading: string, p: Page, reported: number | null, pages: number) {
  if (p.page === 1) await rows("INSERT OR REPLACE INTO site_totals BY NAME SELECT ? AS reading, ? AS area, ? AS source, ?::JSON AS filters, ?::INTEGER AS reported, ?::INTEGER AS pages, now() AS read_at", [reading, p.area, source, p.filters, reported, pages]);
}

// The listings of one saved page, and the tasks they lead to.
export async function readPage(db: DuckDBConnection, source: string, reading: string, p: Page, file: string, ask: (tasks: Task[]) => Promise<void>) {
  const rows = reader(db);
  await inTransaction(db, async () => {
    await db.run("DELETE FROM listings WHERE page = ?", [p.url]);
    await db.run(`INSERT INTO listings BY NAME SELECT *, ? AS page FROM page_homes(${literal(source)}, ${literal(file)}) QUALIFY row_number() OVER (PARTITION BY home_id) = 1`, [p.url]);
  });
  // No page count means no later pages.
  const [site] = await rows<{ pages: number; ceiling: number; total: number | null }>(`SELECT greatest(coalesce(f.pages, 1), 1) AS pages, s.pages AS ceiling, f.total FROM page_facts(${literal(source)}, ${literal(file)}) f, fetch_sources s WHERE s.source = ?`, [source]);
  await firstPageSays(rows, source, reading, p, site!.total, site!.pages);
  const later: number[] = []; // all of them from the first page, so that they start together
  if (p.page === 1) for (let n = 2; n <= Math.min(site!.pages, site!.ceiling); n++) later.push(n);
  const lost = await rows<Record<string, string | null>>(`SELECT DISTINCT geocode_key(address, city, state, zip_code) AS asked, regexp_replace(address, ',.*', '') AS street, city, state, zip_code
    FROM listings WHERE page = ? AND address IS NOT NULL AND city IS NOT NULL AND latitude IS NULL
      AND geocode_key(address, city, state, zip_code) NOT IN (SELECT asked FROM geocodes) ORDER BY 1`, [p.url]);
  const locate: Task[] = [];
  for (let i = 0; i < lost.length; i += ADDRESSES_AT_ONCE) {
    const addresses = lost.slice(i, i + ADDRESSES_AT_ONCE).map((a) => [a.asked, a.street, a.city, a.state, a.zip_code]);
    locate.push({ task: `locate|${createHash("md5").update(JSON.stringify(addresses)).digest("hex")}`, source: "census", area: reading, label: "where some of the homes are", detail: { addresses }, place: p.page });
  }
  await ask([...(await Promise.all(later.map((n) => laterPage(rows, source, p, n)))).flat(), ...locate]);
}

// The home records of one ZIP code: one small file, kept as published, then transformed.
export async function zip(db: DuckDBConnection, zip_code: string, from = RECORDS, folder = "data/records") {
  let file: string;
  try {
    file = await save(db, `FROM read_parquet(${literal(`${from}/zip=${zip_code}.parquet`)}, hive_partitioning = false)`, folder, `zip=${zip_code}`);
  } catch (error) {
    if (/HTTP 404/.test(message(error))) return; // some ZIP codes are only post office boxes: no homes, so no file
    throw error;
  }
  await inTransaction(db, async () => {
    await db.run("DELETE FROM records WHERE zip_code = ?", [zip_code]);
    await db.run(`INSERT INTO records BY NAME FROM record_rows(${literal(file)})`);
  });
}

// Where up to 200 addresses are.
async function locate(db: DuckDBConnection, checksum: string, addresses: (string | null)[][]) {
  const file = `data/addresses/${checksum.replace(/[^0-9a-f]/g, "")}.csv`; // only this name goes on a command line
  mkdirSync("data/addresses", { recursive: true });
  writeFileSync(file, addresses.map((address) => address.map((value) => `"${(value ?? "").replaceAll('"', "")}"`).join(",")).join("\n"));
  try { await db.run(`INSERT INTO geocodes BY NAME FROM placed_addresses(${literal(file)})`); } finally { rmSync(file); }
}

export const fetchWith = (instance: DuckDBInstance): Work => ({ task, source, area, detail }, ask) => withConnection(instance, async (db) => {
  const [what, name] = task.split("|") as [string, string];
  if (what === "page") return page(db, source, area!, detail as Page, ask);
  if (what === "zip") return zip(db, name);
  if (what === "locate") return locate(db, name, detail.addresses as (string | null)[][]);
  throw new Error(`nothing knows how to fetch ${task}`);
});

// Sets up the database and carries on with whatever a stopped server left unfinished. Expects to run in the repo folder.
export async function liveRunner(instance: DuckDBInstance): Promise<Runner> {
  await withConnection(instance, async (db) => {
    await db.run(script("db/load.sql"));
    // Sources that refuse this host (HOMES_CLOSED_SOURCES=apartmentlist,...): asked for nothing from here, and every answer says they are missing.
    const closed = (process.env.HOMES_CLOSED_SOURCES ?? "").split(",").map((source) => source.trim()).filter(Boolean);
    await reader(db)("UPDATE fetch_sources SET closed_until = NULL, closed_because = NULL WHERE closed_because = 'not read from this host'"); // taken off the list since: open again
    if (closed.length) await reader(db)("UPDATE fetch_sources SET closed_until = now() + INTERVAL 10 YEARS, closed_because = 'not read from this host' WHERE list_contains(?::JSON::VARCHAR[], source)", [JSON.stringify(closed)]);
    // The tasks follow the list: what waits for a site closed just now ends, as db/0_control.sql ends it for the others, and
    // what failed for a site that is open again may be asked for at once.
    await reader(db)(`UPDATE fetch_tasks t SET state = 'failed', finished_at = now(), landed = nextval('landings'), error = s.closed_because, due_again = s.closed_until
      FROM fetch_sources s WHERE s.source = t.source AND t.state = 'due' AND s.closed_until > now()`);
    await reader(db)(`UPDATE fetch_tasks t SET due_again = now() FROM fetch_sources s
      WHERE s.source = t.source AND t.state = 'failed' AND t.error = 'not read from this host' AND s.closed_until IS NULL`);
  });
  const runner = await taskRunner(instance, fetchWith(instance));
  runner.start();
  return runner;
}
