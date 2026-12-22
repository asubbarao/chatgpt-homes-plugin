// Reads a day of the server's log lines and says what somebody should act on, as Markdown; nothing at all when all is well.
// The questions and limits are those of docs/evaluation/telemetry.md. Run: npx tsx evals/health.ts <log file>...
import { pathToFileURL } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import { reader, withConnection } from "../src/runner.js";

const LOG = `CREATE TEMP TABLE log AS FROM read_json($files, format = 'newline_delimited', ignore_errors = true, columns = {
  'event_name': 'VARCHAR', 'severity_text': 'VARCHAR', 'service.version': 'VARCHAR', 'duration_ms': 'DOUBLE', 'gen_ai.tool.name': 'VARCHAR',
  'outcome': 'VARCHAR', 'error.type': 'VARCHAR', 'homes.asked': 'VARCHAR[]', 'homes.total_matches': 'INTEGER', 'homes.still_loading': 'INTEGER',
  'source': 'VARCHAR', 'state': 'VARCHAR', 'refused': 'BOOLEAN', 'error': 'VARCHAR', 'step': 'VARCHAR', 'files': 'VARCHAR[]'})
WHERE event_name IS NOT NULL`;

// A share or a 95th percentile of fewer than 20 calls says nothing yet.
const FINDINGS = `
WITH calls AS (SELECT *, "gen_ai.tool.name" AS tool FROM log WHERE event_name = 'mcp.tool_call' AND outcome <> 'cancelled')
SELECT 1 AS rank, 'Our code broke in ' || tool AS finding, count(*) || ' times: ' || string_agg(DISTINCT "error.type", ', ') || ', version ' || string_agg(DISTINCT "service.version", ', ') AS seen, 'Write a failing test, then fix it' AS next
FROM calls WHERE outcome = 'exception' GROUP BY tool
UNION ALL SELECT 1, 'An error outside a tool: ' || event_name, count(*) || ' times' || coalesce(', at ' || string_agg(DISTINCT step, ', '), ''), 'Read the lines around it'
FROM log WHERE severity_text = 'ERROR' AND event_name <> 'mcp.tool_call' GROUP BY event_name
UNION ALL SELECT 2, 'ChatGPT keeps calling ' || tool || ' wrongly', round(100 * avg((outcome = 'tool_error')::INT)) || '% of ' || count(*) || ' calls', 'See which fields were used; fix the description'
FROM calls GROUP BY tool HAVING count(*) >= 20 AND avg((outcome = 'tool_error')::INT) > 0.05
UNION ALL SELECT 2, tool || ' is slow', '95 in 100 within ' || round(quantile_cont(duration_ms, 0.95)) || ' ms of ' || count(*) || ' calls', 'Run plugin/test/speed.mts'
FROM calls WHERE outcome = 'ok' AND tool <> 'homes_updates' GROUP BY tool
HAVING count(*) >= 20 AND quantile_cont(duration_ms, 0.95) > CASE tool WHEN 'search_homes' THEN 15000 WHEN 'query_places' THEN 10000 ELSE 500 END
UNION ALL SELECT 2, source || ' is failing', round(100 * avg((state = 'failed')::INT)) || '% of ' || count(*) || ' fetches: ' || coalesce(string_agg(DISTINCT error, ', '), 'no reason given'), 'Open its page: the site may have changed'
FROM log WHERE event_name = 'fetch.task' GROUP BY source HAVING count(*) >= 20 AND avg((state = 'failed')::INT) > 0.2
UNION ALL SELECT 2, source || ' refused us', count(*) || ' times', 'Leave it closed; do not work around it. Say so in the docs'
FROM log WHERE event_name = 'fetch.task' AND refused GROUP BY source
UNION ALL SELECT 2, 'Many searches find nothing', round(100 * avg(("homes.total_matches" = 0)::INT)) || '% of ' || count(*) || ' searches', 'Run the same kinds of search by hand'
FROM calls WHERE tool = 'search_homes' AND outcome = 'ok' AND coalesce("homes.still_loading", 0) = 0 HAVING count(*) >= 20 AND avg(("homes.total_matches" = 0)::INT) > 0.25
UNION ALL SELECT 2, 'The server restarts too often or slowly', count(*) || ' starts, the slowest ' || round(max(duration_ms)) || ' ms', 'Look for a crash or an out-of-memory stop'
FROM log WHERE event_name = 'server.start' HAVING count(*) > 20 OR max(duration_ms) > 10000
UNION ALL SELECT 3, 'A map source could not be downloaded', array_to_string(files, ', '), 'Find its new address in db/static/1_download.sh' FROM log WHERE event_name = 'map.source_down'
ORDER BY rank, finding`;

type Finding = { finding: string; seen: string; next: string };
export async function findings(files: string[]): Promise<Finding[]> {
  return withConnection(await DuckDBInstance.create(":memory:"), async (db) => {
    await db.run(LOG.replace("$files", `[${files.map((file) => `'${file.replaceAll("'", "''")}'`).join(", ")}]`));
    return reader(db)<Finding>(FINDINGS);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = await findings(process.argv.slice(2));
  if (found.length) console.log(["| What | Seen | First thing to do |", "|---|---|---|", ...found.map((f) => `| ${f.finding} | ${f.seen} | ${f.next} |`)].join("\n"));
}
