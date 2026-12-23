// Runs the search of every state (searches.mts) and prints how much of what each site says it has was read, and the home
// records against the addresses on the map. Goes online, so it is not part of npm test. Start the server first (npm start), then:
//   npx tsx test/coverage.mts [state codes]
import { connect, follow } from "./follow.mjs";
import { SEARCHES } from "./searches.mjs";

const client = await connect();
const picked = process.argv.slice(2).map((code) => code.toUpperCase());
for (const [state, city, words, more] of SEARCHES) {
  if (picked.length && !picked.includes(state)) continue;
  try {
    const { last } = await follow(client, { city, state, ...more }), { sites, records, looks_wrong } = last.coverage;
    console.log(`${looks_wrong.length ? "WRONG " : last.coverage.partial ? "part  " : "all   "} ${state} ${city} | ${words} | match ${last.total_matches}`);
    for (const s of sites) console.log(`         ${s.name}, ${s.kind}: ${s.read} read of ${s.reported ?? "?"}${s.why_not ? ` (${s.why_not})` : ""}${s.leaves_out ? ` (not asked for ${s.leaves_out})` : ""}`);
    if (records) console.log(`         home records: ${records.read} read for ${records.expected ?? "?"} addresses${records.complete ? "" : " (some ZIP codes missing)"}`);
    for (const why of looks_wrong) console.log(`         ${why}`);
  } catch (error) { console.log(`FAIL   ${state} ${city} | ${words} | ${error}`); }
}
await client.close();
