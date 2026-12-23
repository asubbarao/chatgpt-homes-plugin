// npm run perf -- [sql] [data] [plans] [times] [map] [--write]
// Fails when a query is slow or built in a way that will be. sql: the rules of duckstack, asked of every query in db/. plans: what
// DuckDB's profiler says of every request behind every tool. data: that the homes all this is measured on are sound (perf/data.sql). times: how long tools and routes take. map: the steps that make the
// map and ChatGPT's tables. perf/budgets.json holds the limits: `all` is what anything new has to keep to, `known` what was worse when it was
// measured, which may only get better. --write lowers what got better and never raises a limit. --accept
// raises them to what was measured, which is a decision to live with it: say why in the pull request.
import { appendFileSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { answer } from "../evals/duckdb.js";
import { judgePlans, judgeSql, type Measure } from "./judge.js";
import { profileMap } from "./map.js";
import { scenario } from "./scenario.js";

type Budgets = Record<string, { all: number; room: number; unit: string; known: Record<string, number> }>;
const ROOT = "..", OUT = "dist/perf", FILE = "perf/budgets.json", PARTS = ["sql", "data", "plans", "times", "map"];
const ROUNDS = 2; // the better of two: whatever else the machine did in one of them is not the query's

const asked = process.argv.slice(2), written = asked.includes("--write"), accepted = asked.includes("--accept"), named = asked.filter((a) => !a.startsWith("--")), parts = named.length ? named : PARTS;
if (parts.some((part) => !PARTS.includes(part))) { console.error(`Parts: ${PARTS.join(", ")}`); process.exit(2); }
// The server's log lines are not what this is about.
const say = console.log;
console.log = () => {};
mkdirSync(OUT, { recursive: true });

const lint = () => judgeSql(globSync("{db/**/*.sql,plugin/perf/*.sql}", { cwd: ROOT }).sort().map((file) => ({ file, sql: readFileSync(`${ROOT}/${file}`, "utf8") })));

async function plans(): Promise<Measure[]> {
  const { profiles, unprofiled, missed } = await scenario(true, ROOT);
  if (unprofiled.length || missed.length) throw new Error(`no plan of: ${[...missed, ...unprofiled].join("\n")}`);
  return judgePlans(profiles);
}

async function times(): Promise<Measure[]> {
  const best = new Map<string, Measure>();
  const keep = (budget: string, subject: string, amount: number, step: string | null) => {
    const before = best.get(`${budget} ${subject}`);
    if (!before || amount < before.amount) best.set(`${budget} ${subject}`, { budget, subject, amount, step, seen: null });
  };
  for (let round = 0; round < ROUNDS; round++) {
    const { calls, steps, missed } = await scenario(false, ROOT);
    if (missed.length) throw new Error(`no tool and no step asks ${missed.join(", ")}: add it to perf/scenario.ts`);
    for (const { step, ms } of steps) keep("tool_ms", step, ms, null);
    for (const [path, all] of Map.groupBy(calls, (c) => c.path)) { const worst = all.reduce((a, b) => (b.ms > a.ms ? b : a)); keep("route_ms", path, worst.ms, worst.step); }
  }
  return [...best.values()];
}

function map(): Measure[] {
  const steps = ["4_build", "5_derive"].flatMap((step) => profileMap(ROOT, step).map(({ file, ...step }) => ({ ...step, statement: 0, held: 0, plan: JSON.parse(readFileSync(file, "utf8")) as { query: { total_time: number } } })));
  const measures = judgePlans(steps);
  return [...measures.map((m) => ({ ...m, budget: `map_${m.budget}` })), ...steps.map(({ path, step, plan }) => ({ budget: "map_ms", subject: path, amount: plan.query.total_time * 1000, step, seen: null }))];
}

// A budget met by homes that went missing, or came out twice, is not met.
const data = () => answer<Measure>(".output /dev/null\n.read plugin/perf/load.sql\n.read plugin/perf/data.sql\n.output\nFROM measures;", ROOT);

const run: Record<string, () => Measure[] | Promise<Measure[]>> = { sql: lint, data, plans, times, map };
const measures: Measure[] = [];
for (const part of parts) measures.push(...await run[part]!());

const budgets = JSON.parse(readFileSync(FILE, "utf8")) as Budgets, round = (n: number) => (n < 10 ? Math.ceil(n * 10) / 10 : Math.ceil(n));
const rows = measures.map((m) => { const b = budgets[m.budget]!; return { ...m, limit: Math.max(b.all, b.known[m.subject] ?? 0), unit: b.unit, room: b.room }; });
const over = rows.filter((r) => r.amount > r.limit).sort((a, b) => b.amount / Math.max(b.limit, 1) - a.amount / Math.max(a.limit, 1));

// A limit goes down to what was measured, with room for a slower machine, and goes away when the common one will do.
const limits = (raise: boolean) => {
  for (const { budget, subject, amount, room } of rows) {
    const { known, all, unit } = budgets[budget]!;
    // a time just over the common limit is given twice that limit: closer, it fails by the machine and not by the query
    const now = amount * room <= all ? 0 : Math.max(round(amount * room), unit === "ms" ? 2 * all : 0);
    if (now <= all) delete known[subject]; else if (raise ? amount > Math.max(all, known[subject] ?? 0) : now < (known[subject] ?? 0)) known[subject] = now;
  }
  // what is no longer there needs no limit
  for (const budget of new Set(rows.map((r) => r.budget))) for (const subject of Object.keys(budgets[budget]!.known)) if (!rows.some((r) => r.budget === budget && r.subject === subject)) delete budgets[budget]!.known[subject];
  for (const b of Object.values(budgets)) b.known = Object.fromEntries(Object.entries(b.known).sort(([a], [z]) => a.localeCompare(z)));
  return `${JSON.stringify(budgets, null, 2)}\n`;
};
if (written || accepted) writeFileSync(FILE, limits(accepted));

const shown = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US"));
const table = (some: typeof rows) => ["| What | Measured | Limit | Where |", "|---|---:|---:|---|", ...some.map((r) =>
  `| ${r.subject.replaceAll("|", "/")} | ${shown(r.amount)} ${r.unit} | ${shown(r.limit)} | ${(r.seen ?? r.step ?? "").replaceAll("\n", "; ").replaceAll("|", "/").slice(0, 300)} |`)].join("\n");
const report = [`## Speed: ${over.length ? `${over.length} over the limit` : `all ${rows.length} within their limits`}`, ...over.length ? [table(over)] : [],
  ...Object.entries(Object.groupBy(rows, (r) => r.budget)).map(([budget, some]) => `<details><summary>${budget}: the most first</summary>\n\n${table(some!.sort((a, b) => b.amount - a.amount).slice(0, 30))}\n</details>`)].join("\n\n");
writeFileSync(`${OUT}/report-${parts.join("-")}.md`, `${report}\n`);
writeFileSync(`${OUT}/measures-${parts.join("-")}.json`, JSON.stringify(rows));
// For .github/breaches.sh, which keeps one issue open for each.
writeFileSync(`${OUT}/breaches-${parts.join("-")}.json`, JSON.stringify(over.map((r) => ({ title: `Slow query: ${r.subject} (${r.budget})`, body: `${table([r])}\n\n\`cd plugin && npm run perf -- ${parts.join(" ")}\` shows it. The query is what has to change, not the limit in plugin/perf/budgets.json.` }))));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
say(report);
if (over.length) say(`\nEach of these is a query to rewrite, not a limit to raise. If it cannot be better, these are the limits that would hold:\n${limits(true).split("\n").filter((line) => over.some((r) => line.includes(JSON.stringify(r.subject)))).join("\n")}`);
process.exit(over.length && !accepted ? 1 : 0);
