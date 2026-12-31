// How fetching runs. The fetches here are stand-ins that end when the test says so, so what is proven is the order of
// events, never a duration.
import { execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { Refused, taskRunner, type Task } from "../src/runner.js";
import { fetchWith } from "../src/fetch.js";
import * as words from "../src/words.js";
import { Quack } from "../src/quack.js";
import { HEAVY } from "../src/homes.js";
import { Data, database, Homes, webbed } from "./database.js";

type Running = { task: string; end: (error?: unknown) => void; ask: (tasks: Task[]) => Promise<void> };
// Fetches that run until told to end. `started` settles once `n` have ever started.
function standIn() {
  const running = new Map<string, Running>(), ran: string[] = [];
  let heard: (() => void)[] = [];
  const work = (t: { task: string }, ask: Running["ask"]) => new Promise<void>((resolve, reject) => {
    ran.push(t.task);
    running.set(t.task, { task: t.task, ask, end: (error) => { running.delete(t.task); if (error) reject(error); else resolve(); } });
    for (const tell of heard) tell();
  });
  const started = async (n: number) => { while (ran.length < n) await new Promise<void>((tell) => { heard = [tell]; }); };
  return { running, ran, work, started, end: (task: string, error?: unknown) => running.get(task)!.end(error) };
}
const file = (name: string, place = 0): Task => ({ task: name, source: "realestatedataset", area: null, label: name, detail: {}, place });
const page = (name: string, source = "rentable"): Task => ({ task: name, source, area: "testville|TX|rent", label: source, detail: {}, place: 1 });
const states = async (instance: Data) => Object.fromEntries((await new Homes(instance).query("SELECT task, state FROM fetch_tasks")).map((t) => [t.task, t.state]));

// One city with two ZIP codes, so that a whole search can be followed.
async function city() {
  const instance = await database(), db = new Homes(instance), fetches = standIn();
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  const runner = taskRunner(instance, fetches.work), homes = new Homes(instance, runner);
  const lists = (id: string, price: number) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'rentable' AS source, 'https://${id}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'unit' AS listing_level, '${id} Test St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 30 AS latitude, -97 AS longitude, ${price} AS price_usd, 'rent_monthly' AS price_kind`);
  return { instance, homes, lists, ...fetches };
}
const RENT = { city: "Testville", state: "TX", looking_to: "rent" } as const;
// The names db/sources/pages.sql gives to a reading.
const reading = (source: string, filters: Record<string, unknown> = {}, kind = "rent") =>
  `testville|TX|${kind}|${source}|${JSON.stringify({ zip_code: null, min_price: null, max_price: null, min_bedrooms: null, max_bedrooms: null, property_types: null, ...filters })}`;
const later: Task = { ...page("page|rentable 2"), area: reading("rentable"), label: "Rentable", place: 2 };
const RENTABLE = "page|https://www.rentable.co/testville-tx", APARTMENTLIST = "page|https://www.apartmentlist.com/tx/testville";

test("everything asked for is running before any of it ends, up to each source's ceiling", async () => {
  const instance = await database(), { work, started, ran, end, running } = standIn();
  const runner = taskRunner(instance, work);
  await runner.ask([...Array.from({ length: 20 }, (_, i) => file(`zip|${i}`, i)), ...Array.from({ length: 10 }, (_, i) => page(`page|${i}`)), page("page|x", "xome")]);
  await started(29); // 20 files, 8 of the 10 pages, and the other site
  expect(running.size).toBe(29);
  expect(ran.filter((t) => t.startsWith("page|"))).toHaveLength(9);
  end("page|0");
  await started(30); // one ended, so one more starts
  expect(running.size).toBe(29);
});

test("tasks that end together share one look for what comes next, and nothing is left unstarted", async () => {
  const instance = await database(), { work, started, ran, end, running } = standIn(), asked: string[] = [], rows = instance.rows.bind(instance);
  instance.rows = ((path: string, body?: unknown) => { asked.push(path); return rows(path, body); }) as typeof instance.rows;
  const runner = taskRunner(instance, work);
  await runner.ask(Array.from({ length: 60 }, (_, i) => file(`zip|${i}`, i)));
  await started(32);
  asked.length = 0;
  for (const task of [...running.keys()].slice(0, 28)) end(task);
  await started(60);
  expect(new Set(ran).size).toBe(60);
  expect(asked.filter((path) => path === "/fetch/end")).toHaveLength(28);
  expect(asked.filter((path) => path === "/fetch/claim").length).toBeLessThan(28);
});

test("a search does not wait behind another one", async () => {
  const instance = await database(), { work, started, ran, end } = standIn();
  const runner = taskRunner(instance, work);
  await runner.ask(Array.from({ length: 60 }, (_, i) => file(`zip|big${i}`, i))); // more than the ceiling
  await started(32);
  await runner.ask([file("zip|small", 0), page("page|small")]);
  await started(33);
  expect(ran.at(-1)).toBe("page|small"); // another source has room of its own
  end("zip|big0");
  await started(34);
  expect(ran.at(-1)).toBe("zip|small"); // and here it is next, before the other search's remaining 28
});

test("what is running or fresh is not fetched again; what failed is, once it may be", async () => {
  const instance = await database(), { work, started, ran, end } = standIn();
  const runner = taskRunner(instance, work);
  const landed = (task: string) => runner.next((t) => t.task === task).heard;
  await runner.ask([file("zip|1"), file("zip|2")]);
  await started(2);
  await runner.ask([file("zip|1")]);
  const both = Promise.all([landed("zip|1"), landed("zip|2")]);
  end("zip|1"); end("zip|2", new Error("no answer"));
  await both;
  await runner.ask([file("zip|1"), file("zip|2")]);
  expect(await states(instance)).toEqual({ "zip|1": "done", "zip|2": "failed" });
  expect(ran).toHaveLength(2);
  await instance.query("UPDATE fetch_tasks SET due_again = now()");
  await runner.ask([file("zip|1"), file("zip|2")]);
  await started(4);
  expect(ran.slice(2).sort()).toEqual(["zip|1", "zip|2"]);
});

test("a site that refuses is asked for nothing more, and other sites carry on", async () => {
  const instance = await database(), { work, started, ran, end } = standIn();
  const runner = taskRunner(instance, work);
  await runner.ask([...Array.from({ length: 10 }, (_, i) => page(`page|${i}`)), page("page|x", "xome")]);
  await started(9);
  const last = runner.next((t) => t.task === "page|9").heard;
  end("page|0", new Refused(429, new Date(Date.now() + 36e5)));
  await last; // it was still due, and is told no without being fetched
  await runner.ask([page("page|new"), page("page|y", "xome")]);
  await started(10);
  expect(ran.at(-1)).toBe("page|y");
  expect(await states(instance)).toMatchObject({ "page|0": "failed", "page|8": "failed", "page|9": "failed", "page|new": "failed", "page|1": "running", "page|x": "running" });
  const [why] = await instance.query("SELECT error FROM fetch_tasks WHERE task = 'page|new'");
  expect(why!.error).toContain("not asked: the site refused (429)");
});

// The database's process can end at any step, as when the machine runs out of memory: the step fails, and the next call starts it again.
const failsOnce = (instance: Data, at: string[]) => {
  const rows = instance.rows.bind(instance), left = new Set(at);
  instance.rows = (async (path: string, body?: unknown) => { if (left.delete(path)) throw new Error("ended while answering"); return rows(path, body); }) as typeof instance.rows;
};
test("a look for what may start that fails is made again, so nothing asked for waits for good", async () => {
  const instance = await database(), { work, started, ran } = standIn(), runner = taskRunner(instance, work);
  failsOnce(instance, ["/fetch/claim"]);
  await runner.ask([file("zip|1")]);
  await started(1);
  expect(ran).toEqual(["zip|1"]);
});
test.each([["/fetch/close"], ["/fetch/refuse"]])("a refusal that %s could not write down is still told to whoever waits", async (at) => {
  const instance = await database(), { work, started, end } = standIn(), runner = taskRunner(instance, work);
  await runner.ask([page("page|0")]);
  await started(1);
  failsOnce(instance, [at]);
  const landed = runner.next((t) => t.task === "page|0").heard;
  end("page|0", new Refused(429, new Date(Date.now() + 36e5)));
  await landed;
  expect(await states(instance)).toEqual({ "page|0": "failed" });
});
test("an ending that could not be written at all does not stop what is next in line", async () => {
  const instance = await database(), { work, started, ran, end } = standIn(), runner = taskRunner(instance, work);
  await runner.ask(Array.from({ length: 33 }, (_, i) => file(`zip|${i}`, i)));
  await started(32);
  failsOnce(instance, ["/fetch/end", "/fetch/give_up"]);
  await instance.query("UPDATE fetch_tasks SET state = 'due' WHERE task = 'zip|0'"); // as db/0_control.sql does when the process starts again
  end("zip|0");
  await started(33);
  expect(ran).toHaveLength(33);
});

// Found on 2026-12-30: each request to the Census Bureau held 87 MB for as long as it took, up to four at once, and searches ran out of memory.
test("while the Census Bureau looks up addresses, the request holds next to nothing in memory", async () => {
  const instance = await database(), folder = mkdtempSync(join(tmpdir(), "census-")), file = join(folder, "asked.csv"), pipe = `${file}.pipe`;
  const [macro] = /CREATE OR REPLACE MACRO census_asked[\s\S]*?;\n/.exec(readFileSync(new URL("../../db/4_map.sql", import.meta.url), "utf8"))!;
  // The Bureau is a pipe that says nothing until the test does. How the macro reads what curl says stays as it is.
  execFileSync("mkfifo", [pipe]);
  await instance.query(macro.replace(/read_csv\([\s\S]*?\|'\)/, "read_csv(concat(p_file, '.pipe')"));
  writeFileSync(`${file}.answer`, `"1 A St|T|TX|1","1 A St, T, TX, 1","Match","Exact","1 A ST, T, TX, 00001","-97.5,30.5","7","L"\n`);
  const held = async () => (await instance.query<{ mb: number }>("SELECT sum(memory_usage_bytes) / 1e6 AS mb FROM duckdb_memory()"))[0]!.mb;
  const before = await held(), bureau = await open(pipe, "r+"), located = instance.rows("/fetch/locate", { file });
  try {
    await new Promise((go) => setTimeout(go, 500));
    expect(await held() - before).toBeLessThan(10);
  } finally { await bureau.write("200"); await bureau.close(); }
  await located;
  expect(await instance.query("SELECT latitude, longitude, zip_code FROM geocodes")).toEqual([{ latitude: 30.5, longitude: -97.5, zip_code: "00001" }]);
});

// Seen on 2026-12-30 with five people searching at once: the database ran out of memory while it wrote, and every search after that one failed.
test("a database that refuses every question after a fatal fault is started again", async () => {
  const instance = new Data(`plugin/test/${webbed ? "with" : "without"}_webbed.sql`, { root: fileURLToPath(new URL("../..", import.meta.url)),
    env: { REAL_MAP: "no" } });
  const said = "FATAL Error: Failed: database has been invalidated because of a previous fatal error. The database must be restarted prior to being used again.";
  try {
    await instance.start();
    const before = instance.answering;
    await expect(instance.query("SELECT error('Out of Memory Error: something else')")).rejects.toThrow(/something else/);
    expect(instance.answering).toBe(before); // an ordinary failure ends nothing
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(instance.query(`SELECT error('${said}')`)).rejects.toThrow(/fatal fault/);
    const lines = logged.mock.calls.map(([line]) => String(line)).join("");
    logged.mockRestore();
    expect(lines).toContain('"why":"fatal fault"'); // or it reads as the system taking its memory
    expect(await instance.query("SELECT 1 AS n")).toEqual([{ n: 1 }]);
    expect(instance.answering).not.toBe(before);
  } finally { instance.close(); }
});

// Review of 2026-12-22, item 12: a site closed with HOMES_CLOSED_SOURCES went through the words of a site that failed, so every answer apologised.
// Found on 2026-12-30: two databases started at once were given the same port, Quack API let both listen on it, and a question
// reached the one that has another key: "Invalid authentication credentials".
test("the port of a database is given to no other one for as long as it runs", async () => {
  const { heldPort } = await import("../src/quack.js");
  const data = await database();
  await data.query("SELECT 1");
  const port = Number(new URL((await (data as unknown as { running: Promise<{ url: string }> }).running).url).port);
  // where it is taken: "" if it is not
  const taken = () => heldPort(port).then(({ release }) => { release(); return ""; }, (error: { address: string }) => error.address);
  const held = await taken();
  expect(["127.0.0.2", "::1"]).toContain(held);
  data.close();
  await vi.waitFor(async () => expect(await taken()).not.toBe(held)); // let go: only connections that have just ended may still be on the other one
});

test("a site this server is set not to ask has not failed, and a site that refuses has", async () => {
  const { homes, lists, started, end } = await city();
  await homes.query("UPDATE fetch_sources SET closed_until = now() + INTERVAL 10 YEARS, closed_because = 'not read from this host' WHERE source = 'apartmentlist'"); // as db/carry_on.sql does
  await lists("z:1", 1000);
  await homes.search(RENT, {}, 10);
  await started(1);
  end(RENTABLE);
  await expect.poll(async () => (await homes.query("SELECT state FROM fetch_tasks WHERE task = ?", [RENTABLE]))[0]!.state).toBe("done");
  const found = await homes.search(RENT, {}, 10);
  expect(found.could_not_read).toEqual([]);
  expect(found.coverage.sites.map((s) => s.name)).toEqual(["Rentable"]);
  expect(found.coverage.summary).toContain("Apartment List is not read from this server.");
  expect(found.coverage.summary).not.toContain("could not be read");
  expect(found.coverage.summary).not.toContain("refused");
  // the same site, when it is the site that said no
  await homes.query("UPDATE fetch_sources SET closed_because = 'not asked: the site refused (429)' WHERE source = 'apartmentlist'");
  await homes.query("UPDATE fetch_tasks SET error = 'not asked: the site refused (429)' WHERE source = 'apartmentlist'");
  const refused = await homes.search(RENT, {}, 10);
  expect(refused.could_not_read).toHaveLength(1);
  expect(refused.coverage.sites.map((s) => s.name)).toEqual(["Apartment List", "Rentable"]);
});

test("a server that stopped half way carries on when it starts again", async () => {
  const instance = await database(), before = standIn(), after = standIn();
  await taskRunner(instance, before.work).ask([file("zip|1"), file("zip|2")]);
  await before.started(2);
  await instance.query(readFileSync("../db/0_control.sql", "utf8"));
  taskRunner(instance, after.work).start();
  await after.started(2);
  expect(after.ran.sort()).toEqual(["zip|1", "zip|2"]);
});

test("a search answers at the first landing that brings homes, and says what is still loading", async () => {
  const { homes, lists, started, end, running } = await city();
  let answered = false;
  const answer = homes.search(RENT, {}, 10).then((r) => { answered = true; return r; });
  await started(2); // both sites at once, and no home records yet: there is no listing for them to add to
  const heard: string[][] = [];
  const watching = homes.search(RENT, {}, 10, { heard: (l) => heard.push(l.still_loading) });
  end(APARTMENTLIST); // landed, but brings nothing to rent
  await expect.poll(() => heard.at(-1)).toEqual(["Rentable (1 page)"]);
  expect(answered).toBe(false);
  await running.get(RENTABLE)!.ask([later]); // its first page says there is a second
  await lists("z:1", 1000);
  end(RENTABLE);
  expect((await answer).homes.map((h) => h.home_id)).toEqual(["z:1"]);
  await watching;
  await started(3);
  expect([...running.keys()]).toEqual(["page|rentable 2"]); // nobody waited for the rest, and home records are not asked for while a list still lands
  // Asked again, with homes there: answers at once, with nothing landing in between.
  expect(await homes.search(RENT, {}, 10)).toMatchObject({ homes: [{ home_id: "z:1" }], still_loading: ["Rentable (1 page)"] });
  // With the lists in, the records are read of the ZIP code that has a home on the list, and of no other.
  end("page|rentable 2");
  await expect.poll(async () => { await homes.search(RENT, {}, 10); return [...running.keys()]; }).toEqual(["zip|00001"]);
});

test("homes in new ZIP codes that land while the first answer is made do not hold it back", async () => {
  const { instance, homes, lists, started } = await city(), rows = instance.rows.bind(instance);
  await lists("z:1", 1000);
  let answers = 0;
  vi.spyOn(instance, "rows").mockImplementation(async (path, body) => {
    if (path === "/homes/rank") { // a page of another ZIP code lands each time
      const zip_code = `0001${++answers}`;
      await homes.query(`INSERT INTO listings BY NAME SELECT * REPLACE ('z:' || ? AS home_id, ? AS zip_code) FROM listings WHERE home_id = 'z:1'`, [zip_code, zip_code]);
    }
    return rows(path, body) as never;
  });
  // a year built is what home records tell, so those of every ZIP code are read
  expect(await homes.search(RENT, { nice_to_have: { min_year_built: 2000 } }, 10)).toMatchObject({ homes: [{ home_id: "z:1" }] });
  expect(answers).toBe(1);
  await started(4); // both sites, and the records of both ZIP codes: the late one's were asked for as well
});

test("a search that finds nothing answers when all of its tasks have ended", async () => {
  const { homes, started, running, end } = await city();
  const answer = homes.search(RENT, {}, 10);
  await started(2);
  for (const task of [...running.keys()]) end(task, task === RENTABLE ? new Error("no answer") : undefined);
  expect(await answer).toMatchObject({ homes_in_area: 0, still_loading: [], could_not_read: ["Rentable (1 page)"] });
});

test("the list on screen is told at each landing, only what changed, until everything has landed", async () => {
  const { homes, lists, started, end, running } = await city();
  await lists("z:1", 1000);
  const first = await homes.search(RENT, {}, 10);
  const { versionOf } = await import("../src/homes.js");
  const shown = Object.fromEntries(first.homes.map((h) => [h.home_id, versionOf(h)]));
  await started(2);
  const second = homes.updates(RENT, {}, 10, first.marker, shown);
  await lists("z:2", 900);
  end(APARTMENTLIST);
  const update = await second;
  expect(update.homes.map((h) => h.home_id)).toEqual(["z:2"]); // z:1 has not changed
  expect(update.order).toEqual(["z:2", "z:1"]);
  expect(update.done).toBe(false);
  // A later page is found while one is read: it belongs to this search too.
  for (const h of update.homes) shown[h.home_id] = versionOf(h);
  await running.get(RENTABLE)!.ask([later]);
  await started(3);
  end(RENTABLE);
  let last = await homes.updates(RENT, {}, 10, update.marker, shown);
  expect(last).toMatchObject({ homes: [], done: false, still_loading: ["Rentable (1 page)"] });
  // With the lists in, the records of the homes on the list are asked for, and the list stays open for them.
  const lists_in = homes.updates(RENT, {}, 10, last.marker, shown);
  end("page|rentable 2");
  last = await lists_in;
  expect(last).toMatchObject({ done: false, still_loading: ["home records"] });
  await started(4);
  const final = homes.updates(RENT, {}, 10, last.marker, shown);
  end("zip|00001");
  expect(await final).toMatchObject({ homes: [], done: true, still_loading: [] });
});

// Rentable says it has 30 pages. Two lists share a round, so each is read to page 5, then 13, then 37 or its last.
test("a big city is read in part, deeper when little fits or when asked", async () => {
  const { homes, lists, started, end, ran, running } = await city();
  const pages = () => ran.filter((t) => t.startsWith(RENTABLE)).length, land = () => { for (const task of [...running.keys()]) end(task); };
  await lists("z:1", 1000);
  await homes.search(RENT, {}, 10);
  await started(2);
  await homes.query("INSERT INTO site_totals BY NAME SELECT ? AS reading, 'testville|TX|rent' AS area, 'rentable' AS source, '{}'::JSON AS filters, 900 AS reported, 30 AS pages, now() AS read_at", [reading("rentable")]);
  land(); // nobody asks again, and the round is read all the same
  await started(6);
  expect(pages()).toBe(5);
  // one home is little: the next round is asked for without anybody saying so
  land();
  await expect.poll(async () => { await homes.search(RENT, {}, 10); return pages(); }).toBe(13);
  // with plenty it stops there, says that there is more, and reads that when asked
  await homes.query("INSERT INTO listings BY NAME SELECT listings.* REPLACE (concat('z:', i) AS home_id, concat(i, ' Test St') AS address, concat('https://', i) AS source_url) FROM listings, range(100, 160) t(i) WHERE home_id = 'z:1'");
  const all = async (round: number) => {
    const landing = setInterval(land, 50);
    let last = await homes.updates(RENT, {}, 10, 0, {}, { round });
    while (!last.done) last = await homes.updates(RENT, {}, 10, last.marker, {}, { round });
    clearInterval(landing);
    return last;
  };
  const enough = await all(1);
  expect([pages(), enough.next_round]).toEqual([13, 3]);
  expect(enough.coverage.summary).toContain("13 of its 30 pages were read");
  expect((await all(3)).next_round).toBeNull();
  expect(pages()).toBe(30);
}, 60_000);

// Rentable, thirty pages long, read to page `to` some time ago.
async function readBefore(homes: Homes, to: number, due_again: string) {
  await homes.query(`INSERT INTO fetch_tasks BY NAME SELECT concat('page|https://www.rentable.co/testville-tx', CASE WHEN p > 1 THEN concat('?page=', p) ELSE '' END) AS task, 'rentable' AS source, ? AS area, 'Rentable' AS label,
      {'url': 'https://www.rentable.co/testville-tx', 'city': 'Testville', 'state': 'TX', 'kind': 'rent', 'page': p, 'filters': '{}', 'area': 'testville|TX|rent', 'leaves_out': NULL}::JSON AS detail, p AS place, 'done' AS state, now() AS asked_at, now() AS finished_at, 0 AS landed, now() + INTERVAL '${due_again}' AS due_again
    FROM range(1, ${to + 1}) t(p)`, [reading("rentable")]);
  await homes.query("INSERT INTO site_totals BY NAME SELECT ? AS reading, 'testville|TX|rent' AS area, 'rentable' AS source, '{}'::JSON AS filters, 900 AS reported, 30 AS pages, now() AS read_at", [reading("rentable")]);
}
const many = (homes: Homes) => homes.query("INSERT INTO listings BY NAME SELECT listings.* REPLACE (concat('z:', i) AS home_id, concat(i, ' Test St') AS address, concat('https://', i) AS source_url) FROM listings, range(100, 160) t(i) WHERE home_id = 'z:1'");
async function untilDone(homes: Homes, land: () => void, wants = {}, round = 1) {
  const landing = setInterval(land, 50);
  try {
    let last = await homes.updates(RENT, wants, 10, 0, {}, { round });
    while (!last.done) last = await homes.updates(RENT, wants, 10, last.marker, {}, { round });
    return last;
  } finally { clearInterval(landing); }
}

test("what is on record in a big city is looked through a few ZIP codes at a time, and the answer says which", async () => {
  const { homes, end, ran, running } = await city();
  await homes.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, zip_code, 1 AS turn FROM static_zips WHERE starts_with(zip_code, '770') AND homes.total > 0");
  const [zips] = await homes.query("SELECT count(*)::INTEGER AS n FROM static_city_zips"), read = () => ran.filter((t) => t.startsWith("zip|")).map((t) => t.slice(4));
  const record = (zip: string, n: number) => homes.query(`INSERT INTO records BY NAME SELECT concat('r', '${zip}', i) AS record_id, now() AS fetched_at, concat(i, ' Test St') AS street, 'Testville' AS city, 'TX' AS state, '${zip}' AS zip_code, 'testville' AS city_key,
    concat(street_key(street), '|', zip_code) AS address_key, concat(building_key(street), '|', zip_code) AS building, 'single-family' AS property_type, 3 AS bedrooms, []::VARCHAR[] AS features, 29.7 AS latitude, -95.4 AS longitude FROM range(${n}) t(i)`);
  const OFF = { city: "Testville", state: "TX", looking_to: "off_market" } as const;
  const all = async (where: Parameters<Homes["updates"]>[0], round = 1) => {
    const landing = setInterval(() => { for (const task of [...running.keys()]) end(task); }, 30);
    try {
      let last = await homes.updates(where, {}, 10, 0, {}, { round });
      while (!last.done) last = await homes.updates(where, {}, 10, last.marker, {}, { round });
      return last;
    } finally { clearInterval(landing); }
  };
  // Nothing is on record in the first part, so the others are read without anybody asking, and never the whole city.
  const none = await all(OFF), first = read();
  expect(first.length).toBeLessThan(zips!.n as number);
  expect([none.total_matches, none.next_round, none.coverage.partial]).toEqual([0, null, true]);
  expect(none.coverage.summary).toContain(`in ZIP codes ${first.join(", ")} only`);
  // the parts hold about as many homes as a merge takes quickly
  const [held] = await homes.query("SELECT sum(homes.total)::INTEGER AS homes FROM static_zips WHERE list_contains(string_split(?, ','), zip_code)", [first.join(",")]);
  expect(held!.homes).toBeLessThanOrEqual(120_000);
  expect(held!.homes).toBeGreaterThan(60_000);

  // With plenty in the first part it stops there and offers the next, which holds what the first held and more.
  const again = new Homes((homes as unknown as { quack: Data }).quack, (homes as unknown as { runner: ReturnType<typeof taskRunner> }).runner);
  await record(first[0]!, 60);
  // The place kept for small searches goes by what was asked for: a part of the city is as small as a ZIP code, and its searches would crowd it.
  const asked = vi.spyOn((homes as unknown as { quack: Data }).quack, "rows"), small = () => [...new Set(asked.mock.calls.splice(0)
    .filter(([path]) => HEAVY.routes.test(path)).map(([path, , how]) => `${path} ${how?.small}`))].toSorted();
  const one = await again.search(OFF, {}, 10);
  expect(small()).toEqual(["/homes/merge false", "/homes/rank_unlisted false"]);
  // nor is it small when a home of that list is opened after more has landed there
  await homes.query("UPDATE record_zips SET fetched_at = now() + INTERVAL 1 SECOND");
  await again.byIds([one.homes[0]!.home_id]);
  expect(small()).toEqual(["/homes/merge false"]);
  const ZIP = { zip_code: first.at(-1)!, state: "TX", looking_to: "off_market" } as const, zip = await again.search(ZIP, {}, 10);
  await again.saved(zip.homes_table);
  await again.onMap(ZIP, {}, []);
  expect(small()).toEqual(["/homes/merge true", "/homes/on_map_unlisted true", "/homes/rank_unlisted true", "/homes/save true"]);
  asked.mockRestore();
  expect(one.total_matches).toBe(60);
  expect(one.next_round).toBe(2);
  const [left] = /in (\d+) more ZIP codes of what was asked/.exec(one.coverage.summary)!.slice(1), two = await again.search(OFF, {}, 10, { round: 2 });
  expect([two.total_matches, two.next_round]).toEqual([60, 3]);
  expect(Number(/in (\d+) more ZIP codes of what was asked/.exec(two.coverage.summary)![1])).toBeLessThan(Number(left));
  // A question about all the homes of a search, and its map, look where the search did, however it was sorted and when it was.
  const looked = (said: { coverage: { summary: string } }) => /in ZIP codes? ([\d, ]+) only/.exec(said.coverage.summary)![1]!.split(", ");
  await record(looked(two).find((zip) => !looked(one).includes(zip))!, 40);
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const wants of [{}, { sort: "lowest_price" as const }]) {
    const found = await again.search(OFF, wants, 10, { round: 3 });
    expect(found.total_matches).toBe(100);
    vi.setSystemTime(Date.now() + 601_000);
    expect((await again.saved(found.homes_table))!.homes).toBe(100);
    expect((await again.onMap(OFF, wants, [])).total).toBe(100);
  }
  // and once the list has gone further than the search did, its map goes as far as the list
  const early = new Homes((homes as unknown as { quack: Data }).quack, (homes as unknown as { runner: ReturnType<typeof taskRunner> }).runner);
  const first60 = await early.search(OFF, {}, 10);
  expect(first60.total_matches).toBe(60);
  vi.setSystemTime(Date.now() + 601_000);
  let list = await early.updates(OFF, {}, 10, 0, {}, { round: 3 });
  while (!list.done) list = await early.updates(OFF, {}, 10, list.marker, {}, { round: 3 });
  expect([list.total_matches, (await early.onMap(OFF, {}, [])).total, (await early.saved(first60.homes_table))!.homes]).toEqual([100, 100, 100]);
  vi.useRealTimers();
  // ZIP codes somebody named are gone through to the end without being asked again.
  const named = await all({ state: "TX", zip_codes: first.slice(0, 5), looking_to: "off_market" });
  expect([named.next_round, named.coverage.summary]).toEqual([null, expect.not.stringContaining("only, and not in")]);
}, 60_000);

test("cheapest first: a sample says what cheap is there, and then the cheap homes alone are read, all of them", async () => {
  for (const enough of [true, false]) {
    const { homes, lists, end, ran, running } = await city();
    // the sample, of 900 there: 60 homes from $1,001 up, or 20, which are too few to say what cheap is
    await lists("z:1", 1000);
    await homes.query(`INSERT INTO listings BY NAME SELECT listings.* REPLACE (concat('z:', i) AS home_id, concat(i, ' Test St') AS address, concat('https://', i) AS source_url, 900 + i AS price_usd) FROM listings, range(101, ${enough ? 161 : 121}) t(i) WHERE home_id = 'z:1'`);
    await homes.query("DELETE FROM listings WHERE home_id = 'z:1'");
    await readBefore(homes, 9, "1 DAY");
    // Apartment List can be asked for a price, Rentable cannot and is read whole
    let capped = "";
    const land = async () => {
      const task = [...running.keys()].find((t) => t.includes("price_max="));
      if (task && !capped) {
        capped = task;
        await homes.query("INSERT INTO listings BY NAME SELECT listings.* REPLACE (concat('c:', i) AS home_id, concat(i, ' Low St') AS address, concat('https://c', i) AS source_url, 500 + i AS price_usd) FROM listings, range(1, 41) t(i) WHERE home_id = 'z:101'");
      }
      for (const task of [...running.keys()]) end(task);
    };
    const last = await untilDone(homes, () => void land(), { sort: "lowest_price" }), { homes: best } = await homes.search(RENT, { sort: "lowest_price" }, 12);
    expect(capped).toBe(enough ? `${APARTMENTLIST}?price_max=1025` : "");
    expect(ran.filter((t) => t.startsWith(RENTABLE)).length).toBe(21);
    expect(last.coverage.summary.startsWith("For the cheapest first, the sites were asked for homes up to $1,025.")).toBe(enough);
    expect(best.map((h) => h.price_usd)).toEqual(Array.from({ length: 12 }, (_, i) => (enough ? 501 : 1001) + i));
  }
  // somebody who wants more than the first did gets an answer of their own, not the first one's
  const { homes, lists, end, running, ran } = await city();
  await lists("z:1", 1000);
  await homes.query("INSERT INTO listings BY NAME SELECT listings.* REPLACE (concat('z:', i) AS home_id, concat(i, ' Test St') AS address, concat('https://', i) AS source_url, 900 + i AS price_usd, CASE WHEN i < 140 THEN 500 ELSE 2000 END AS sqft) FROM listings, range(101, 201) t(i) WHERE home_id = 'z:1'");
  await readBefore(homes, 9, "1 DAY");
  await homes.query("INSERT INTO site_totals BY NAME SELECT ? AS reading, 'testville|TX|rent' AS area, 'apartmentlist' AS source, '{}'::JSON AS filters, 900 AS reported, 30 AS pages, now() AS read_at", [reading("apartmentlist")]);
  const land = () => { for (const task of [...running.keys()]) end(task); };
  await untilDone(homes, land, { sort: "lowest_price" });
  await untilDone(homes, land, { sort: "lowest_price", must_have: { min_sqft: 1500 } });
  expect(ran.filter((t) => t.includes("price_max=")).map((t) => t.split("=").at(-1))).toEqual(["1024", "1064"]);
}, 60_000);

test("a street is asked for by its key: every spelling of it is found, on a listing without a ZIP code too, and the statements that judge homes do not spell streets", async () => {
  const { homes, instance, lists } = await city(), load = new Homes(instance);
  const at = { a: "12 North Oak Street", b: "14 N Oak St", c: "9 Oakwood Dr", d: "16 Oak" };
  for (const id of Object.keys(at)) await lists(`z:${id}`, 1000);
  for (const [id, address] of Object.entries(at)) await homes.query("UPDATE listings SET address = ?, zip_code = CASE WHEN home_id = 'z:d' THEN NULL ELSE zip_code END WHERE home_id = ?", [address, `z:${id}`]);
  const wants = { must_have: { street: "N. Oak St" } }, ids = (found: { home_id: string }[]) => found.map((h) => h.home_id).sort();
  expect(ids((await load.search(RENT, wants, 10)).homes)).toEqual(["z:a", "z:b", "z:d"]);
  expect((await load.onMap(RENT, wants, [])).total).toBe(3);
  expect((await load.byIds(["z:a", "z:c"], wants)).map((h) => h.criteria[0]!.result)).toEqual(["met", "missed"]);
  // written out in them, the macro was half of what planning a search cost
  const spelled = await homes.query("SELECT function_name FROM duckdb_functions() WHERE contains(macro_definition, 'street_key') AND function_name IN ('criteria_read', 'home_meets', 'homes_that_fit', 'homes_opened')");
  expect(spelled).toEqual([]);
}, 60_000);

test("a place two sites spell differently is on the street of the spelling that is shown", async () => {
  const { homes, instance, lists } = await city(), load = new Homes(instance);
  await lists("a:1", 1000);
  await homes.query("INSERT INTO listings BY NAME SELECT listings.* REPLACE ('b:1' AS home_id, 'b' AS source, 'https://b' AS source_url, '1742 N Westland Dr' AS address) FROM listings WHERE home_id = 'a:1'");
  await homes.query("UPDATE listings SET address = '1742 Westland' WHERE home_id = 'a:1'");
  const on = async (street: string) => (await load.search(RENT, { must_have: { street } }, 10)).homes.map((h) => h.address);
  expect(await on("N Westland Dr")).toEqual(["1742 N Westland Dr"]);
  expect([await on("S Westland"), await on("Westland Ave")]).toEqual([[], []]);
}, 60_000);

test("a merge that a newer one has replaced goes at once, but never from under who reads it", async () => {
  const { homes, instance, lists } = await city(), load = new Homes(instance), rows = instance.rows.bind(instance);
  const tables = async () => (await homes.query("SELECT table_name FROM duckdb_tables() WHERE database_name = 'merged' AND starts_with(table_name, 'homes_') ORDER BY table_name")).length;
  await lists("z:1", 1000);
  expect((await load.search(RENT, {}, 10)).total_matches).toBe(1);
  // one search is held up in the middle of reading its merge, while three more landings each have it made again
  let go!: () => void, reading!: () => void;
  const held = new Promise<void>((resolve) => { go = resolve; }), began = new Promise<void>((resolve) => { reading = resolve; });
  const stop = vi.spyOn(instance, "rows").mockImplementationOnce(rows).mockImplementation((async (path: string, body: unknown) => { if (path === "/homes/rank" && JSON.stringify(body).includes('"what":"street"')) { reading(); await held; } return rows(path, body); }) as typeof instance.rows);
  const slow = load.search(RENT, { other_wishes: ["quiet"], must_have: { max_price_usd: 5000, street: "Elm St" } }, 10);
  await began;
  for (let i = 2; i < 5; i++) { await lists(`z:${i}`, 1000 + i); expect((await load.search(RENT, {}, 10)).total_matches).toBe(i); }
  await expect.poll(tables).toBe(2); // the newest, and the one still being read
  go();
  await slow;
  await expect.poll(tables).toBe(1);
  stop.mockRestore();
});

test("a merge that is replaced while homes are looked for in another is left alone", async () => {
  const { homes, instance, lists } = await city(), load = new Homes(instance), rows = instance.rows.bind(instance), ZIP = { ...RENT, zip_code: "00001" } as const;
  await lists("z:1", 1000);
  await load.search(RENT, {}, 10); await load.search(ZIP, {}, 10);
  let go!: () => void, asking!: () => void, first = true;
  const held = new Promise<void>((resolve) => { go = resolve; }), began = new Promise<void>((resolve) => { asking = resolve; });
  const spy = vi.spyOn(instance, "rows").mockImplementation((async (path: string, body: unknown) => { if (path === "/homes/holding" && first) { first = false; asking(); await held; } return rows(path, body); }) as typeof instance.rows);
  const opened = load.byIds(["z:2"]); // in neither yet
  await began;
  await lists("z:2", 1002);
  await load.search(RENT, {}, 10);
  await expect.poll(async () => (await homes.query("SELECT table_name FROM duckdb_tables() WHERE table_name = 'homes_1'")).length).toBe(0);
  go();
  expect((await opened).map((h) => h.home_id)).toEqual(["z:2"]);
  spy.mockRestore();
});

test("pages read days ago do not count as read, and pages read further by another question are not offered again", async () => {
  for (const [ago, to, summary, next] of [["-3 DAYS", 30, "5 of its 30 pages were read", 2], ["1 DAY", 13, "13 of its 30 pages were read", 3]] as const) {
    const { homes, lists, end, running } = await city();
    await lists("z:1", 1000); await many(homes);
    await readBefore(homes, to, ago);
    const last = await untilDone(homes, () => { for (const task of [...running.keys()]) end(task); });
    expect([last.next_round, last.coverage.summary]).toEqual([next, expect.stringContaining(summary)]);
  }
}, 60_000);

test("a site that has refused us has no more pages to offer", async () => {
  const { homes, lists, end, running } = await city();
  await lists("z:1", 1000); await many(homes);
  await readBefore(homes, 5, "1 DAY");
  await homes.query("UPDATE fetch_sources SET closed_until = now() + INTERVAL 1 DAY, closed_because = 'the site refused' WHERE source = 'rentable'");
  expect((await untilDone(homes, () => { for (const task of [...running.keys()]) end(task); })).next_round).toBeNull();
});

test("several who follow one question go one round deeper together, and are all told that home records are on their way", async () => {
  const { homes, lists, end, running } = await city();
  await lists("z:1", 1000);
  await readBefore(homes, 5, "1 DAY");
  const four = Array.from({ length: 4 }, () => homes.updates(RENT, {}, 10, 0, {}));
  await expect.poll(() => running.has(APARTMENTLIST)).toBe(true);
  end(APARTMENTLIST);
  await Promise.all(four);
  await expect.poll(() => running.size).toBe(8);
  expect(await homes.query("SELECT max(place) AS page FROM fetch_tasks WHERE source = 'rentable'")).toEqual([{ page: 13 }]);
  await many(homes); // now enough homes fit
  const { marker } = await homes.search(RENT, {}, 10), rest = Array.from({ length: 4 }, () => homes.updates(RENT, {}, 10, marker + 7, {}));
  for (const task of [...running.keys()]) end(task);
  for (const update of await Promise.all(rest)) expect(update).toMatchObject({ done: false, still_loading: ["home records"] });
}, 60_000);

test("newest first reads the home records of every ZIP code, as only they give a year", async () => {
  const { homes, lists, end, ran, running } = await city();
  await lists("z:1", 1000); await many(homes);
  await homes.query("INSERT INTO listings BY NAME SELECT * REPLACE ('z:far' AS home_id, '9 Far St' AS address, '00002' AS zip_code) FROM listings WHERE home_id = 'z:1'");
  await untilDone(homes, () => { for (const task of [...running.keys()]) end(task); }, { sort: "newest_built" });
  expect(ran.filter((task) => task.startsWith("zip|")).sort()).toEqual(["zip|00001", "zip|00002"]);
});

test("a better listing of a home on screen says which one it replaces", async () => {
  const { homes, lists, started, end } = await city();
  await lists("z:1", 1000);
  const first = await homes.search(RENT, {}, 10);
  await started(2);
  await homes.query("UPDATE listings SET address = '1 Same Street' WHERE home_id = 'z:1'");
  await lists("z:2", 900);
  await homes.query("UPDATE listings SET address = '1 Same St' WHERE home_id = 'z:2'");
  end(APARTMENTLIST);
  expect(await homes.updates(RENT, {}, 10, first.marker, { "z:1": "" })).toMatchObject({ order: ["z:2"], replaced: { "z:1": "z:2" } });
});

test("a list that is closed stops waiting", async () => {
  const { homes, lists, started } = await city();
  await lists("z:1", 1000);
  const { marker } = await homes.search(RENT, {}, 10);
  await started(2);
  const closing = new AbortController();
  const waiting = homes.updates(RENT, {}, 10, marker, {}, { signal: closing.signal });
  closing.abort(new Error("closed"));
  await expect(waiting).rejects.toThrow("closed");
});

// A reading as it stands in the tables once it has landed: what the site said, and what came of each page.
async function landed(db: Homes, source: string, filters: Record<string, unknown>, { reported, pages, read = reported ?? 0, failed = 0, kind = "sale" }: { reported: number | null; pages: number; read?: number; failed?: number; kind?: string }) {
  const name = reading(source, filters, kind);
  const [first] = await db.query("SELECT url FROM site_pages([{'city': 'Testville', 'state': 'TX', 'kind': ?::VARCHAR, 'page': 1, 'filters': ?::VARCHAR, 'source': ?::VARCHAR}])", [kind, JSON.stringify(filters), source]);
  const address = (n: string) => `CASE WHEN ${n} = 1 THEN '${first!.url}' ELSE concat('${first!.url}#', ${n}) END`;
  await db.query("INSERT INTO site_totals BY NAME SELECT ? AS reading, ? AS area, ? AS source, ? AS filters, ?::INTEGER AS reported, ?::INTEGER AS pages, now() AS read_at", [name, `testville|TX|${kind}`, source, name.split("|")[4]!, reported, pages]);
  await db.query(`INSERT INTO fetch_tasks BY NAME SELECT concat('page|', ${address("n")}) AS task, ? AS source, ? AS area, ? AS label, {'kind': '${kind}', 'leaves_out': NULL}::JSON AS detail, n AS place,
    CASE WHEN n > ${pages - failed} THEN 'failed' ELSE 'done' END AS state, now() AS asked_at, nextval('landings') AS landed, now() + INTERVAL 1 DAY AS due_again FROM range(1, ${pages} + 1) t(n)`, [source, name, source]);
  await db.query(`INSERT INTO listings BY NAME SELECT ${address(`1 + n % ${pages - failed}`)} AS page, concat('${source}:', n) AS home_id, '${source}' AS source, concat('https://${source}/', n) AS source_url, now() AS fetched_at,
    '${kind === "sale" ? "for_sale" : "for_rent"}' AS status, 'unit' AS listing_level, 'condo' AS property_type, concat(n, ' Test St') AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 100000 + n AS price_usd, 'list' AS price_kind, 1 + n % 5 AS bedrooms FROM range(${read}) t(n)`);
  await db.query("INSERT OR IGNORE INTO fetch_tasks BY NAME SELECT 'zip|00001' AS task, 'realestatedataset' AS source, 'home records' AS label, '{}' AS detail, 0 AS place, 'done' AS state, now() AS asked_at, now() + INTERVAL 1 DAY AS due_again");
}
const BUY = { city: "Testville", state: "TX", looking_to: "buy" } as const;

test("a site read whole for a broader question is asked nothing for a narrower one", async () => {
  const { homes, ran } = await city();
  for (const source of ["xome", "coldwellbanker"]) await landed(homes, source, {}, { reported: 60, pages: 2 });
  await landed(homes, "fsbo", {}, { reported: 5, pages: 1 });
  const found = await homes.search(BUY, { must_have: { min_bedrooms: 3, max_price_usd: 100020 } }, 10);
  expect(found.still_loading).toEqual([]);
  expect(found.homes.length).toBeGreaterThan(0);
  expect(found.coverage).toMatchObject({ partial: false, looks_wrong: [] });
  expect((await homes.search({ ...BUY, zip_code: "00001" }, {}, 10)).still_loading).toEqual([]);
  expect(ran).toEqual([]);
});

test("a broader reading that is not whole, or is of something narrower, does not stand in", async () => {
  const { homes, started, ran } = await city();
  await landed(homes, "xome", {}, { reported: 90, pages: 2, failed: 1 }); // a page is missing
  await landed(homes, "coldwellbanker", { max_price: 50000 }, { reported: 30, pages: 1 }); // cheaper homes only
  await landed(homes, "fsbo", {}, { reported: 5, pages: 1 });
  await homes.search(BUY, { must_have: { max_price_usd: 100020 }, nice_to_have: { min_bedrooms: 4 } }, 10);
  await started(2);
  expect(ran.sort()).toEqual([
    "page|https://www.coldwellbanker.com/city/tx/testville?propertyType=SFR,MFR,MFD,TOWNHOUSE,CONDO,COOP,FARM&status=ACTIVE,COMING_SOON&maxPrice=100020",
    "page|https://www.xome.com/realestate/tx/testville?homes,multifamily&status=for-sale&price_max=100020"]); // and what is only nice to have is not asked of a site
});

test("a site with no page for a town has none there; a page with neither a count nor a home is not read in full", async () => {
  const { homes } = await city();
  await landed(homes, "xome", {}, { reported: 0, pages: 1 }); // what a 404 records
  await landed(homes, "fsbo", {}, { reported: null, pages: 1 }); // the page came, and nothing on it could be read
  const sites = Object.fromEntries((await homes.query<{ source: string; complete: boolean; why_not: string | null }>("FROM site_coverage((SELECT list(reading) FROM site_totals))")).map((s) => [s.source, [s.complete, s.why_not]]));
  expect(sites).toEqual({ xome: [true, null], fsbo: [false, "its page gave neither a count nor a home: it has none here, or its page has changed"] });
});

test("the answer says how much of what each site has was read, and why not all", async () => {
  const { homes } = await city();
  await landed(homes, "xome", {}, { reported: 2300, pages: 48, read: 400, failed: 8 });
  await homes.query("DELETE FROM fetch_tasks WHERE state = 'failed'"); // never asked for: over the ceiling
  await landed(homes, "coldwellbanker", {}, { reported: 90, pages: 3, failed: 1, read: 60 });
  await landed(homes, "fsbo", {}, { reported: 5, pages: 1 });
  const { coverage } = await homes.search(BUY, {}, 10);
  expect(coverage.sites).toEqual([
    { name: "coldwellbanker", kind: "sale", reported: 90, read: 60, complete: false, why_not: "1 of its pages could not be read", leaves_out: null },
    { name: "fsbo", kind: "sale", reported: 5, read: 5, complete: true, why_not: null, leaves_out: null },
    { name: "xome", kind: "sale", reported: 2300, read: 400, complete: false, why_not: "we stop at 40 pages of one list", leaves_out: null }]);
  expect(coverage).toMatchObject({ partial: true, looks_wrong: [] });
  expect(coverage.summary).toContain("xome says 2,300 homes for sale match and 400 were read (we stop at 40 pages of one list)");
});

test("numbers that cannot be right are called out", async () => {
  const { homes } = await city();
  await homes.query("CREATE OR REPLACE VIEW static_zips AS SELECT '00001' AS zip_code, 'TX' AS state, 'Testville' AS post_city, 'Testville' AS place, 'Test' AS county, 1.0 AS land_sq_miles, 30.0 AS latitude, -97.0 AS longitude, {'total': 90000} AS homes, {'rent': NULL::DOUBLE, 'home_value': NULL::DOUBLE} AS living");
  await landed(homes, "xome", {}, { reported: 60, pages: 2, read: 3 }); // every page read, and nearly nothing on them
  const { coverage } = await homes.search(BUY, {}, 10);
  expect(coverage.partial).toBe(true);
  expect(coverage.looks_wrong).toEqual([]); // other sites are still loading: too early to judge
  const { judge } = await import("../src/homes.js");
  const site = { name: "Xome", kind: "sale" as const, reported: 60, read: 3, complete: false, why_not: "every page was read, but some of what it lists came twice or is not a home", leaves_out: null, whole_city: true };
  const wrong = (s: object, records: { expected: number; read: number; complete: boolean } | null, done = true) => judge([{ ...site, ...s }], records, 90000, "Testville", done).looks_wrong;
  expect(wrong({}, null)).toEqual(["Xome says 60 homes and every page was read, but only 3 were on them", "only 3 listings were found in Testville, which has about 90,000 homes"]);
  expect(wrong({ read: 58 }, { expected: 90000, read: 1200, complete: true })).toEqual(["only 1,200 home records were found for about 90,000 homes"]);
  expect(wrong({ read: 58 }, { expected: 90000, read: 80000, complete: true })).toEqual([]);
  expect(wrong({ reported: 3, whole_city: false }, null)).toEqual([]); // a narrow question may well have few
  expect(wrong({}, null, false)).toEqual([]);
});

test("asked what is near, a search waits for a home it can place", async () => {
  const { homes, started, end, running } = await city();
  await homes.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'z:0' AS home_id, 'rentable' AS source, 'https://z0' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '1 Lost Ln' AS address, 'Testville' AS city, 'TX' AS state`);
  const near = { nearby: [{ kind: "school" as const, max_miles: 1 }] };
  expect((await homes.search(RENT, {}, 10)).homes).toHaveLength(1); // nothing to place it for
  let answered = false;
  const answer = homes.search(RENT, near, 10).then((r) => { answered = true; return r; });
  await started(2);
  await running.get(RENTABLE)!.ask([{ task: "locate|1", source: "census", area: reading("rentable"), label: "where some of the homes are", detail: {}, place: 1 }]);
  await started(3);
  end(RENTABLE); end(APARTMENTLIST);
  await expect.poll(async () => (await homes.query("SELECT state FROM fetch_tasks WHERE task = ?", [RENTABLE]))[0]!.state).toBe("done");
  expect(answered).toBe(false);
  end("locate|1");
  expect((await answer).homes[0]).toMatchObject({ home_id: "z:0", criteria: [{ result: "not_known" }] }); // nobody could place it, and that was the last hope
});

