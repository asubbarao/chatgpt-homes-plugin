// The map of the country that ships with the plugin, held to its own checks (db/static/check.sql).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { answer, quoted } from "../evals/duckdb.js";
import { database } from "./database.js";

test("the map of the country is sound", async () => {
  // Its .read lines are for the duckdb command line. The test database has those files already.
  const checks = readFileSync("../db/static/check.sql", "utf8").replace(/^\.read .*$/gm, "");
  expect(checks).toContain("must(");
  await (await database(true)).query(checks);
}, 120_000);

test("the empty map an image is tried with has the files and columns of the real one", () => {
  const folder = "../db/static", shape = (map: string, one: string) => answer<{ file: string }>(`SELECT parse_filename(file_name) AS file, name, type, converted_type, logical_type FROM parquet_schema([${
    [`${map}/ask/*.parquet`, `${map}/us/state=${one}/*.parquet`].map(quoted).join(", ")}]) WHERE name NOT IN ('duckdb_schema', 'schema') ORDER BY ALL`, folder);
  const empty = shape("empty", "WY");
  expect(empty.length).toBeGreaterThan(50);
  expect(empty, "a column of the map changed: run db/static/empty.sql again").toEqual(shape("data", "WY"));
});
