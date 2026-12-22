// An empty database with every table and macro that needs neither the network nor an extension.
import { DuckDBInstance } from "@duckdb/node-api";
import { readFileSync } from "node:fs";
import { withConnection } from "../src/runner.js";

// Whether pages of Apartment List, FSBO.com, Xome and Coldwell Banker can be read here.
export let webbed = false;

export async function database(realMap = false): Promise<DuckDBInstance> {
  const instance = await DuckDBInstance.create(":memory:");
  await withConnection(instance, async (db) => {
    await db.run("SET GLOBAL file_search_path = '..'"); // the lists that ship with the plugin are named from the repo folder
    // html_unescape comes with DuckDB's inet extension. Where that cannot be downloaded, the tests use a plain stand-in for the few entities their made-up pages have.
    await db.run("LOAD inet").catch(() => db.run(`CREATE MACRO html_unescape(s) AS replace(replace(replace(replace(replace(s, '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&')`));
    // The listing sites' pages are read with the webbed extension. Where it cannot be downloaded there is no stand-in for it: the
    // SQL still loads and finds nothing in such a page, and a test that reads one is left out (`webbed` below; GitHub's machines have it).
    webbed = await db.run("INSTALL webbed FROM community; LOAD webbed").then(() => true, () => false);
    if (!webbed) await db.run(`CREATE MACRO html_extract_text(html, xpath) AS []::VARCHAR[];
      CREATE MACRO xml_extract_elements(html, xpath) AS []::VARCHAR[]; CREATE MACRO parse_html(html) AS html`);
    for (const file of ["addresses.sql", "static/read.sql", "0_control.sql", "2_landed.sql", "sources/filters.sql", "sources/facts.sql",
      ...["apartmentlist", "rentable", "xome", "coldwellbanker", "fsbo"].map((site) => `sources/${site}.sql`), "sources/pages.sql", "sources/records.sql", "4_map.sql", "3_homes.sql", "5_coverage.sql", "6_areas.sql"]) {
      await db.run(readFileSync(`../db/${file}`, "utf8"));
    }
    // Tests place their own made-up school; the real map of the country is asked only where a test says so.
    if (!realMap) await db.run("CREATE OR REPLACE VIEW static_points AS FROM read_parquet('db/static/data/us/state=RI/*.parquet', hive_partitioning = true, hive_types = {'state': 'VARCHAR'}) WHERE false");
  });
  return instance;
}