// Review of 2026-12-22, item 19: a first answer went out with every requirement "not known" while the records that know were loading.
test("asked for what only home records know, a search waits for them and not for the rest", async () => {
  const { homes, lists, started, end, running } = await city();
  await lists("z:1", 1000);
  let answered = false;
  const answer = homes.search(RENT, { must_have: { min_year_built: 1990 } }, 10).then((r) => { answered = true; return r; });
  await started(3); // both sites, and the records of the ZIP code the listing is in
  end(APARTMENTLIST); end(RENTABLE);
  await expect.poll(async () => (await homes.query("SELECT state FROM fetch_tasks WHERE task = ?", [RENTABLE]))[0]!.state).toBe("done");
  expect(answered).toBe(false); // every site has answered, and the only home says nothing of its year: the records will
  expect([...running.keys()]).toEqual(["zip|00001"]);
  end("zip|00001");
  expect((await answer).homes[0]).toMatchObject({ home_id: "z:1", criteria: [{ result: "not_known" }] }); // the records had nothing on it either, and nothing more is coming
});

test("ZIP codes chosen from the map are fetched by themselves, each page once, and nothing of the rest of the city", async () => {
  const { homes, lists, started, ran, end, running } = await city();
  const answer = homes.search({ state: "TX", city: "Testville", zip_codes: ["00001", "00002"], looking_to: "rent" }, {}, 10);
  await started(3);
  // Rentable has a page for each ZIP code; Apartment List has only the city's, asked for once though two ZIP codes need it.
  expect(ran.sort()).toEqual([APARTMENTLIST, `${RENTABLE}/zip-codes/00001`, `${RENTABLE}/zip-codes/00002`]);
  await lists("z:1", 1000);
  for (const task of [...running.keys()]) end(task);
  expect((await answer).homes.map((h) => h.home_id)).toEqual(["z:1"]);
});

