// What was read is still there after the server has slept, and does not pile up.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { database } from "./database.js";
import { savedIn } from "../src/saved.js";

test("on Railway the homes are saved on the volume; a file grown too large and one put aside go at the next start", () => {
  const volume = mkdtempSync(join(tmpdir(), "volume-")), on = { RAILWAY_VOLUME_MOUNT_PATH: volume }, path = join(volume, "homes.duckdb");
  expect([savedIn({}), savedIn({ HOMES_DB: "mine", ...on }), savedIn(on)]).toEqual(["data/landed.duckdb", "mine", path]);
  writeFileSync(path, "x".repeat(60)); writeFileSync(`${path}.wal`, "x".repeat(40)); writeFileSync(`${path}.broken`, "x");
  expect(savedIn(on, 100)).toBe(path);
  expect(["", ".wal", ".broken"].map((end) => existsSync(path + end))).toEqual([true, true, false]);
  savedIn(on, 99); // the two together count
  expect(["", ".wal"].map((end) => existsSync(path + end))).toEqual([false, false]);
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
      now() - INTERVAL ${days} DAYS AS asked_at, now() - INTERVAL ${days} DAYS AS due_again`);
  }
  await db.query(readFileSync("../db/2_landed.sql", "utf8"));
  const left = async (what: string, from: string) => (await db.query<{ it: string }>(`SELECT ${what} AS it FROM ${from} ORDER BY 1`)).map(({ it }) => it);
  expect(await left("home_id", "listings")).toEqual(["xome:1"]);
  expect(await left("source_url", "details")).toEqual(["https://s/1"]);
  expect(await left("record_id", "records")).toEqual(["r1", "r5"]);
  expect(await left("asked", "geocodes")).toEqual(["a1", "a5"]);
  expect(await left("task", "fetch_tasks")).toEqual(["t1"]);
});
