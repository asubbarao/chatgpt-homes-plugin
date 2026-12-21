// An empty database with every table and macro that needs neither the network nor an extension.
import { DuckDBInstance } from "@duckdb/node-api";
import { readFileSync } from "node:fs";
import { withConnection } from "../src/runner.js";

export async function database(): Promise<DuckDBInstance> {
  const instance = await DuckDBInstance.create(":memory:");
  await withConnection(instance, async (db) => {
    await db.run("SET GLOBAL file_search_path = '..'"); // the lists that ship with the plugin are named from the repo folder
    for (const file of ["addresses.sql", "0_control.sql", "2_landed.sql", "sources/pages.sql", "sources/records.sql", "4_map.sql", "3_homes.sql"]) {
      await db.run(readFileSync(`../db/${file}`, "utf8"));
    }
  });
  return instance;
}