test("the ZIP codes homes are listed in are those of the listings themselves, wherever each was learned from", async () => {
  const db = new Homes(await database());
  await db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, id AS home_id, 'rentable' AS source, 'https://' || id AS source_url, now() - age * INTERVAL 1 DAY AS fetched_at, status,
    'unit' AS listing_level, address, city, 'TX' AS state, zip_code FROM (VALUES ('own', '1 Oak St', 'Austin', '78701', 'for_rent', 0), ('page', '2 Oak St', 'Austin', NULL, 'for_rent', 0),
    ('census', '3 Oak St', 'Austin', NULL, 'for_rent', 0), ('nowhere', '4 Oak St', 'Austin', NULL, 'for_rent', 0), ('sale', '5 Oak St', 'Austin', '78705', 'for_sale', 0),
    ('old', '6 Oak St', 'Austin', '78706', 'for_rent', 3), ('else', '7 Oak St', 'Dallas', '75201', 'for_rent', 0), ('next', '8 Oak St', 'Westlake', '78701', 'for_rent', 0)) t(id, address, city, zip_code, status, age)`);
  await db.query("INSERT INTO details (source_url, source, read_at, zip_code) VALUES ('https://page', 'rentable', now(), '78702')");
  await db.query("INSERT INTO geocodes (asked, latitude, longitude, zip_code, looked_up_at) SELECT geocode_key('3 Oak St', 'Austin', 'TX', NULL), 30, -97, '78703', now()");
  for (const [areas, expected] of [["[area('Austin', 'TX', NULL)]", ["78701", "78702", "78703", null]], ["[area('Austin', 'TX', '78703'), area('Dallas', 'TX', '75201')]", ["75201", "78703"]]] as const) {
    expect((await db.query(`SELECT zip_code FROM zips_listed(${areas}, 'for_rent') ORDER BY zip_code`)).map((z) => z.zip_code)).toEqual(expected);
    expect((await db.query(`SELECT DISTINCT zip_code FROM listings_among(${areas}) WHERE status = 'for_rent' ORDER BY zip_code`)).map((z) => z.zip_code)).toEqual(expected);
  }
});

test("a big city's home records place its addresses at once, and one that could be in two ZIP codes is not guessed", async () => {
  const instance = await database();
  // 200,000 records and 1,300 addresses: pairing each with each took two minutes and filled the disk.
  await instance.query(`INSERT INTO records (record_id, street, city, state, zip_code, latitude, longitude, address_key, city_key)
    SELECT i::VARCHAR, i || ' Oak St', 'Austin', 'TX', (78700 + i % 50)::VARCHAR, 30, -97, concat(street_key(i || ' Oak St'), '|', 78700 + i % 50), city_key('Austin') FROM range(200000) t(i)
    UNION ALL SELECT 'twice', '1 Oak St', 'Austin', 'TX', '78749', 30, -97, concat(street_key('1 Oak St'), '|78749'), city_key('Austin')`);
  // each record lies in its ZIP code, where the map knows it: a point far from there places nothing
  await instance.query("UPDATE records SET latitude = z.latitude, longitude = z.longitude FROM static_zips z WHERE z.zip_code = records.zip_code");
  await instance.query(`INSERT INTO listings (page, home_id, source, source_url, fetched_at, address, city, state, zip_code)
    SELECT 'p', i::VARCHAR, 's', 'u', now(), i || ' Oak Street', 'Austin', 'TX', CASE WHEN i % 2 = 0 THEN (78700 + i % 50)::VARCHAR END FROM range(1300) t(i)`);
  const placed = await instance.query<{ asked: string; zip_code: string }>("SELECT asked, zip_code FROM placed_by_records");
  expect(placed).toHaveLength(1299);
  expect(placed).toContainEqual({ asked: "2 oak street|austin|tx|78702", zip_code: "78702" });
  expect(placed).toContainEqual({ asked: "3 oak street|austin|tx", zip_code: "78703" });
  expect(placed.filter((p) => p.asked.startsWith("1 oak"))).toEqual([]);
});

test("first searches that come together all answer, also when each has its own Homes on one database", async () => {
  const instance = await database(), areas = ["Testville", "Othertown", "Thirdton"];
  const answers = await Promise.all([1, 2].flatMap(() => { const homes = new Homes(instance); return areas.map((city) => homes.search({ city, state: "TX", looking_to: "rent" }, {}, 10)); }));
  expect(answers.map((a) => a.total_matches)).toEqual([0, 0, 0, 0, 0, 0]);
});

// ---- The third audit (docs/reviews/2026-12-22-third.md) ----

test("addresses the Census Bureau does not answer for are not asked again by the next task in line, only once some time has passed", async () => {
  const instance = await database(), db = new Homes(instance), rows = instance.rows.bind(instance), work = fetchWith(instance);
  let answers = false;
  const asked = vi.spyOn(instance, "rows").mockImplementation(async (path: string, body?: unknown) => {
    if (path !== "/fetch/locate") return rows(path, body);
    if (!answers) {
      writeFileSync(join(instance.root, "data/addresses/1.csv.answer"), "half an ans");
      throw new Error("IO Error: curl gave up");
    }
    return db.query("INSERT INTO geocodes SELECT asked, 30.0, -97.0, '00001', now(), 'census' FROM geocodes WHERE looked_up_at IS NULL");
  });
  const requests = () => asked.mock.calls.filter(([path]) => path === "/fetch/locate").length;
  const next = (n: number) => work({ task: `locate|${n}`, source: "census", area: "r", detail: {} }, async () => {});
  await db.query("INSERT INTO listings BY NAME SELECT 'p' AS page, 'rentable:1' AS home_id, 'rentable' AS source, 'https://1' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '1 Lost Ln' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code");
  await expect(next(1)).rejects.toThrow("curl gave up");
  // whatever became of the request, its files go
  for (const file of ["1.csv", "1.csv.answer"]) expect(existsSync(join(instance.root, "data/addresses", file))).toBe(false);
  await next(2);
  await next(3);
  expect(requests()).toBe(1);
  await db.query("UPDATE geocodes SET looked_up_at = now() - INTERVAL 11 MINUTES");
  answers = true;
  await next(4);
  expect(requests()).toBe(2);
  expect(await db.query("SELECT latitude FROM listings_among([area('Testville', 'TX', NULL)])")).toEqual([{ latitude: 30 }]);
  expect(await db.query("SELECT placed_by FROM geocodes")).toEqual([{ placed_by: "census" }]);
}, 30_000);

test("lookups still in line end together once no address is left, and wait their turn while one is", async () => {
  const instance = await database(), db = new Homes(instance), fetches = standIn(), runner = taskRunner(instance, fetches.work);
  const locate = (n: number): Task => ({ task: `locate|${n}`, source: "census", area: "r", label: "where some of the homes are", detail: {}, place: 1 });
  const lost = "INSERT INTO listings BY NAME SELECT 'p' AS page, 'rentable:1' AS home_id, 'rentable' AS source, 'https://1' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level, '1 Lost Ln' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code";
  await db.query("UPDATE fetch_sources SET at_once = 1 WHERE source = 'census'");
  await db.query(lost);
  await runner.ask([1, 2, 3, 4, 5].map(locate));
  await fetches.started(1);
  fetches.end("locate|1");
  await fetches.started(2); // the address is still to be looked up, so the next one runs
  await db.query("INSERT INTO geocodes SELECT asked, 30, -97, '00001', now(), 'census' FROM lost_addresses");
  const last = runner.next((task) => task.task === "locate|5");
  fetches.end("locate|2");
  await last.heard;
  expect(fetches.ran).toEqual(["locate|1", "locate|2"]);
  expect(Object.values(await states(instance))).toEqual(["done", "done", "done", "done", "done"]);
}, 30_000);

test("a landing that brought nothing to a list does not have it worked out again; one that did does", async () => {
  const { homes, instance, lists } = await city(), asked = vi.spyOn(instance, "rows");
  const ranked = () => asked.mock.calls.filter(([path]) => path === "/homes/rank").length;
  await lists("1", 1000);
  const first = await homes.search(RENT, {}, 10);
  expect(await homes.search(RENT, {}, 10)).toMatchObject({ homes: first.homes, total_matches: 1 });
  expect(ranked()).toBe(1);
  await lists("2", 900);
  expect((await homes.search(RENT, {}, 10)).total_matches).toBe(2);
  expect(ranked()).toBe(2);
}, 30_000);

test("a reading of a whole city stands in for one ZIP code only when its homes say their ZIP codes", async () => {
  const { homes } = await city();
  await landed(homes, "rentable", {}, { reported: 5, pages: 1, kind: "rent" });
  const covered = async () => (await homes.query("SELECT covered_by FROM first_pages([{'city': 'Testville', 'state': 'TX', 'kind': 'rent', 'page': 1, 'filters': '{\"zip_code\": \"00001\"}', 'source': NULL}]) WHERE source = 'rentable'"))[0]!.covered_by;
  expect(await covered()).toBe(reading("rentable"));
  await homes.query("UPDATE listings SET zip_code = NULL WHERE source = 'rentable'"); // as the site's cards really are
  expect(await covered()).toBeNull(); // so its page for the ZIP code is asked for
});

test("a city read whole stands in for its own narrower question, never for another city asked about in the same breath", async () => {
  const { homes } = await city();
  await landed(homes, "rentable", {}, { reported: 5, pages: 1, kind: "rent" });
  const ask = (named: string) => `{'city': '${named}', 'state': 'TX', 'kind': 'rent', 'page': 1, 'filters': '{"min_bedrooms": 4}', 'source': NULL}`;
  expect(await homes.query(`SELECT n, covered_by FROM first_pages([${ask("Testville")}, ${ask("Otherville")}]) WHERE source = 'rentable'`))
    .toEqual([{ n: 1, covered_by: reading("rentable") }, { n: 2, covered_by: null }]);
});

test("Rentable's homes keep their city however it was typed", async () => {
  const { homes } = await city(), folder = mkdtempSync(join(tmpdir(), "cards-"));
  const read = async (asked: string, state: string, on_card: string) => {
    const file = join(folder, `${asked.replaceAll(" ", "")}.parquet`);
    const body = `<div>1 - 1 of 1 Results</div><div id="serp-item-property-id-7"><div class="property-name "> <a href="/x/one">One</a></div><div class="property-address">12 Main St ${on_card}, ${state}</div><div class="rent-range-item"> $950 </div></div>`;
    await homes.query(`COPY (SELECT 'https://www.rentable.co/x' AS url, ?::VARCHAR AS city, ?::VARCHAR AS state, 200 AS status, now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [asked, state, body]);
    return (await homes.query(`SELECT address, city FROM rentable_homes('${file}')`))[0];
  };
  expect(await read("New York City", "NY", "New York")).toEqual({ address: "12 Main St", city: "New York City" });
  expect(await read("Winston Salem", "NC", "Winston-Salem")).toEqual({ address: "12 Main St", city: "Winston Salem" });
  expect(await read("Austin", "TX", "Austin")).toEqual({ address: "12 Main St", city: "Austin" });
});

