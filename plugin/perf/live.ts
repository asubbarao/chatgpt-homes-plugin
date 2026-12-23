// How long the live server takes over what the README tells people to try: asked once, as whoever comes first, and once more. The
// homes come from the listing sites here, so the limits are a person's patience and not a query's.
//   MCP_URL=https://... npm run perf:live
import { appendFileSync } from "node:fs";
import { connect } from "../test/follow.mjs";
import { readme } from "./scenario.js";

const LIMITS: [string, number][] = [["first time", 10_000], ["second time", 3_000]];
const client = await connect(), rows: { prompt: string; time: string; ms: number; limit: number }[] = [];
for (const [prompt, name, args] of readme("..")) for (const [time, limit] of LIMITS) {
  const began = performance.now(), answer = await client.callTool({ name, arguments: args }, { timeout: 180_000 });
  if (answer.isError) throw new Error(`${prompt}: ${JSON.stringify(answer.content).slice(0, 500)}`);
  rows.push({ prompt, time, ms: Math.round(performance.now() - began), limit });
}
await client.close();
const text = ["| Prompt | Asked | Took | Limit |\n|---|---|---:|---:|", ...rows.map((r) => `| ${r.prompt} | ${r.time} | ${r.ms} ms | ${r.limit} ms |`)].join("\n"), over = rows.filter((r) => r.ms > r.limit);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
if (over.length) { console.log(`${over.length} slower than a person waits. The log lines search.plan, search.rank and fetch.task of that minute say which part took the time.`); process.exit(1); }
