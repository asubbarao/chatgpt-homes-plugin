// The map of the country that ships with the plugin, held to its own checks (db/static/check.sql).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { expect, test } from "vitest";
import { answer, quoted } from "../evals/duckdb.js";
import { database } from "./database.js";

test("the map of the country is sound", async () => {
  // Its .read lines are for the duckdb command line. The test database has those files already.
  const checks = ["whole", "check"].map((file) => readFileSync(`../db/static/${file}.sql`, "utf8")).join("\n").replace(/^\.read .*$/gm, "");
  expect(checks).toContain("must(");
  await (await database(true)).query(checks);
}, 120_000);

test("the empty map an image is tried with has the files and columns of the real one", () => {
  const folder = "../db/static", shape = (map: string) => answer<{ file: string }>(`SELECT parse_filename(file_name) AS file, name, type, converted_type, logical_type FROM parquet_schema([${
    [`${map}/ask/*.parquet`, `${map}/us/*.parquet`].map(quoted).join(", ")}]) WHERE name NOT IN ('duckdb_schema', 'schema') ORDER BY ALL`, folder);
  const empty = shape("empty");
  expect(empty.length).toBeGreaterThan(50);
  expect(empty, "a column of the map changed: run db/static/empty.sql again").toEqual(shape("data"));
});

// It was 394 MB on 2026-12-30: every place was in two files, and shapes nobody asks for while the server runs went along (docs/evaluation/map-size.md).
test("the map on the server stays small, and no search opens more than its three files", () => {
  const mb = (folders: string[]) => folders.flatMap((folder) => readdirSync(`../db/static/data/${folder}`).map((file) => statSync(`../db/static/data/${folder}/${file}`).size)).reduce((a, b) => a + b, 0) / 1e6;
  expect(mb(["ask", "us"])).toBeLessThan(210);
  expect(readdirSync("../db/static/data/us").sort()).toEqual(["areas.parquet", "outlines.parquet"]);
});

test("the areas a search asks are the same rows as in the whole map", () => {
  const folder = "../db/static/data", kept = answer<{ column_name: string }>("SELECT column_name FROM (DESCRIBE FROM 'us/areas.parquet')", folder).map((c) => c.column_name).join(", ");
  const asked = `SELECT ${kept} FROM 'us/areas.parquet'`, whole = `SELECT ${kept} FROM 'build/areas.parquet' WHERE kind IN ('zip', 'city', 'town', 'city_name', 'named_neighborhood')`;
  const unlike = (one: string, other: string) => answer<{ n: number }>(`SELECT count(kind)::INTEGER AS n FROM ((${one}) EXCEPT ALL (${other}))`, folder)[0]!.n;
  expect([unlike(asked, whole), unlike(whole, asked)]).toEqual([0, 0]);
}, 30_000);

// "Within 30 minutes of 78701" left out 78701 until 2026-12-30: the source gives 0 minutes from a middle to itself, and those pairs were dropped.
test("every ZIP code others can drive to has a drive time to itself, and the dictionary calls it an estimate", () => {
  const folder = "../db/static/data/ask", build = readFileSync("../db/static/5_derive.sql", "utf8");
  const [found] = answer<{ zips: number; without: number; none: number; figures: number }>(`WITH reached AS (
      SELECT to_zip_code AS zip_code, max(CASE WHEN from_zip_code = to_zip_code THEN minutes END) AS itself FROM 'drive_times.parquet' GROUP BY to_zip_code)
    SELECT count(zip_code)::INTEGER AS zips, count(zip_code) FILTER (itself IS NULL)::INTEGER AS without, count(zip_code) FILTER (itself = 0)::INTEGER AS none,
      count(DISTINCT itself)::INTEGER AS figures FROM reached`, folder);
  expect(found).toMatchObject({ without: 0, none: 0 });
  expect(found!.zips).toBeGreaterThan(33_000);
  expect(found!.figures, "one figure for every ZIP code is made up").toBeGreaterThan(3);
  expect(build).not.toMatch(/(origin|destination)\s*(<>|!=)\s*(origin|destination)|A ZIP code is not listed with itself/);
  const said = answer<{ meaning: string }>("SELECT meaning FROM 'dictionary.parquet' WHERE table_name = 'drive_times' AND column_name = 'minutes'", folder);
  expect(said[0]!.meaning).toContain("to itself it is an estimate");
}, 30_000);