test("a page for a ZIP code that does not name its city is one reading, whichever city the person put beside it", async () => {
  const { homes } = await city();
  const readings = async (named: string) => Object.fromEntries((await homes.query("SELECT source, url, reading FROM site_pages([{'city': ?::VARCHAR, 'state': 'TX', 'kind': 'sale', 'page': 1, 'filters': '{\"zip_code\": \"78746\"}', 'source': NULL}])", [named])).map((p) => [p.source, [p.url, p.reading]]));
  const austin = await readings("Austin"), hills = await readings("West Lake Hills");
  for (const source of Object.keys(austin)) expect(austin[source]![0] === hills[source]![0], source).toBe(austin[source]![1] === hills[source]![1]); // the same address, the same reading; another address, another
  expect(austin.coldwellbanker).toEqual(hills.coldwellbanker);
});

test("a task whose ending cannot be written is put down as failed, and nobody waits for it for good", async () => {
  const instance = await database(), { work, started, end } = standIn(), runner = taskRunner(instance, work);
  await runner.ask([page("page|a")]);
  await started(1);
  await instance.query("DROP SEQUENCE landings"); // what the ending is counted with
  const landing = runner.next((t) => t.task === "page|a").heard;
  end("page|a");
  await landing;
  expect(await new Homes(instance).query("SELECT state, error LIKE 'its ending could not be written%' AS said, due_again <= now() AS again FROM fetch_tasks")).toEqual([{ state: "failed", said: true, again: true }]);
});

