// Downloads the DuckDB extensions the SQL needs, and stops. Run once while packing the server up, so that starting it waits for none.
import { fileURLToPath } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import { script } from "./fetch.js";
import { withConnection } from "./runner.js";

process.chdir(fileURLToPath(new URL("../..", import.meta.url)));
const instance = await DuckDBInstance.create(":memory:");
await withConnection(instance, (db) => db.run(script("db/setup.sql")));
console.log("extensions ready");
