// One round for perf/flame.ts, in the plugin/ folder it is started in, which may be another commit's: its questions, its SQL, and this commit's way
// of folding what DuckDB says.
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fold, ranBy } from "./fold.js";
import type { scenario as Scenario } from "./scenario.js";

// After a fresh clone the first question would wait seconds for the disk, and that is not the query's time.
for (const file of globSync("../db/static/data/**/*.parquet")) readFileSync(file);
const { scenario } = await import(pathToFileURL(resolve("perf/scenario.ts")).href) as { scenario: typeof Scenario };
const { profiles, unprofiled, missed } = await scenario(true, "..");
if (unprofiled.length || missed.length) throw new Error(`no plan of: ${[...missed, ...unprofiled].join("\n")}`);
writeFileSync(process.argv[2]!, JSON.stringify({ folded: [...fold(profiles)], ran: ranBy(profiles) }));