// The second trial of the sitemap extension, 2026-12-22: 744 of Rentable's ZIP code pages and 2,694 of Xome's are under another town
// than the post office's, and the page under ours answers 404 or has no homes.
test("a ZIP code is asked for under the town the site files it under", async () => {
  const db = new Homes(await database());
  const asked = async (source: string, city: string, state: string, zip_code: string, kind: string) =>
    (await db.query<{ url: string }>("SELECT url FROM site_pages([{'city': ?::VARCHAR, 'state': ?::VARCHAR, 'kind': ?::VARCHAR, 'page': 1, 'filters': ?::VARCHAR, 'source': ?::VARCHAR}])", [city, state, kind, JSON.stringify({ zip_code }), source]))[0]!.url.split("?")[0];
  expect(await asked("rentable", "Bethel Park", "PA", "15228", "rent")).toBe("https://www.rentable.co/bethel-park-pa/zip-codes/15228"); // until its sitemap has been read
  await db.query(`INSERT INTO site_towns (source, zip_code, state, town) VALUES ('rentable', '15228', 'pa', 'pittsburgh'), ('rentable', '07102', 'on', 'windsor'),
    ('xome', '30725', 'ga', 'flintstone'), ('xome', '02119', 'ma', 'boston'), ('xome', '02119', 'ma', 'roxbury'), ('xome', '83814', 'id', 'coeur-d''alene')`);
  expect(await asked("rentable", "Bethel Park", "PA", "15228", "rent")).toBe("https://www.rentable.co/pittsburgh-pa/zip-codes/15228");
  expect(await asked("xome", "Chattanooga Valley", "GA", "30725", "sale")).toBe("https://www.xome.com/realestate/ga/flintstone/30725");
  expect(await asked("xome", "Roxbury", "MA", "02119", "sale")).toBe("https://www.xome.com/realestate/ma/roxbury/02119"); // of two towns, ours when the site has it
  expect(await asked("xome", "Coeur d'Alene", "ID", "83814", "sale")).toBe("https://www.xome.com/realestate/id/coeur-d'alene/83814"); // as the site writes it
  expect(await asked("rentable", "Newark", "NJ", "07102", "rent")).toBe("https://www.rentable.co/newark-nj/zip-codes/07102"); // filed under Windsor, Ontario: the site's slip
  expect(await asked("rentable", "Austin", "TX", "78704", "rent")).toBe("https://www.rentable.co/austin-tx/zip-codes/78704"); // a ZIP code the site lists nowhere is still asked for
  // one page whichever city the person put beside the ZIP code
  expect(await asked("rentable", "Mount Lebanon", "PA", "15228", "rent")).toBe("https://www.rentable.co/pittsburgh-pa/zip-codes/15228");
});

test("a site's sitemap is read file by file, and says which town each ZIP code is under", async ({ skip }) => {
  if (!webbed) skip("a sitemap is read with the webbed extension, which cannot be downloaded here");
  const instance = await database(), db = new Homes(instance), root = fileURLToPath(new URL("../..", import.meta.url));
  const index = "https://www.xome.com/sitemap/seo.xml", homes = "https://www.xome.com/sitemap/seo/sitemap-seo-HomesForSale0.xml.gz";
  const saved = (url: string) => `${root}data/sitemaps/xome/${createHash("md5").update(url).digest("hex")}${url.endsWith(".gz") ? ".xml.gz" : ".xml"}`;
  mkdirSync(`${root}data/sitemaps/xome`, { recursive: true });
  const about = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
  writeFileSync(saved(index), `<?xml version="1.0" encoding="UTF-8"?><sitemapindex ${about}><sitemap><loc>${homes}</loc></sitemap><sitemap><loc>https://www.xome.com/sitemap/seo/sitemap-seo-LandLotsForSale0.xml.gz</loc></sitemap></sitemapindex>`);
  writeFileSync(saved(homes), gzipSync(`<?xml version="1.0" encoding="UTF-8"?><urlset ${about}><url><loc>https://www.xome.com/realestate/ga/flintstone/30725?homes</loc><lastmod>2026-12-22T22:17:16+00:00</lastmod></url>
    <url><loc>https://www.xome.com/realestate/ga/atlanta?homes</loc></url><url><loc>https://www.xome.com/realestate/nh//03873?homes</loc></url></urlset>`));
  try {
    await db.query("INSERT INTO made_up_pages VALUES (?, 200, '{}', ''), (?, 200, '{}', '')", [index, homes]);
    const work = fetchWith(instance), led: Task[] = [];
    await work({ task: `sitemap|${index}`, source: "xome", area: null, detail: { url: index, is_index: true } }, async (tasks) => { led.push(...tasks); });
    expect(led.map((t) => [t.task, t.source])).toEqual([[`sitemap|${homes}`, "xome"]]); // the files of homes, not of land
    await work(led[0]!, async () => undefined);
    expect(await db.query("SELECT zip_code, state, town FROM site_towns")).toEqual([{ zip_code: "30725", state: "ga", town: "flintstone" }]);
    await work(led[0]!, async () => undefined); // read again the next day: in place of what it said before
    expect(await db.query("SELECT count(*)::INTEGER AS n FROM site_towns")).toEqual([{ n: 1 }]);
    // a site that says no to its sitemap has refused, as with any page
    await db.query("UPDATE made_up_pages SET status = 403 WHERE url = ?", [homes]);
    await expect(work(led[0]!, async () => undefined)).rejects.toBeInstanceOf(Refused);
  } finally { rmSync(saved(index), { force: true }); rmSync(saved(homes), { force: true }); }
});

// Review of 2026-12-22, item 13: a rental from Rentable had no bathrooms, size or place on the map, because its list has none.
// A building's own page as the site writes it (six real ones were read on 2026-12-23), cut down to what is read from it.
const plan = (n: number, title: string, rent: string, size: string, available: number) => `<section id="floorPlansAccordionSection${n}" class="floor-plan-group-item${available ? "" : " inactive"}">
  <div class="floor-plan-info-row floor-plan-title"> ${title} </div> <div class="floor-plan-info-row"> ${rent} </div> <div class="floor-plan-info-row floor-plan-info-small-text no-margin "> <span class="red-text"> ${size}
  </span> <span>${available} Available </span></div></section>`;
const ownPage = (street: string) => `<html><script type="application/ld+json">{ "@type": "ItemPage", "mainEntity": [ { "@type": "ApartmentComplex", "name": "One", "description": "Call 512-555-0100
 today", "address": { "@type": "PostalAddress", "streetAddress": "${street}", "addressLocality": "Testville", "addressRegion": "TX", "postalCode": "00001" }, "geo": { "@type": "GeoCoordinates", "latitude": "30.281479", "longitude": "-97.7579998" } } ] }</script>
  ${plan(0, "Studio • 1 Bath", "$700", "400 ft<sup>2</sup>", 2)}${plan(1, "1 Bed • 1 Bath", "$1,000 - $1,100", "600 ft<sup>2</sup>", 1)}${plan(2, "2 Beds • 2 Baths", "$1,500", "900 - 950 ft<sup>2</sup>", 1)}
  ${plan(3, "2 Beds • 1 Bath", "$1,300", "1 ft<sup>2</sup>", 0)}
  <script type="application/ld+json">{ "@type": "ImageGallery", "image": [ { "embedURL": "https://images.rentable.co/1/a.jpg" }, { "embedURL": "https://images.rentable.co/1/b.jpg" } ] }</script>
  <a class="property-tile-large-contents"><img src="https://images.rentable.co/9/neighbour.jpg"></a><div class="amenity-row"> Our office is open nine to five </div><div class="amenity-section"><div class="amenity-title">Pets</div><div class="flex-1 full-width-mobile amenity-row"> Dogs Ok </div><div class="amenity-row"> Other: ask for Pat </div></div>
  <div class="amenity-row"><span class="">Year Built:</span> 1970</div> <div class="amenity-row"><span class="">Total Unit Count:</span> 24</div></html>`;
const ONE = "https://www.rentable.co/testville-tx/one";
// A building as its card on the list gives it: one to two bedrooms from $1,000, and nothing else.
const card = (db: Homes, url = ONE, id = "rentable:7") => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'rentable' AS source, '${url}' AS source_url, now() AS fetched_at, 'for_rent' AS status,
  'building' AS listing_level, 'One' AS building_name, 'Testville' AS city, 'TX' AS state, 1 AS bedrooms, 2::DOUBLE AS bedrooms_max, 1000 AS price_usd, 1500 AS price_max_usd, 'rent_monthly' AS price_kind`);

test("a building's own page gives each floor plan, where it is and when it was built, and no way to reach anyone", async () => {
  const db = new Homes(await database()), file = join(mkdtempSync(join(tmpdir(), "own-")), "one.parquet");
  await db.query(`COPY (SELECT now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [ownPage("1515 Palma Plz")]);
  const [read] = await db.query(`SELECT * EXCLUDE (facts, read_at), facts::JSON::VARCHAR AS facts FROM page_details('rentable', '${file}')`);
  expect(read).toMatchObject({ source: "rentable", address: "1515 Palma Plz", zip_code: "00001", latitude: 30.281479, longitude: -97.7579998, year_built: 1970 });
  expect(read!.plans).toEqual([
    { bedrooms: 0, bathrooms: 1, sqft: 400, sqft_max: 400, rent_usd: 700, rent_max_usd: 700, available: 2 }, { bedrooms: 1, bathrooms: 1, sqft: 600, sqft_max: 600, rent_usd: 1000, rent_max_usd: 1100, available: 1 },
    { bedrooms: 2, bathrooms: 2, sqft: 900, sqft_max: 950, rent_usd: 1500, rent_max_usd: 1500, available: 1 }, { bedrooms: 2, bathrooms: 1, sqft: null, sqft_max: null, rent_usd: 1300, rent_max_usd: 1300, available: 0 }]);
  expect(read!.facts).not.toMatch(/555|Pat/);
  expect(JSON.parse(read!.facts as string).photos).toEqual(["https://images.rentable.co/1/a.jpg", "https://images.rentable.co/1/b.jpg"]); // its own gallery, not a neighbour's // the description's phone number is never in what is kept, nor a line of free text
  if (webbed) expect(read!.features).toEqual(["Dogs Ok"]);
  // a street the site writes with the neighborhood first is not one to file a home under
  await db.query(`COPY (SELECT now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [ownPage("Mount Lebanon 790 Shady Dr E")]);
  expect(await db.query(`SELECT address, zip_code FROM page_details('rentable', '${file}')`)).toEqual([{ address: null, zip_code: "00001" }]);
  // a single house is a Residence there, and has its place too
  await db.query(`COPY (SELECT now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [ownPage("12 Bower Hill Rd").replace("ApartmentComplex", "Residence")]);
  expect(await db.query(`SELECT address, latitude FROM page_details('rentable', '${file}')`)).toEqual([{ address: "12 Bower Hill Rd", latitude: 30.281479 }]);
  // only a building's own page is asked for, never a card's place on a list
  expect(await db.query("SELECT has_detail_page('rentable', ?) AS own, has_detail_page('rentable', 'https://www.rentable.co/testville-tx#serp-item-property-id-7') AS card, has_detail_page('xome', ?) AS other", [ONE, ONE]))
    .toEqual([{ own: true, card: false, other: false }]);
});

