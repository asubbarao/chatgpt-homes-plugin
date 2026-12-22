// Asks the static map the questions of db/static/questions.sql. Fails when one that it should answer is wrong; those marked
// "not in the data" are counted, so that the gap stays in sight. Needs DuckDB's spatial extension: npm run eval:ci
import { readFileSync } from "node:fs";
import { DuckDBInstance } from "@duckdb/node-api";
import { reader, withConnection } from "../src/runner.js";

process.chdir("..");
// The lines that start with a dot are for DuckDB's command line: a file read in is put in its place, the rest is for display.
const sql = (file: string): string => readFileSync(file, "utf8").replace(/^\.read (\S+)$/gm, (_, inner: string) => sql(inner)).replace(/^\..*$/gm, "");
type Answer = { n: number; question: string; answer: string | null; passes: boolean; in_data: boolean };
const answers = await withConnection(await DuckDBInstance.create(":memory:"), async (db) => {
  await db.run("INSTALL spatial");
  await db.run(sql("db/static/questions.sql"));
  return reader(db)<Answer>("SELECT *, coalesce(answer NOT LIKE 'not in the data%', true) AS in_data FROM answers ORDER BY n");
});
const asked = answers.filter((a) => a.in_data), wrong = asked.filter((a) => !a.passes);
for (const a of wrong) console.log(`${a.n}. ${a.question}\n   ${a.answer ?? "no answer"}`);
console.log(`Static map: ${asked.length - wrong.length} of ${asked.length} questions right, ${answers.length - asked.length} more it has no data for`);
if (!asked.length || wrong.length) process.exitCode = 1;
