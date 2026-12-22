// Runs the search of every state (searches.mts) and prints the best home of each. Goes online, so it is not part of npm test.
// Start the server first (npm start), then:   npx tsx test/states.mts [state codes]
import { connect, follow } from "./follow.mjs";
import { SEARCHES } from "./searches.mjs";

const client = await connect();
const picked = process.argv.slice(2).map((code) => code.toUpperCase());
for (const [state, city, words, more] of SEARCHES) {
  if (picked.length && !picked.includes(state)) continue;
  try {
    const { last } = await follow(client, { city, state, ...more });
    const best = last.homes[0];
    console.log(`${last.total_matches ? "ok  " : "NONE"} ${state} ${city} | ${words} | in area ${last.homes_in_area}, match ${last.total_matches} | ${best ? `${best.address ?? "?"}, ${best.status}, ${best.price_usd ?? "-"}` : last.if_you_drop.map((d) => `without ${d.ask}: ${d.homes}`).join(", ")}${last.could_not_read.length ? ` | failed: ${last.could_not_read.join("; ")}` : ""}`);
  } catch (error) { console.log(`FAIL ${state} ${city} | ${words} | ${error}`); }
}
await client.close();
