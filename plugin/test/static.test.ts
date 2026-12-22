// The map of the country that ships with the plugin, held to its own checks (db/static/check.sql).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { withConnection } from "../src/runner.js";
import { database } from "./database.js";

test("the map of the country is sound", async () => {
  // Its .read lines are for the duckdb command line. The test database has those files already.
  const checks = readFileSync("../db/static/check.sql", "utf8").replace(/^\.read .*$/gm, "");
  expect(checks).toContain("must(");
  await withConnection(await database(true), (db) => db.run(checks));
}, 120_000);