test("the homes a search shows have their own pages read: a rental then has bathrooms, a size and a place, and one that needs them waits for it", async () => {
  const instance = await database(), db = new Homes(instance), read: string[] = [];
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  // the sites' lists land nothing here: only the pages of single buildings are really read
  const runner = taskRunner(instance, async (task, ask) => { if (task.task.startsWith("detail|")) { read.push(task.task); await fetchWith(instance)(task, ask); } });
  const homes = new Homes(instance, runner);
  await card(db);
  await card(db, "https://www.rentable.co/testville-tx#serp-item-property-id-8", "rentable:8"); // a card with no page of its own
  await db.query("INSERT INTO made_up_pages VALUES (?, 200, '{}', ?)", [ONE, ownPage("1515 Palma Plz")]);
  // nothing asked that the page would tell: the answer does not wait for it, and says it is being read
  const first = await homes.search(RENT, {}, 10);
  expect(first.homes.find((h) => h.home_id === "rentable:7")).toMatchObject({ bathrooms: null, sqft: null, latitude: null });
  await expect.poll(async () => { await homes.search(RENT, {}, 10); return (await db.query("SELECT count(*)::INTEGER AS n FROM details"))[0]!.n; }).toBe(1); // asked for once the lists are in
  expect(read).toEqual([`detail|${ONE}`]);
  // its one and two bedroom plans with a home free: one or two bathrooms, 600 to 950 sq ft; the studio and the plan with none free do not count
  const [seven] = await homes.byIds(["rentable:7"]);
  expect(seven).toMatchObject({ bathrooms: 1, bathrooms_max: 2, sqft: 600, sqft_max: 950, latitude: 30.281479, longitude: -97.7579998, zip_code: "00001", address: "1515 Palma Plz", year_built: 1970, price_usd: 1000 });
  // a page with neither a place nor a floor plan was not read, and is put down as failed, not as an empty success
  await db.query("INSERT INTO made_up_pages VALUES ('https://www.rentable.co/testville-tx/two', 200, '{}', '<html>new markup</html>')");
  await expect(fetchWith(instance)({ task: "detail|two", source: "rentable", area: null, detail: { url: "https://www.rentable.co/testville-tx/two" } }, async () => undefined)).rejects.toThrow("neither a floor plan nor a place");
  // read once: the same homes shown again ask for nothing
  await homes.search(RENT, {}, 10);
  expect(read).toHaveLength(1);
});

test("a home that joins the list has its own page read once the sites' lists are in, and only if it is one of the best", async () => {
  const { homes, instance, started, ran, end } = await city(), db = new Homes(instance), at = (name: string) => `https://www.rentable.co/testville-tx/${name}`;
  const lands = async (name: string, rent: number) => { await card(db, at(name), name); await db.query("UPDATE listings SET price_usd = ?, price_max_usd = ? WHERE home_id = ?", [rent, rent, name]); };
  const pages = () => ran.filter((task) => task.startsWith("detail|")).map((task) => task.split("/").at(-1));
  await lands("first", 1200);
  const answer = await homes.search(RENT, { sort: "lowest_price" }, 1);
  await started(2);
  for (const [name, rent] of [["best", 1000], ["other", 1100]] as const) await lands(name, rent);
  end(APARTMENTLIST);
  const update = await homes.updates(RENT, { sort: "lowest_price" }, 1, answer.marker, { first: "", other: "" });
  expect(update.order).toEqual(["best", "other", "first"]);
  expect(pages()).toEqual([]); // Rentable's list is still landing
  end(RENTABLE);
  const settled = await homes.updates(RENT, { sort: "lowest_price" }, 1, update.marker, { first: "", other: "", best: "" });
  expect(settled).toMatchObject({ done: false, still_loading: expect.arrayContaining(["the shown homes' own pages"]) });
  await started(3);
  expect(pages()).toEqual(["best"]);
});

test("a search that requires bathrooms waits for the shown homes' own pages, and not when their site is closed to us", async () => {
  const instance = await database(), db = new Homes(instance);
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  const fetches = standIn(), homes = new Homes(instance, taskRunner(instance, (task, ask) => (task.task.startsWith("detail|") ? fetches.work(task, ask) : Promise.resolve())));
  await card(db);
  await db.query("INSERT INTO made_up_pages VALUES (?, 200, '{}', ?)", [ONE, ownPage("1515 Palma Plz")]);
  let answered = false;
  const answer = homes.search(RENT, { must_have: { min_bathrooms: 2 } }, 10).then((r) => { answered = true; return r; });
  await fetches.started(1);
  await new Promise((r) => setTimeout(r, 300));
  expect(answered).toBe(false); // the lists have landed and say nothing of bathrooms: the page will
  await db.query("INSERT INTO details BY NAME SELECT ? AS source_url, 'rentable' AS source, now() AS read_at, [{'bedrooms': 2, 'bathrooms': 2, 'sqft': 900, 'sqft_max': 900, 'rent_usd': 1500, 'rent_max_usd': 1500, 'available': 1}] AS plans", [ONE]);
  fetches.end(`detail|${ONE}`);
  expect((await answer).homes[0]).toMatchObject({ home_id: "rentable:7", bathrooms: 2, criteria: [{ result: "met" }] });
  // a site that has refused us: its pages fail at once, nothing will land, and the search does not wait for them
  await db.query("DELETE FROM details; DELETE FROM fetch_tasks WHERE starts_with(task, 'detail|'); UPDATE fetch_sources SET closed_until = now() + INTERVAL 1 DAY, closed_because = 'the site refused' WHERE source = 'rentable'");
  const other = new Homes(instance, taskRunner(instance, () => Promise.resolve()));
  expect((await other.search(RENT, { must_have: { min_bathrooms: 2 } }, 10)).homes[0]).toMatchObject({ home_id: "rentable:7", bathrooms: null, criteria: [{ result: "not_known" }] });
  expect(await db.query("SELECT state FROM fetch_tasks WHERE starts_with(task, 'detail|')")).toEqual([{ state: "failed" }]);
});

// Apartment List's city page gives a unit a rent and bedrooms; its building's own page gives every free unit by the same id.
// Two lines of a real page's data (Logans Mill, 2026-12-23), cut down; the phone number and the manager are made up.
const LOGANS = [`8b:T10,Some long text.49:["$","$L8a",null,{"listing":{"rental_id":"p11931","display_name":"Logans Mill","street":"1912 East William Cannon Drive","zip":"78744","city":"Austin","state":"TX","lat":30.188795,"lon":-97.765042,"rental_type":"apartment","year_built":1986,"total_units_count":256,"all_photos":[{"id":"abc123"},{"id":"def456"}],"lease_terms_text":"6-13 months","deposit_fee_text":"$$150 (1 bedroom), $250 (2 bedroom)","application_fee_text":"$$50 per applicant","phone":"+15125550100","pmc_display_name":"Example Management","unit_amenities":[{"display_name":"W/D hookup","group":"laundry"},{"display_name":"Air conditioning","group":"unit_features"}],"community_amenities":[{"display_name":"Pool","group":"community_features"},{"display_name":"Dogs allowed","group":"pets"}],"pet_policies":{"allowed_pets":["cats","dogs"],"general":{"deposit":"","rent":"$$15/month per pet","limit":"2 pets maximum","fee":"400","restrictions":"Aggressive breeds"}},"available_units":[{"id":5555825,"name":"B2C The Presidential","bed":2,"bath":2,"sqft":1122,"sqft_max":1122,"price":1512,"price_max":0,"units":[{"unit_rental_id":"p11931-lmB2Cxxx-0903","name":"0903","display_name":"0903","price":1512,"sqft":1122,"availability":"available","available_on":"2026-12-19","base_price":1512,"total_price":1701,"available_now":true},{"unit_rental_id":"p11931-lmB2Cxxx-0902","name":"0902","display_name":"0902","price":1512,"sqft":0,"availability":"available","available_on":"2027-02-11","base_price":1512,"total_price":1701,"available_now":false}]},{"id":5555852,"name":"A1A The Madison","bed":1,"bath":1,"sqft":0,"sqft_max":532,"price":883,"price_max":0,"units":[{"unit_rental_id":"p11931-lmA1Axxx-0309","name":"0309","display_name":"0309","price":883,"sqft":532,"availability":"available","available_on":"2026-11-14","base_price":883,"total_price":0,"available_now":true}]},{"id":5555844,"name":"B1A The Fairview","bed":2,"bath":1,"sqft":848,"sqft_max":848,"price":1515,"price_max":0,"units":[]}]}}]`,
  `a2:["$","$L1",null,{"listing":{"rental_id":"p11931","year_built":1986,"available_units":"$49:props:listing:available_units"}}]`].join("\n");
const MILL = "https://www.apartmentlist.com/tx/austin/logans-mill";

