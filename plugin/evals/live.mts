// Does the server that people use still find homes? A few states each day, a different few the next, so that a site that
// changed is noticed within days and none is asked for much.   MCP_URL=https://... npx tsx evals/live.mts [state codes]
import { appendFileSync } from "node:fs";
import { connect, follow } from "../test/follow.mjs";
import { SEARCHES } from "../test/searches.mjs";

const EACH_DAY = 5, day = Math.floor(Date.now() / 864e5), picked = process.argv.slice(2).map((state) => state.toUpperCase());
const today = picked.length ? SEARCHES.filter(([state]) => picked.includes(state)) : Array.from({ length: EACH_DAY }, (_, i) => SEARCHES[(day * EACH_DAY + i) % SEARCHES.length]!);
const lines = ["| Search | Homes read | Fit | Read of what each site says it has |", "|---|---|---|---|"], wrong: string[] = [], client = await connect();
for (const [state, city, words, more] of today) {
  const name = `${city}, ${state}: ${words}`;
  try {
    const { last } = await follow(client, { city, state, ...more });
    const sites = last.coverage.sites.map((s) => `${s.name} ${s.read} of ${s.reported ?? "?"}${s.why_not ? ` (${s.why_not})` : ""}`);
    lines.push(`| ${name} | ${last.homes_in_area} | ${last.total_matches} | ${sites.join("; ")} |`);
    if (!last.total_matches) wrong.push(`${name} found nothing`);
    wrong.push(...last.coverage.looks_wrong.map((why) => `${name}: ${why}`));
    // Homes there, all pages read, and none of them understood: the site changed and its adapter did not.
    for (const s of last.coverage.sites) if (s.reported && !s.read && !/refused|could not be read/.test(s.why_not ?? "")) wrong.push(`${name}: ${s.name} says ${s.reported} homes and none was read`);
  } catch (error) { lines.push(`| ${name} | | | failed |`); wrong.push(`${name}: ${error}`); }
}
await client.close();
const text = [...lines, "", ...(wrong.length ? wrong.map((w) => `- ${w}`) : ["Every search found homes."])].join("\n");
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
if (wrong.length) process.exitCode = 1;
