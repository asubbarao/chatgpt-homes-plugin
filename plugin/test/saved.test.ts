// What was read is still there after the server has slept, and does not pile up.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { database, webbed } from "./database.js";
import { Quack } from "../src/quack.js";
import { notesFor, savedIn } from "../src/saved.js";

test("on Railway the homes are saved on the volume; a file grown too large and one put aside go at the next start", () => {
  const volume = mkdtempSync(join(tmpdir(), "volume-")), on = { RAILWAY_VOLUME_MOUNT_PATH: volume }, path = savedIn(on, { root: ".." });
  expect([savedIn({}), savedIn({ HOMES_DB: "mine", ...on })]).toEqual(["data/landed.duckdb", "mine"]);
  expect(path.startsWith(join(volume, "homes-"))).toBe(true);
  writeFileSync(path, "x".repeat(60)); writeFileSync(`${path}.wal`, "x".repeat(40)); writeFileSync(`${path}.broken`, "x");
  expect(savedIn(on, { root: "..", most: 100 })).toBe(path);
  expect(["", ".wal", ".broken"].map((end) => existsSync(path + end))).toEqual([true, true, false]);
  savedIn(on, { root: "..", most: 99 }); // the two together count
  expect(["", ".wal"].map((end) => existsSync(path + end))).toEqual([false, false]);
});

// A deploy may bring a new column or a better reader of a page, and a table that is there already has neither.
test("homes read by other SQL are not used, and leave the volume; the map beside them stays", () => {
  const volume = mkdtempSync(join(tmpdir(), "volume-")), root = mkdtempSync(join(tmpdir(), "repo-")), on = { RAILWAY_VOLUME_MOUNT_PATH: volume };
  for (const folder of ["db/sources", "db/routes"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "db/sources/xome.sql"), "SELECT 1"); mkdirSync(join(volume, "ask"));
  const before = savedIn(on, { root });
  writeFileSync(before, "x"); writeFileSync(`${before}.wal`, "x"); mkdirSync(`${before}.tmp`);
  writeFileSync(notesFor(before), "how it ended");
  expect(savedIn(on, { root })).toBe(before);
  writeFileSync(join(root, "db/sources/xome.sql"), "SELECT 2");
  const after = savedIn(on, { root });
  expect(after).not.toBe(before);
  expect(readFileSync(notesFor(after), "utf8")).toBe("how it ended");
  expect(readdirSync(volume).sort()).toEqual(["ask", "homes.duckdb.running.json"]);
});

test("what is too old to be shown leaves at the next start, and what is not stays", async () => {
  const db = await database();
  for (const days of [1, 5, 40]) {
    await db.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'xome:${days}' AS home_id, 'xome' AS source, 'https://s/${days}' AS source_url,
      now() - INTERVAL ${days} DAYS AS fetched_at`);
    await db.query(`INSERT INTO details BY NAME SELECT 'https://s/${days}' AS source_url, 'xome' AS source, now() - INTERVAL ${days} DAYS AS read_at`);
    await db.query(`INSERT INTO records BY NAME SELECT 'r${days}' AS record_id, now() - INTERVAL ${days} DAYS AS fetched_at, '0000${days % 10}' AS zip_code`);
    await db.query(`INSERT INTO geocodes BY NAME SELECT 'a${days}' AS asked, now() - INTERVAL ${days} DAYS AS looked_up_at`);
    await db.query(`INSERT INTO fetch_tasks BY NAME SELECT 't${days}' AS task, 'xome' AS source, 'x' AS label, '{}' AS detail, 1 AS place, 'done' AS state,
      now() - INTERVAL ${days} DAYS AS asked_at, now() - INTERVAL ${days} DAYS AS due_again
      UNION ALL BY NAME SELECT 'closed${days}' AS task, 'apartmentlist' AS source, 'x' AS label, '{}' AS detail, 1 AS place, 'failed' AS state,
      now() - INTERVAL ${days} DAYS AS asked_at, now() + INTERVAL 10 YEARS AS due_again`);
  }
  await db.query(readFileSync("../db/2_landed.sql", "utf8"));
  const left = async (what: string, from: string) => (await db.query<{ it: string }>(`SELECT ${what} AS it FROM ${from} ORDER BY 1`)).map(({ it }) => it);
  expect(await left("home_id", "listings")).toEqual(["xome:1"]);
  expect(await left("source_url", "details")).toEqual(["https://s/1"]);
  expect(await left("record_id", "records")).toEqual(["r1", "r5"]);
  expect(await left("asked", "geocodes")).toEqual(["a1", "a5"]);
  expect(await left("task", "fetch_tasks")).toEqual(["closed1", "closed5", "t1"]);
});

// DuckDB says "Corrupt database file: ... in block 3", and the word block was taken for a lock that another server holds.
test("a file that is damaged inside is put aside too, or no start would ever succeed again on a disk that stays", async () => {
  const folder = mkdtempSync(join(tmpdir(), "damaged-")), path = join(folder, "homes.duckdb"), serve = `plugin/test/${webbed ? "with" : "without"}_webbed.sql`;
  spawnSync(process.env.DUCKDB ?? "duckdb", ["-no-agent", path, "-c", "CREATE TABLE t AS SELECT i, hash(i) AS h FROM range(200000) r(i)"]);
  const file = openSync(path, "r+");
  for (let at = 12_288; at < readFileSync(path).length; at += 262_144) writeSync(file, Buffer.alloc(3000, 7), 0, 3000, at + 5000); // each block, not the head
  closeSync(file);
  const quack = new Quack(serve, { root: "..", database: path });
  try { await quack.start(); } finally { quack.close(); }
  expect(existsSync(`${path}.broken`)).toBe(true);
});