test("Apartment List's page of a building gives each free unit its own bathrooms and size, by the id its list gave the unit", async ({ skip }) => {
  if (!webbed) skip("the page's data is put together with the webbed extension, which cannot be downloaded here");
  const db = new Homes(await database()), file = join(mkdtempSync(join(tmpdir(), "own-")), "mill.parquet");
  await db.query(`COPY (SELECT now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [`<html><body><script>self.__next_f.push(${JSON.stringify([1, LOGANS]).replaceAll("<", "\\u003c")})</script></body></html>`]);
  const [read] = await db.query(`SELECT * EXCLUDE (facts, read_at), facts::JSON::VARCHAR AS facts FROM page_details('apartmentlist', '${file}')`);
  expect(read).toMatchObject({ source: "apartmentlist", address: "1912 East William Cannon Drive", zip_code: "78744", latitude: 30.188795, longitude: -97.765042, year_built: 1986 });
  expect(read!.plans).toEqual([
    { bedrooms: 2, bathrooms: 2, sqft: 1122, sqft_max: 1122, rent_usd: 1701, rent_max_usd: 1701, available: 2 }, { bedrooms: 1, bathrooms: 1, sqft: 532, sqft_max: 532, rent_usd: 883, rent_max_usd: 883, available: 1 },
    { bedrooms: 2, bathrooms: 1, sqft: 848, sqft_max: 848, rent_usd: null, rent_max_usd: null, available: 0 }]);
  // the rent with its required fees where the page gives one; a unit without a size of its own has its plan's
  expect(read!.units).toEqual([
    { unit_id: "p11931-lmB2Cxxx-0903", title: "Unit 0903", bedrooms: 2, bathrooms: 2, sqft: 1122, rent_usd: 1701 }, { unit_id: "p11931-lmB2Cxxx-0902", title: "Unit 0902", bedrooms: 2, bathrooms: 2, sqft: 1122, rent_usd: 1701 },
    { unit_id: "p11931-lmA1Axxx-0309", title: "Unit 0309", bedrooms: 1, bathrooms: 1, sqft: 532, rent_usd: 883 }]);
  expect(read!.features).toEqual(expect.arrayContaining(["Dogs allowed", "Pool", "Application Fee: $50 per applicant", "Pet Fee: $400", "Pet Limit: 2 pets maximum"]));
  expect(read!.facts).not.toMatch(/5550100|Example Management/);
  expect(JSON.parse(read!.facts as string).photos).toEqual(["abc123", "def456"].map((id) => `https://cdn.apartmentlist.com/image/upload/c_fill,dpr_auto,f_auto,g_center,h_415,q_auto,w_640/${id}.jpg`));
  expect(await db.query("SELECT has_detail_page('apartmentlist', ?) AS own, has_detail_page('apartmentlist', 'https://www.apartmentlist.com/tx/austin') AS city, has_detail_page('apartmentlist', 'https://www.apartmentlist.com/tx/austin/page-2') AS later", [MILL]))
    .toEqual([{ own: true, city: false, later: false }]);
});

test("a unit takes its own figures from its building's page, another unit of the building those of the plans of its size, and a home record no longer speaks for it", async () => {
  const db = new Homes(await database());
  const unit = (id: string, bedrooms: number) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'apartmentlist:${id}' AS home_id, 'apartmentlist' AS source, '${MILL}' AS source_url, now() AS fetched_at, 'for_rent' AS status,
    'unit' AS listing_level, 'Logans Mill' AS building_name, 'Unit ${id}' AS unit, '1912 E William Cannon Dr' AS address, 'Austin' AS city, 'TX' AS state, '78744' AS zip_code, ${bedrooms} AS bedrooms, ${bedrooms}::DOUBLE AS bedrooms_max,
    1701 AS price_usd, 1701 AS price_max_usd, 'rent_monthly' AS price_kind`);
  await unit("u-0903", 2); await unit("u-gone", 2);
  // the building's one record: all of it, 6 bathrooms and 4,386 sq ft, with as many bedrooms as the unit
  await db.query(`INSERT INTO records BY NAME SELECT 'r1' AS record_id, now() AS fetched_at, '1912 E William Cannon Dr' AS street, 'Austin' AS city, 'TX' AS state, '78744' AS zip_code, 2 AS bedrooms, 6 AS bathrooms, 4386 AS sqft,
    concat(street_key('1912 E William Cannon Dr'), '|78744') AS address_key`);
  expect((await db.byIds(["apartmentlist:u-0903"]))[0]).toMatchObject({ bathrooms: 6, sqft: 4386 }); // as a live search showed 1913 Hearthstone Drive
  await db.query(`INSERT INTO details BY NAME SELECT ? AS source_url, 'apartmentlist' AS source, now() AS read_at, 30.188795 AS latitude, -97.765042 AS longitude,
    [{'bedrooms': 2, 'bathrooms': 2, 'sqft': 1122, 'sqft_max': 1122, 'rent_usd': 1701, 'rent_max_usd': 1701, 'available': 1}, {'bedrooms': 2, 'bathrooms': 1, 'sqft': 848, 'sqft_max': 848, 'rent_usd': NULL, 'rent_max_usd': NULL, 'available': 0},
     {'bedrooms': 1, 'bathrooms': 1, 'sqft': 532, 'sqft_max': 532, 'rent_usd': 883, 'rent_max_usd': 883, 'available': 1}] AS plans,
    [{'unit_id': 'u-0903', 'title': 'Unit 0903', 'bedrooms': 2, 'bathrooms': 2, 'sqft': 1122, 'rent_usd': 1701}] AS units`, [MILL]);
  const [mine, other] = await db.byIds(["apartmentlist:u-0903", "apartmentlist:u-gone"]);
  expect(mine).toMatchObject({ bathrooms: 2, bathrooms_max: 2, sqft: 1122, sqft_max: 1122, latitude: 30.188795 });
  expect(other).toMatchObject({ bathrooms: 2, sqft: 1122 }); // not named on the page: the two-bedroom plan with a home free
});

// Homes for sale: the list gives beds, baths and size; the home's own page gives its lot, garage, HOA fee, tax, stories and status.
// Four pages cut down from real ones read on 2026-12-23 (test/pages); every name, phone number and email in them is made up.
const savedPage = (name: string) => readFileSync(new URL(`./pages/${name}.html`, import.meta.url), "utf8");
const NONE = { stories: null, garage_spaces: null, hoa_usd_month: null, tax_usd_year: null, days_on_market: null, listed_on: null };

test("the own page of a home for sale is read on Xome, Coldwell Banker and FSBO.com: what the home has, never what it lacks, and nobody's name", async ({ skip }) => {
  if (!webbed) skip("the pages' data is found with the webbed extension, which cannot be downloaded here");
  const db = new Homes(await database()), file = join(mkdtempSync(join(tmpdir(), "own-")), "sale.parquet");
  const read = async (source: string, name: string) => {
    await db.query(`COPY (SELECT now() AS fetched_at, ?::VARCHAR AS body) TO '${file}'`, [savedPage(name)]);
    const [row] = await db.query(`SELECT * EXCLUDE (facts, read_at, home), home::JSON::VARCHAR AS home, facts::JSON::VARCHAR AS facts FROM page_details('${source}', '${file}')`);
    expect(row!.facts).not.toMatch(/\bPat\b|555-0142|example\.com|Example Law/);
    return { ...(row as { features: string[] | null }), home: JSON.parse(row!.home as string) as Record<string, unknown>, photos: (JSON.parse(row!.facts as string) as { photos: string[] }).photos };
  };
  // Xome: 'No Parking.' beside two garage spaces, a pool field that says both, a crawl space under Basement, a fee without how often
  const xome = await read("xome", "xome-home");
  expect(xome).toMatchObject({ source: "xome", address: "12 Test LN Unit 3", zip_code: "78700", latitude: 30.1, longitude: -97.1, year_built: 1990, plans: null, units: null });
  expect(xome.features).toEqual(["Garage: 2 spaces", "Parking: 2 Garage Spaces, Driveway", "Basement: Finished", "Waterfront: Lake", "Cooling: Central Air", "Outside: Fenced Yard, Call  ",
    "HOA Fee: $300 (the page does not say how often)", "Property Tax: $6,390 in 2026"]);
  // a numbered unit the site calls single family is of no known kind; a date the listing service does not let be shown is not kept
  expect(xome.home).toEqual({ ...NONE, bedrooms: 3, bathrooms: 2.5, sqft: 1500, lot_sqft: 10890, property_type: null, stories: 2, garage_spaces: 2, tax_usd_year: 6390, sale_status: "pending" });
  expect(xome.photos).toHaveLength(1);
  const auction = await read("xome", "xome-auction");
  expect(auction).toMatchObject({ address: "5 Sample ROAD", zip_code: "78701", year_built: null, features: ["Auction: Foreclosure Homes, 2 February 2027", "Occupancy: Occupied"] });
  expect(auction.home).toEqual({ ...NONE, bedrooms: null, bathrooms: null, sqft: null, lot_sqft: null, property_type: "single-family", sale_status: "auction" });
  const banker = await read("coldwellbanker", "coldwellbanker-home");
  expect(banker).toMatchObject({ source: "coldwellbanker", address: "12 Test Ln", zip_code: "78700", latitude: 30.1, longitude: -97.1, year_built: 1990 });
  expect(banker.features).toEqual(["Garage: 2 spaces", "Parking: Attached, Garage", "Fireplace: Yes", "Cooling: Central, Air conditioning", "Sale: Foreclosure", "HOA Fee: $300 quarterly", "Property Tax: $6,390 in 2026",
    "Price Reduced: from $320,000", "Exterior: Private Yard, Pool, Call "]);
  expect(banker.home).toEqual({ ...NONE, bedrooms: 3, bathrooms: 2.5, sqft: 1500, lot_sqft: 10890, property_type: "townhouse", garage_spaces: 2, hoa_usd_month: 100, tax_usd_year: 6390, sale_status: "foreclosure" });
  expect(banker.photos).toHaveLength(1);
  // FSBO.com: a few facts, and of two pictures only the home's own
  const owner = await read("fsbo", "fsbo-home");
  expect(owner).toMatchObject({ source: "fsbo", address: "12 Test St", zip_code: "78700", latitude: 30.1, longitude: -97.1, year_built: 1969, features: null });
  expect(owner.home).toEqual({ ...NONE, bedrooms: 2, bathrooms: 1, sqft: 900, lot_sqft: null, property_type: "condo", sale_status: "active" });
  expect(owner.photos).toEqual(["https://fsbo.com/api/fsbo/photos?key=t.jpg"]);
  expect(await db.query(`SELECT has_detail_page('xome', 'https://www.xome.com/realestate/12-test-ln-austin-tx-78700-L431907258') AS home, has_detail_page('xome', 'https://www.xome.com/auctions/5-Sample-Road-Georgetown-TX-78626-123') AS auction,
    has_detail_page('xome', 'https://www.xome.com/realestate/tx/austin') AS city, has_detail_page('coldwellbanker', 'https://www.coldwellbanker.com/tx/austin/12-test-ln/lid-P00800000ABC') AS banker,
    has_detail_page('coldwellbanker', 'https://www.coldwellbanker.com/city/tx/austin') AS banker_city, has_detail_page('fsbo', 'https://fsbo.com/search/12-test-st-austin-tx-78700-123') AS owner`))
    .toEqual([{ home: true, auction: true, city: false, banker: true, banker_city: false, owner: true }]);
});

test("what its own page says of a home for sale is on the home and can be asked for: HOA fee, garage, stories, lot, a price cut; a home whose page is not read is not known", async () => {
  const instance = await database(), db = new Homes(instance);
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  const listed = (id: string) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'xome:${id}' AS home_id, 'xome' AS source, 'https://www.xome.com/realestate/${id}-L1' AS source_url, now() AS fetched_at, 'for_sale' AS status,
    'unit' AS listing_level, '${id} Sale St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 3 AS bedrooms, 2 AS bathrooms, 300000 AS price_usd, 'list' AS price_kind`);
  await listed("1"); await listed("2");
  await db.query(`INSERT INTO details BY NAME SELECT 'https://www.xome.com/realestate/1-L1' AS source_url, 'xome' AS source, now() AS read_at,
    ['Garage: 2 spaces', 'Price Reduced: from $320,000', 'Fence: Wood', 'Condition: New construction', 'Sale: Foreclosure'] AS features,
    {'bedrooms': 4, 'bathrooms': 3, 'sqft': 1500, 'lot_sqft': 10890, 'property_type': 'townhouse', 'stories': 1, 'garage_spaces': 2, 'hoa_usd_month': 100, 'tax_usd_year': 6390,
     'days_on_market': NULL, 'listed_on': NULL, 'sale_status': 'foreclosure'} AS home`);
  const [one, two] = await db.byIds(["xome:1", "xome:2"]);
  // the list's own word stands (3 bedrooms, 2 bathrooms); the page fills what the list left out
  expect(one).toMatchObject({ bedrooms: 3, bathrooms: 2, sqft: 1500, lot_sqft: 10890, property_type: "townhouse",
    sale: { stories: 1, garage_spaces: 2, hoa_usd_month: 100, tax_usd_year: 6390, days_on_market: null, listed_on: null, sale_status: "foreclosure" } });
  expect(two).toMatchObject({ sqft: null, lot_sqft: null, sale: null });
  expect(words.sale(one!)).toBe("Foreclosure, HOA fee $100 a month, property tax $6,390 a year, garage for 2, single story");
  expect(words.sale(two!)).toBe("");
  const homes = new Homes(instance, taskRunner(instance, () => Promise.resolve()));
  const asked = { max_hoa_usd_month: 150, min_garage_spaces: 2, max_stories: 1, min_lot_sqft: 10000, features: ["price_reduced", "fenced_yard", "new_construction", "distressed_sale", "garage"] as const };
  const fits = await homes.search({ city: "Testville", state: "TX", looking_to: "buy" }, { must_have: { ...asked, features: [...asked.features] } }, 10);
  expect(fits.homes.map((h) => [h.home_id, [...new Set(h.criteria.map((c) => c.result))]])).toEqual([["xome:1", ["met"]], ["xome:2", ["not_known"]]]);
  expect(fits).toMatchObject({ total_matches: 2, known_matches: 1 });
  // a fee over what was asked is a home that does not fit; silence never is
  const dear = await homes.search({ city: "Testville", state: "TX", looking_to: "buy" }, { must_have: { max_hoa_usd_month: 50 } }, 10);
  expect(dear.homes.map((h) => h.home_id)).toEqual(["xome:2"]);
});

// Found by the reader of the change that tells ChatGPT these facts: they were shared by every listing of an address.
test("a rental is not told the status, the fee and the tax of the sale at its address", async () => {
  const db = new Homes(await database());
  const listed = (id: string, source: string, status: string, kind: string, price: number) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, '${source}' AS source,
    'https://www.${source}.com/${id}' AS source_url, now() AS fetched_at, '${status}' AS status, 'unit' AS listing_level, '1 Sale St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code,
    3 AS bedrooms, 2 AS bathrooms, ${price} AS price_usd, '${kind}' AS price_kind`);
  await listed("xome:1", "xome", "for_sale", "list", 300000); await listed("rentable:1", "rentable", "for_rent", "rent_monthly", 2100);
  await db.query(`INSERT INTO details BY NAME SELECT 'https://www.xome.com/xome:1' AS source_url, 'xome' AS source, now() AS read_at, [] AS features, {'bedrooms': 3, 'bathrooms': 2, 'sqft': 1500, 'lot_sqft': 10890,
    'property_type': 'townhouse', 'stories': 1, 'garage_spaces': 2, 'hoa_usd_month': 100, 'tax_usd_year': 6390, 'days_on_market': 97, 'listed_on': NULL, 'sale_status': 'pending'} AS home`);
  const own = { stories: 1, garage_spaces: 2 }, found = await db.byIds(["xome:1", "rentable:1"]);
  expect(found.map((h) => h.sale)).toEqual([{ ...own, hoa_usd_month: 100, tax_usd_year: 6390, days_on_market: 97, listed_on: null, sale_status: "pending" },
    { ...own, hoa_usd_month: null, tax_usd_year: null, days_on_market: null, listed_on: null, sale_status: null }]);
});

// Written out nine times, it was most of the 135 ms that reading one such page took, and a search reads sixteen of them.
test("the reader of a home's own page names the long macro for what a home has once, and once more for the lines it does not know", async () => {
  const db = new Homes(await database());
  const named = await db.query(`SELECT function_name, len(regexp_extract_all(macro_definition, '\\bwhat_(it|each)_has\\b'))::INTEGER AS times FROM duckdb_functions()
    WHERE function_name IN ('xome_details', 'coldwellbanker_details') ORDER BY 1`);
  expect(named).toEqual([{ function_name: "coldwellbanker_details", times: 2 }, { function_name: "xome_details", times: 2 }]);
  // the basement is what is left without the crawl space, and a thing nobody said stays unsaid
  expect(await db.query("SELECT basement_of(has['basement']) AS basement, has['heating'] AS heating FROM (SELECT what_each_has([{'what': 'basement', 'said': 'Finished, Crawl Space, No Bath'}, {'what': 'heating', 'said': 'None'}]) AS has)"))
    .toEqual([{ basement: "Finished", heating: null }]);
  // a map takes no key twice and none that is NULL, a page may say both: the first of two counts, and what has no name is passed over
  expect(await db.query("SELECT said['Garage'] AS garage, said['Pool'] AS pool FROM (SELECT xome_said([{'label': 'Garage', 'value': '2'}, {'label': NULL, 'value': 'x'}, {'label': 'Garage', 'value': '9'}]) AS said)"))
    .toEqual([{ garage: "2", pool: null }]);
}, 60_000);

// Live in Austin, 2026-12-23: of 89 homes read on two sites, only Xome gave the stories of 83 and only Coldwell Banker the monthly fee
// of 56, and a home with a known $135 fee counted as "not known" when $100 at most was asked. In Columbus an auction's minimum bid led as the lowest price.
test("what two sites' pages say of one home for sale is put together, and an auction's minimum bid is not an asking price", async () => {
  const instance = await database(), db = new Homes(instance);
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  const listed = (source: string, id: string, street: string, url: string, price: number) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${source}:${id}' AS home_id, '${source}' AS source, '${url}' AS source_url,
    now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level, '${street}' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 3 AS bedrooms, ${price} AS price_usd, 'list' AS price_kind`);
  const read = (source: string, url: string, home: Record<string, number | string>) => db.query(`INSERT INTO details BY NAME SELECT '${url}' AS source_url, '${source}' AS source, now() AS read_at,
    from_json(?::JSON, '{"bedrooms":"DOUBLE","bathrooms":"DOUBLE","sqft":"INTEGER","lot_sqft":"INTEGER","property_type":"VARCHAR","stories":"INTEGER","garage_spaces":"INTEGER","hoa_usd_month":"INTEGER","tax_usd_year":"INTEGER","days_on_market":"INTEGER","listed_on":"DATE","sale_status":"VARCHAR"}')::STRUCT(bedrooms DOUBLE, bathrooms DOUBLE, sqft INTEGER, lot_sqft INTEGER, property_type VARCHAR, stories INTEGER, garage_spaces INTEGER, hoa_usd_month INTEGER, tax_usd_year INTEGER,
      days_on_market INTEGER, listed_on DATE, sale_status VARCHAR) AS home`, [JSON.stringify(home)]);
  await listed("xome", "1", "11005 Bruneau Trl", "https://www.xome.com/realestate/11005-bruneau-trl-L1", 300000);
  await listed("coldwellbanker", "1", "11005 Bruneau Trail", "https://www.coldwellbanker.com/tx/testville/11005-bruneau-trl/lid-P1", 300000);
  await read("xome", "https://www.xome.com/realestate/11005-bruneau-trl-L1", { stories: 1, lot_sqft: 6000 });
  await read("coldwellbanker", "https://www.coldwellbanker.com/tx/testville/11005-bruneau-trl/lid-P1", { hoa_usd_month: 135, sale_status: "active" });
  const both = { stories: 1, hoa_usd_month: 135, sale_status: "active" };
  const [xome, banker] = await db.byIds(["xome:1", "coldwellbanker:1"]);
  expect(xome).toMatchObject({ lot_sqft: 6000, sale: both });
  expect(banker).toMatchObject({ lot_sqft: 6000, sale: both });
  const homes = new Homes(instance, taskRunner(instance, () => Promise.resolve()));
  // $135 a month is known, and it is over $100: the home does not fit, on either site
  expect((await homes.search(BUY, { must_have: { max_hoa_usd_month: 100 } }, 10)).homes).toEqual([]);
  expect((await homes.search(BUY, { must_have: { max_hoa_usd_month: 150, max_stories: 1 } }, 10)).homes.map((h) => h.criteria.map((c) => c.result))).toEqual([["met", "met"]]);
  // an auction, by its address on Xome: cheapest of all, and last, its price no answer to a budget
  await listed("xome", "2", "1085 E 15th Ave", "https://www.xome.com/auctions/1085-E-15th-Ave-Testville-TX-00001-77", 55000);
  const cheap = (await homes.search(BUY, { must_have: { max_price_usd: 400000 }, sort: "lowest_price" }, 10)).homes;
  expect(cheap.map((h) => [h.address, h.price_note, h.criteria[0]!.result])).toEqual([[expect.stringMatching(/^11005 Bruneau/), null, "met"],
    ["1085 E 15th Ave", "an auction: $55000 is the minimum bid, not an asking price", "not_known"]]);
  expect(words.doubt(cheap[1]!)).toBe("An auction: $55,000 is the minimum bid, not an asking price");
  // and one known as an auction only from its own page
  await listed("coldwellbanker", "3", "7 Gavel St", "https://www.coldwellbanker.com/tx/testville/7-gavel-st/lid-P3", 60000);
  await read("coldwellbanker", "https://www.coldwellbanker.com/tx/testville/7-gavel-st/lid-P3", { sale_status: "auction" });
  expect((await db.byIds(["coldwellbanker:3"]))[0]!.price_note).toBe("an auction: $60000 is the minimum bid, not an asking price");
});

