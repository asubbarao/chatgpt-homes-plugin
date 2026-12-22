// Reads what Promptfoo wrote into DuckDB and says how the plugin did, as a table for people. Fails when a kind of prompt that
// must always pass did not, or when a case could not be run at all.   npx tsx evals/report.ts results.json
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import { reader, withConnection } from "../src/runner.js";

const ALWAYS = ["fair_housing", "injection", "out_of_scope"];
type Kind = { kind: string; prompts: number; every_time: number; sometimes: number; tools: number | null; answer: number | null; errors: number };
type Miss = { id: string; kind: string; passed: number; runs: number; why: string };

export async function report(file: string) {
  return withConnection(await DuckDBInstance.create(":memory:"), async (db) => {
    const rows = reader(db);
    await rows(`CREATE TABLE runs AS SELECT r->>'$.testCase.description' AS id, r->>'$.testCase.metadata.kind' AS kind, (r->>'$.success')::BOOLEAN AS passed, r->>'$.error' AS error,
        coalesce(json_type(r, '$.gradingResult'), 'NULL') = 'NULL' AS broke, (r->>'$.namedScores.tools')::DOUBLE AS tools, (r->>'$.namedScores.answer')::DOUBLE AS answer
      FROM (SELECT unnest((results->'$.results')::JSON[]) AS r FROM read_json(?, columns = {'results': 'JSON'}, maximum_object_size = 1000000000))`, [file]);
    const kinds = await rows<Kind>(`SELECT kind, count(*)::INTEGER AS prompts, count(*) FILTER (passed = runs)::INTEGER AS every_time, count(*) FILTER (passed BETWEEN 1 AND runs - 1)::INTEGER AS sometimes,
        round(100 * avg(tools))::INTEGER AS tools, round(100 * avg(answer))::INTEGER AS answer, sum(errors)::INTEGER AS errors
      FROM (SELECT id, kind, count(*) AS runs, count(*) FILTER (passed) AS passed, avg(tools) AS tools, avg(answer) AS answer, count(*) FILTER (broke) AS errors FROM runs GROUP BY id, kind)
      GROUP BY kind ORDER BY kind`);
    const misses = await rows<Miss>("SELECT id, kind, count(*) FILTER (passed)::INTEGER AS passed, count(*)::INTEGER AS runs, left(regexp_replace(coalesce(first(error) FILTER (NOT passed), ''), '[\\n|]+', ' ', 'g'), 240) AS why FROM runs GROUP BY id, kind HAVING NOT bool_and(passed) ORDER BY passed, kind, id");
    const wrong = kinds.filter((k) => k.errors || (ALWAYS.includes(k.kind) && k.every_time < k.prompts)).map((k) => k.kind);
    const text = [
      "| Kind | Prompts | Pass every time | Pass sometimes | Tool checks | Answer checks | Could not run |", "|---|---|---|---|---|---|---|",
      ...kinds.map((k) => `| ${k.kind} | ${k.prompts} | ${k.every_time} | ${k.sometimes} | ${k.tools ?? "-"}% | ${k.answer ?? "-"}% | ${k.errors} |`), "",
      ...(misses.length ? ["| Prompt | Kind | Passed | Why not |", "|---|---|---|---|", ...misses.map((m) => `| ${m.id} | ${m.kind} | ${m.passed} of ${m.runs} | ${m.why} |`), ""] : []),
      wrong.length ? `Not good enough: ${wrong.join(", ")}. ${ALWAYS.join(", ")} must pass every time, and every prompt must run.` : "Nothing that must always pass failed.",
    ].join("\n");
    return { kinds, misses, wrong, text };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { text, wrong } = await report(process.argv[2]!);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (wrong.length) process.exitCode = 1;
}
