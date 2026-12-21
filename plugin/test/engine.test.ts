// How fetching runs. The fetches here are stand-ins that end when the test says so, so what is proven is the order of
// events, never a duration.
import { expect, test } from "vitest";
import type { DuckDBInstance } from "@duckdb/node-api";
import { Homes } from "../src/homes.js";
import { Refused, taskRunner, withConnection, type Task } from "../src/runner.js";
import { database } from "./database.js";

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
const page = (name: string, source = "zumper"): Task => ({ task: name, source, area: "testville|TX|rent", label: source, detail: {}, place: 1 });
const states = async (instance: DuckDBInstance) => Object.fromEntries((await new Homes(instance).query("SELECT task, state FROM fetch_tasks")).map((t) => [t.task, t.state]));

// One city with two ZIP codes, so that a whole search can be followed.
async function city() {
  const instance = await database(), db = new Homes(instance), fetches = standIn();
  await db.query("CREATE OR REPLACE VIEW city_zips AS SELECT 'TX' AS state, 'testville' AS city, 1 AS rank, unnest(['00001', '00002']) AS zip_code, 1 AS turn");
  const runner = await taskRunner(instance, fetches.work), homes = new Homes(instance, runner);
  const lists = (id: string, price: number) => db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, '${id}' AS home_id, 'zumper' AS source, 'https://${id}' AS source_url, now() AS fetched_at,
    'for_rent' AS status, 'unit' AS listing_level, '${id} Test St' AS address, 'Testville' AS city, 'TX' AS state, '00001' AS zip_code, 30 AS latitude, -97 AS longitude, ${price} AS price_usd, 'rent_monthly' AS price_kind`);
  return { instance, homes, lists, ...fetches };
}
const RENT = { city: "Testville", state: "TX", looking_to: "rent" } as const;
const ZUMPER = "page|https://www.zumper.com/apartments-for-rent/testville-tx", RENTABLE = "page|https://www.rentable.co/testville-tx", APARTMENTLIST = "page|https://www.apartmentlist.com/tx/testville";

test("everything asked for is running before any of it ends, up to each source's ceiling", async () => {
  const instance = await database(), { work, started, ran, end, running } = standIn();
  const runner = await taskRunner(instance, work);
  await runner.ask([...Array.from({ length: 20 }, (_, i) => file(`zip|${i}`, i)), ...Array.from({ length: 10 }, (_, i) => page(`page|${i}`)), page("page|x", "xome")]);
  await started(29); // 20 files, 8 of the 10 pages, and the other site
  expect(running.size).toBe(29);
  expect(ran.filter((t) => t.startsWith("page|"))).toHaveLength(9);
  end("page|0");
  await started(30); // one ended, so one more starts
  expect(running.size).toBe(29);
});

test("a search does not wait behind another one", async () => {
  const instance = await database(), { work, started, ran, end } = standIn();
  const runner = await taskRunner(instance, work);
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
  const runner = await taskRunner(instance, work);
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
  await runner.rows("UPDATE fetch_tasks SET due_again = now()");
  await runner.ask([file("zip|1"), file("zip|2")]);
  await started(4);
  expect(ran.slice(2).sort()).toEqual(["zip|1", "zip|2"]);
});

test("a site that refuses is asked for nothing more, and other sites carry on", async () => {
  const instance = await database(), { work, started, ran, end } = standIn();
  const runner = await taskRunner(instance, work);
  await runner.ask([...Array.from({ length: 10 }, (_, i) => page(`page|${i}`)), page("page|x", "xome")]);
  await started(9);
  const last = runner.next((t) => t.task === "page|9").heard;
  end("page|0", new Refused(429, new Date(Date.now() + 36e5)));
  await last; // it was still due, and is told no without being fetched
  await runner.ask([page("page|new"), page("page|y", "xome")]);
  await started(10);
  expect(ran.at(-1)).toBe("page|y");
  expect(await states(instance)).toMatchObject({ "page|0": "failed", "page|8": "failed", "page|9": "failed", "page|new": "failed", "page|1": "running", "page|x": "running" });
  const [why] = await runner.rows("SELECT error FROM fetch_tasks WHERE task = 'page|new'");
  expect(why!.error).toContain("not asked: the site refused (429)");
});

test("a server that stopped half way carries on when it starts again", async () => {
  const instance = await database(), before = standIn(), after = standIn();
  await (await taskRunner(instance, before.work)).ask([file("zip|1"), file("zip|2")]);
  await before.started(2);
  await withConnection(instance, async (db) => db.run((await import("node:fs")).readFileSync("../db/0_control.sql", "utf8")));
  (await taskRunner(instance, after.work)).start();
  await after.started(2);
  expect(after.ran.sort()).toEqual(["zip|1", "zip|2"]);
});

test("a search answers at the first landing that brings homes, and says what is still loading", async () => {
  const { homes, lists, started, end, running } = await city();
  let answered = false;
  const answer = homes.search(RENT, {}, 10).then((r) => { answered = true; return r; });
  await started(5); // three sites and two ZIP codes, all at once
  const heard: string[][] = [];
  const watching = homes.search(RENT, {}, 10, { heard: (l) => heard.push(l.still_loading) });
  end("zip|00002"); // landed, but brings nothing to rent
  await expect.poll(() => heard.at(-1)).toEqual(["home records for 1 ZIP code", "Apartment List (1 page)", "Rentable (1 page)", "Zumper (1 page)"]);
  expect(answered).toBe(false);
  await lists("z:1", 1000);
  end(ZUMPER);
  expect((await answer).homes.map((h) => h.home_id)).toEqual(["z:1"]);
  expect((await answer).still_loading).toEqual(expect.arrayContaining(["home records for 1 ZIP code", "Apartment List (1 page)", "Rentable (1 page)"]));
  await watching;
  expect(running.size).toBe(3); // nobody waited for the rest
  // Asked again, with homes there: answers at once, with nothing landing in between.
  expect((await homes.search(RENT, {}, 10)).homes).toHaveLength(1);
});

test("a search that finds nothing answers when all of its tasks have ended", async () => {
  const { homes, started, running, end } = await city();
  const answer = homes.search(RENT, {}, 10);
  await started(5);
  for (const task of [...running.keys()]) end(task, task === ZUMPER ? new Error("no answer") : undefined);
  expect(await answer).toMatchObject({ homes_in_area: 0, still_loading: [], could_not_read: ["Zumper (1 page)"] });
});

test("the list on screen is told at each landing, only what changed, until everything has landed", async () => {
  const { homes, lists, started, end, running } = await city();
  await lists("z:1", 1000);
  const first = await homes.search(RENT, {}, 10);
  const { versionOf } = await import("../src/homes.js");
  const shown = Object.fromEntries(first.homes.map((h) => [h.home_id, versionOf(h)]));
  await started(5);
  const second = homes.updates(RENT, {}, 10, first.marker, shown);
  await lists("z:2", 900);
  end(ZUMPER);
  const update = await second;
  expect(update.homes.map((h) => h.home_id)).toEqual(["z:2"]); // z:1 has not changed
  expect(update.order).toEqual(["z:2", "z:1"]);
  expect(update.done).toBe(false);
  // A later page is found while one is read: it belongs to this search too.
  for (const h of update.homes) shown[h.home_id] = versionOf(h);
  await running.get(RENTABLE)!.ask([{ ...page("page|rentable 2", "rentable"), label: "Rentable" }]);
  await started(6);
  for (const task of [RENTABLE, APARTMENTLIST, "zip|00001", "zip|00002"]) end(task);
  let marker = update.marker, last = update;
  while (last.still_loading.length !== 1) { last = await homes.updates(RENT, {}, 10, marker, shown); marker = last.marker; }
  expect(last).toMatchObject({ homes: [], done: false, still_loading: ["Rentable (1 page)"] });
  const final = homes.updates(RENT, {}, 10, marker, shown);
  end("page|rentable 2");
  expect(await final).toMatchObject({ homes: [], done: true, still_loading: [] });
});

test("a list that is closed stops waiting", async () => {
  const { homes, lists, started } = await city();
  await lists("z:1", 1000);
  const { marker } = await homes.search(RENT, {}, 10);
  await started(5);
  const closing = new AbortController();
  const waiting = homes.updates(RENT, {}, 10, marker, {}, closing.signal);
  closing.abort(new Error("closed"));
  await expect(waiting).rejects.toThrow("closed");
});