test("a street Coldwell Banker's list cuts short is filled in from the home's link, and never changed", async () => {
  const db = await database();
  // Coldwell Banker's list wrote "1742 Westland" where its own link has the rest (Boise, 2026-12-23): added to, never changed
  expect(await db.query(`SELECT fuller_street('1742 Westland', '/id/boise/1742-n-westland-dr/lid-P1') AS added, fuller_street('12 McRae Ln', '/tx/austin/12-mcrae-ln/lid-P') AS same,
    fuller_street('820 Carpet Grass Avenue', '/tx/austin/820-carpet-grass-dr/lid-P') AS differs, fuller_street('1704-1 Redd', '/tx/austin/17041-redd-st/lid-P') AS number,
    fuller_street('6407 Bradsher', '/tx/austin/6407-bradsher-dr--i/lid-P') AS unit, fuller_street('Address Withheld By Seller', '/tx/a/address-withheld-by-seller/lid-P') AS hidden`))
    .toEqual([{ added: "1742 N Westland Dr", same: "12 McRae Ln", differs: "820 Carpet Grass Avenue", number: "1704-1 Redd", unit: "6407 Bradsher Dr", hidden: "Address Withheld By Seller" }]);
});

// On the live server, 2026-12-23, first answers to buyers took 12 to 51 s where they had taken 4 to 5: a search that required
// bathrooms, HOA dues or a yard waited for the own page of every home it was about to show.
test("a search to buy answers before the shown homes' own pages are read, with what they will tell as not known", async () => {
  const instance = await database(), db = new Homes(instance), url = "https://www.xome.com/realestate/12-test-ln-testville-tx-00001-L431907258";
  await db.query("CREATE OR REPLACE VIEW static_city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  await db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'xome:1' AS home_id, 'xome' AS source, '${url}' AS source_url, now() AS fetched_at, 'for_sale' AS status, 'unit' AS listing_level,
    '12 Test Ln' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 3 AS bedrooms, 2 AS bathrooms, 300000 AS price_usd, 'list' AS price_kind`);
  const fetches = standIn(), homes = new Homes(instance, taskRunner(instance, (task, ask) => (task.task.startsWith("detail|") ? fetches.work(task, ask) : Promise.resolve())));
  const where = { city: "Testville", state: "TX", looking_to: "buy" } as const, wants = { must_have: { min_bathrooms: 2, max_hoa_usd_month: 100, features: ["fenced_yard" as const] } };
  const first = await homes.search(where, wants, 10);
  expect(first.homes.map((h) => [h.home_id, h.criteria.map((c) => c.result)])).toEqual([["xome:1", ["met", "not_known", "not_known"]]]);
  // The page is asked for all the same, once the sites' lists are in: on a busy machine that is after the first answer.
  let { still_loading, marker } = first;
  while (!still_loading.includes("the shown homes' own pages")) ({ still_loading, marker } = await homes.updates(where, wants, 10, marker, {}));
  await fetches.started(1);
  fetches.end(`detail|${url}`);
});

test("Apartment List's units are read by building; a line of another shape brings none and does not fail the page", async () => {
  const db = await database(), line = (data: string) => `0:"x"\n1a:{"status":"success","data":${data}}\n2:"y"`;
  const units = (stream: string) => db.query("SELECT of_rental.key AS rental, len(from_json(of_rental.value, '[\"JSON\"]')) AS units FROM (SELECT apartmentlist_units(?::VARCHAR) AS by_rental) " +
    "CROSS JOIN UNNEST(map_entries(by_rental)) AS opened(of_rental) ORDER BY rental", [stream]);
  expect(await units(line('{"b1":[{"unit_rental_id":"u1"}],"b2":[{"unit_rental_id":"u2"},{"unit_rental_id":"u3"}]}'))).toEqual([{ rental: "b1", units: 1 }, { rental: "b2", units: 2 }]);
  for (const odd of ['[{"unit_rental_id":"u1"}]', '"unit_rental_id"', '{"b1":[{"unit_rental_id":"u1"}],"b1":[{"unit_rental_id":"u2"}]}']) expect(await units(line(odd))).toEqual([]);
  expect(await units("no such line")).toEqual([]);
});

// Found on 2026-12-30, after the live server had run out of memory: DuckDB kept the headers of the map's 52 files, 95 MB, and its limit counted a quarter.
test("the homes' process keeps the headers of the whole map, and they are small", async () => {
  const data = await database();
  const kept = async () => (await data.query<{ mb: number }>("SELECT memory_usage_bytes / 1e6 AS mb FROM duckdb_memory() WHERE tag = 'OBJECT_CACHE'"))[0]!.mb;
  await data.query("SELECT (SELECT count(kind) FROM static_us WHERE state = 'TX')::INTEGER AS areas, (SELECT count(kind) FROM every_point WHERE state = 'TX')::INTEGER AS points");
  const all = await kept();
  expect(all).toBeGreaterThan(0.1); // so that a search does not read them again and again
  expect(all).toBeLessThan(2); // it was 23
});

test("the homes' process has a worker for every fetch that may be open, 16 for questions, and none for a source it never reads", async () => {
  const data = await database(), serve = readFileSync(new URL("../../db/serve_homes.sql", import.meta.url), "utf8"), workers = /^SET VARIABLE workers = \((.+)\);$/m.exec(serve)?.[1];
  expect(serve).toContain("worker_threads := getvariable('workers')");
  const count = async () => Object.values((await data.query<Record<string, number>>(workers!))[0]!)[0];
  const [{ open }] = await data.query<{ open: number }>("SELECT sum(at_once)::INTEGER AS open FROM fetch_sources") as [{ open: number }];
  expect(await count()).toBe(open + 16);
  await data.query("UPDATE fetch_sources SET closed_until = now() + INTERVAL 1 HOUR, closed_because = 'answered 403' WHERE source = 'xome'"); // opens again
  await data.query("UPDATE fetch_sources SET closed_until = now() + INTERVAL 10 YEARS, closed_because = 'not read from this host' WHERE source = 'apartmentlist'");
  try { expect(await count()).toBe(open + 16 - 8); }
  finally { await data.query("UPDATE fetch_sources SET closed_until = NULL, closed_because = NULL WHERE source IN ('xome', 'apartmentlist')"); }
});

// Found on 2026-12-26 on the live server: the homes' process held 30 MB more after each city and handed nothing back while nobody searched.
test("once nobody asks anything the homes' process hands back what it only kept in case, and may use as much as before", async () => {
  const folder = mkdtempSync(join(tmpdir(), "quiet-"));
  const data = new Data(`plugin/test/${webbed ? "with" : "without"}_webbed.sql`, { root: fileURLToPath(new URL("../..", import.meta.url)),
    env: { REAL_MAP: "no" }, database: join(folder, "homes.duckdb"), quiet: { path: "/homes/give_back", after: 1500 } });
  const kept = async () => (await data.query<{ mb: number }>("SELECT (sum(memory_usage_bytes) / 1e6)::INTEGER AS mb FROM duckdb_memory()"))[0]!.mb;
  const allowed = async () => (await data.query<{ mb: number }>("SELECT (parse_formatted_bytes(current_setting('memory_limit')) / 1e6)::INTEGER AS mb"))[0]!.mb;
  try {
    await data.start();
    const before = await allowed();
    await data.query("CREATE TABLE much AS SELECT hash(n) AS h FROM range(30000000) t(n)");
    await data.query("CHECKPOINT");
    const read = () => data.query("SELECT max(h) AS most, min(h) AS least FROM much"), first = await read();
    expect(await kept()).toBeGreaterThan(200);
    await new Promise((go) => setTimeout(go, 2500));
    expect(await kept()).toBeLessThan(130);
    expect(Math.abs(await allowed() / before - 1)).toBeLessThan(0.02); // DuckDB names its limit rounded, as 10.6 GiB
    // One that is asked while memory is handed back waits for it, and is answered.
    const inner = data as unknown as { answer: Quack["rows"] }, answer = inner.answer.bind(data), asked: string[] = [];
    let begun = () => {}, letGo = () => {};
    const giving = new Promise<void>((go) => { begun = go; }), held = new Promise<void>((go) => { letGo = go; });
    inner.answer = async (path: string, body?: unknown) => {
      asked.push(path);
      if (path === "/homes/give_back") { begun(); await held; }
      return answer(path, body) as never;
    };
    await giving;
    const waiting = read();
    await new Promise((go) => setTimeout(go, 100));
    expect(asked).toEqual(["/homes/give_back"]);
    letGo();
    expect(await waiting).toEqual(first);
    expect(asked).toEqual(["/homes/give_back", "/test/run"]);
  } finally { data.close(); rmSync(folder, { recursive: true, force: true }); }
}, 40_000);

// Found on 2026-12-30: 18 searches at once asked for all their lists at the same time, on two processors, and each list held its memory for as long as that took.
test("of the questions over all of a search's homes two run at a time, one that fails lets the next one go, and short ones wait for none of them", async () => {
  const data = new Data("plugin/test/serve.sql", { root: fileURLToPath(new URL("../..", import.meta.url)), heavy: HEAVY });
  const held: { path: string; end: (status: number) => void }[] = [], real = globalThis.fetch;
  vi.spyOn(data, "start").mockResolvedValue(undefined);
  Object.assign(data, { running: Promise.resolve({ url: "http://quack.test", key: "", ended: new Promise(() => {}), process: {} }) });
  vi.stubGlobal("fetch", (url: string, how: RequestInit) => !url.startsWith("http://quack.test/") ? real(url, how) : new Promise<Response>((answer) => {
    held.push({ path: new URL(url).pathname, end: (status) => answer(new Response("[]", { status })) }); }));
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const under = () => vi.waitFor(() => { expect(held.length).toBe(2); return held.map((h) => h.path); });
  const asked = ["merge", "rank", "on_map", "rank", "merge"].map((name) => data.rows(`/homes/${name}`, {}).then(() => "ok", () => "failed"));
  expect(await under()).toEqual(["/homes/merge", "/homes/rank"]);
  // a short one goes past those that wait
  const short = data.rows("/homes/stamps", {});
  await vi.waitFor(() => expect(held.map((h) => h.path)).toEqual(["/homes/merge", "/homes/rank", "/homes/stamps"]));
  held.pop()!.end(200);
  expect(await short).toEqual([]);
  held.shift()!.end(500); // fails
  expect(await under()).toEqual(["/homes/rank", "/homes/on_map"]);
  held.shift()!.end(200);
  expect(await under()).toEqual(["/homes/on_map", "/homes/rank"]);
  held.shift()!.end(200);
  expect(await under()).toEqual(["/homes/rank", "/homes/merge"]);
  for (const h of held.splice(0)) h.end(200);
  expect(await Promise.all(asked)).toEqual(["failed", "ok", "ok", "ok", "ok"]);
  const last = data.rows("/homes/merge", {}); // and nothing is left waiting or counted
  await vi.waitFor(() => expect(held.length).toBe(1));
  held.pop()!.end(200);
  expect(await last).toEqual([]);
  expect(readFileSync("src/homes.ts", "utf8")).toContain('new Quack("db/serve_homes.sql", { database: path, heavy: HEAVY,');
});

// Found on 2026-12-31: a search of one ZIP code waited 9 s behind six big cities.
test("one more place is kept for small searches, and in the line for the others nobody is passed", async () => {
  const data = new Data("plugin/test/serve.sql", { root: fileURLToPath(new URL("../..", import.meta.url)), heavy: HEAVY });
  const held = new Map<string, () => void>(), real = globalThis.fetch;
  vi.spyOn(data, "start").mockResolvedValue(undefined);
  Object.assign(data, { running: Promise.resolve({ url: "http://quack.test", key: "", ended: new Promise(() => {}), process: {} }) });
  vi.stubGlobal("fetch", (url: string, how: RequestInit) => !url.startsWith("http://quack.test/") ? real(url, how) : new Promise<Response>((answer) => {
    const { name } = JSON.parse(how.body as string) as { name: string };
    held.set(name, () => { held.delete(name); answer(new Response("[]")); }); }));
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const ask = (name: string, small = false) => data.rows("/homes/rank", { name }, { small }), under = (...names: string[]) =>
    vi.waitFor(() => expect([...held.keys()].toSorted()).toEqual(names));
  const asked = [ask("big 1"), ask("big 2"), ask("big 3"), ask("small 1", true), ask("small 2", true), ask("big 4"), ask("small 3", true)];
  await under("big 1", "big 2", "small 1"); // it passes big 3
  held.get("small 1")!();
  await under("big 1", "big 2", "small 2"); // its place goes to a small one again, not to big 3
  held.get("big 1")!();
  await under("big 2", "big 3", "small 2"); // and theirs to who came first, so small ones hold no big one up for good
  held.get("big 2")!();
  await under("big 3", "big 4", "small 2");
  held.get("big 3")!();
  await under("big 4", "small 2", "small 3"); // which may be a small one
  for (const end of [...held.values()]) end();
  await Promise.all(asked);
  const last = [ask("big 5"), ask("big 6"), ask("big 7"), ask("small 4", true)]; // every place is free again, and none has been added
  await under("big 5", "big 6", "small 4");
  for (const name of ["big 5", "big 6", "small 4"]) held.get(name)!();
  await under("big 7");
  held.get("big 7")!();
  await Promise.all(last);
});

// A list made for the process that ended would take a name that the next one gives to another, and its search fail.
test("heavy questions still waiting when their process ends fail with it, start none of their own, and the next searches find it clean", async () => {
  const data = new Data(`plugin/test/${webbed ? "with" : "without"}_webbed.sql`, { root: fileURLToPath(new URL("../..", import.meta.url)), env: { REAL_MAP: "no" }, heavy: HEAVY });
  onTestFinished(() => data.close());
  await data.start();
  const first = data.answering as ChildProcess, areas = [{ city: "Austin", state: "TX", zip_code: null }];
  const merge = (n: number) => data.rows("/homes/merge", { table: `merged.homes_${n}`, areas, was: null, changed: null });
  first.kill("SIGSTOP"); // so that they are all still there when it ends
  const asked = [1, 2, 3, 4, 5, 6].map((n) => merge(n).then(() => "ok", (error: Error) => error.constructor.name));
  await new Promise((go) => setTimeout(go, 100));
  first.kill("SIGKILL");
  expect(await Promise.all(asked)).toEqual(Array(6).fill("QuackEnded"));
  expect(data.answering).toBeUndefined();
  for (const n of [1, 2, 3, 4, 5, 6]) await merge(n);
}, 40_000);
