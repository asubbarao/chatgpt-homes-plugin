// Turns DuckDB's profiles into a flame graph: every bit of time gets the list of what it was spent inside of, from the question ChatGPT asked down to
// the step of the SQL. Names say nothing that differs from run to run, such as a number of rows, so two graphs can be laid over each other.
import type { Profile } from "./profiler.js";
import { statements } from "./texts.js";

export type Folded = Map<string, number>; // the names, outermost first, with SEP between them: milliseconds
export type Source = { file: string; line: number; sql: string; said: string; sure?: boolean };
type Operator = { type?: string; timing?: number; extra_info?: Record<string, string | string[]>; children?: Operator[] };
type Plan = { query?: { total_time: number }; parser?: { total_time: number }; planner?: { total_time: number }; optimizer?: Record<string, number>; physical_planner?: { total_time: number }; operator?: Operator[] };
export const SEP = "\t", PLANNING = "Planning", RUNNING = "Running", REST = "Not broken down";
export const STEP = "step ", MAIN = "outside the named steps";

const WORDS: Record<string, string> = { PROJECTION: "Work out columns", FILTER: "Filter", WINDOW: "Rank or number rows", STREAMING_WINDOW: "Rank or number rows", HASH_GROUP_BY: "Group",
  PERFECT_HASH_GROUP_BY: "Group", UNGROUPED_AGGREGATE: "Group", ORDER_BY: "Sort", TOP_N: "Sort", UNNEST: "Unpack lists", CROSS_PRODUCT: "Pair every row with every row",
  NESTED_LOOP_JOIN: "Join by comparing pairs", BLOCKWISE_NL_JOIN: "Join by comparing pairs", PIECEWISE_MERGE_JOIN: "Join by comparing pairs", IE_JOIN: "Join by comparing pairs",
  COLUMN_DATA_SCAN: "Read a short list", CREATE_TABLE_AS: "Write rows", INSERT: "Write rows", UPDATE: "Write rows", DELETE_OPERATOR: "Write rows", MERGE_INTO: "Write rows",
  COPY_TO_FILE: "Write a file", BATCH_COPY_TO_FILE: "Write a file", CTE: "Keep a step's rows", RECURSIVE_CTE: "Keep a step's rows" };

// merged.main.homes_9 is the ninth list made since the start: which one says nothing
const table = (name: string) => name.replace(/^(memory\.)?(\w+\.)?main\./, "$2").replace(/_\d+$/, "");
function named(op: Operator, ctes: Map<string, string>): string {
  const type = op.type ?? "", info = op.extra_info ?? {}, text = (key: string) => String(info[key] ?? "");
  if (type.endsWith("CTE_SCAN")) return `Read ${STEP}${ctes.get(text("CTE Index")) ?? "of DuckDB's own"}`;
  if (type === "TABLE_SCAN") {
    // the map's files keep their names; any other is named by its folder, since a page's or a search's own name is made up anew each time
    const file = text("Filename(s)"), map = /db\/static\/data\/(us|\w+\/(\w+))/.exec(file), folder = /(\w+)(?:\/\w+=[^/]*)*\/[^/]*$/.exec(file)?.[1];
    return info.Table ? `Read ${table(text("Table"))}` : map ? `Read the map's files: ${map[2] ?? map[1]}` : folder ? `Read a file of ${folder}` : `Read ${text("Function").toLowerCase()}`;
  }
  if (type === "HASH_JOIN") return `Join on ${/^\W*([a-z]\w*)/i.exec(text("Conditions"))?.[1] ?? "a calculated key"}`;
  return WORDS[type] ?? type.toLowerCase().replaceAll("_", " ");
}

function operators(roots: Operator[], put: (inside: string[], seconds: number) => void) {
  const ctes = new Map<string, string>(), own = (name: string) => name.startsWith("__"); // DuckDB's, made where it takes a subquery apart
  const cte = (op: Operator) => { const name = op.extra_info?.["CTE Name"]; return typeof name === "string" ? name : undefined; };
  const learn = (op: Operator): void => { const name = cte(op); if (name && !own(name)) ctes.set(String(op.extra_info?.["Table Index"]), name); op.children?.forEach(learn); };
  roots.forEach(learn);
  // A CTE's first child is the step itself, and its second is all that comes after it, which is not inside it. A recursive
  // one has its start and what is repeated, both its own.
  const walk = (op: Operator, inside: string[]): void => {
    const name = cte(op), [first, ...after] = op.children ?? [];
    if (name === undefined || own(name)) { put([...inside.length ? inside : [MAIN], named(op, ctes)], op.timing ?? 0); op.children?.forEach((child) => walk(child, inside)); return; }
    const step = [...inside, `${STEP}${name}`];
    put([...step, named(op, ctes)], op.timing ?? 0);
    if (first) walk(first, step);
    after.forEach((child) => walk(child, op.type === "RECURSIVE_CTE" ? step : inside));
  };
  roots.forEach((op) => walk(op, []));
}

export function fold(profiles: Pick<Profile, "step" | "path" | "statement" | "sql" | "plan">[]): Folded {
  const folded: Folded = new Map(), several = new Set(profiles.filter((p) => p.statement > 0).map((p) => p.path));
  for (const { step, path, statement, sql, plan } of profiles) {
    const { query, parser, planner, optimizer, physical_planner, operator = [] } = plan as Plan;
    if (!query) continue; // a DROP or a SET has no profile
    const doing = sql.replaceAll(/_\d+\b/g, "").replaceAll(/\s+/g, " ").replace(/[^\w.' ].*$/, "").split(" ").slice(0, 6).join(" ");
    const at = [step, path, ...several.has(path) && !sql.startsWith("EXECUTE ") ? [`${statement + 1}. ${doing}`] : []];
    let told = 0;
    const put = (inside: string[], seconds: number) => {
      told += seconds;
      if (seconds > 0) { const key = [...at, ...inside].join(SEP); folded.set(key, (folded.get(key) ?? 0) + seconds * 1000); }
    };
    put([PLANNING, "Reading the text"], parser?.total_time ?? 0);
    put([PLANNING, "Names, types and macros"], planner?.total_time ?? 0);
    const { total_time: optimizing = 0, ...passes } = optimizer ?? {};
    for (const [pass, seconds] of Object.entries(passes)) put([PLANNING, "Looking for a better plan", pass.replaceAll("_", " ")], seconds);
    put([PLANNING, "Looking for a better plan"], Math.max(0, optimizing - Object.values(passes).reduce((a, b) => a + b, 0)));
    put([PLANNING, "Choosing how to run it"], physical_planner?.total_time ?? 0);
    operators(operator, (inside, seconds) => put([RUNNING, ...inside], seconds));
    put([REST], query.total_time - told); // with two processors at work the parts may come to more than the whole, and then nothing is left
  }
  return folded;
}

// The comment right above a statement, which says what it is for.
const above = (sql: string, at: number) => (/(?:^|\n)((?:--[^\n]*\n)+)$/.exec(sql.slice(0, at))?.[1] ?? "").replaceAll(/^-- ?/gm, "").replaceAll(/\s+/g, " ").trim();

// Where each route is written, and where a step that is not in the route itself comes from: the nearest macro or view the route calls that has it,
// by the route and the step. Many macros have a step of the same name, so what a request really ran (`ran`, by route) is followed before what its
// route could have run, and `sure` says whether there was only one to choose from.
export type Ran = Record<string, string[]>; // every name in the statements of a route, without their values
export const ranBy = (profiles: Pick<Profile, "path" | "sql">[]): Ran => Object.fromEntries([...Map.groupBy(profiles.filter((p) => !p.sql.startsWith("EXECUTE ")), (p) => p.path)]
  .map(([path, all]) => [path, [...new Set(all.flatMap((p) => p.sql.replaceAll(/'(?:[^']|'')*'/g, " ").match(/[a-z_]\w*/gi) ?? []))]]));
export function sources(files: { file: string; sql: string }[], folded: Folded, ran: Ran = {}): { routes: Record<string, Source>; steps: Record<string, Source> } {
  const prefixes = new Map(files.flatMap(({ sql }) => [...sql.matchAll(/CREATE OR REPLACE GROUP (\w+) WITH \(prefix='([^']+)'/g)].map(([, group, prefix]) => [group!, prefix!] as const)));
  const routes: Record<string, Source> = {}, steps: Record<string, Source> = {}, made = new Map<string, Source[]>();
  for (const { file, sql } of files) for (const { sql: text, at } of statements(sql)) {
    const source = { file, line: sql.slice(0, at).split("\n").length, sql: text, said: above(sql, at) }, [, path, group] = /^CREATE OR REPLACE ROUTE \w+ (?:POST|GET) '([^']+)'(?:\s+GROUP (\w+))?/.exec(text) ?? [];
    if (path) { routes[`${group ? prefixes.get(group) ?? "" : ""}${path}`] = source; continue; }
    const name = /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP\s+)?(?:MACRO|FUNCTION|VIEW|TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:\w+\.)?(\w+)/i.exec(text)?.[1];
    if (name) made.set(name, [...made.get(name) ?? [], source]);
  }
  const called = (names: string[]) => { // what is called, then what that calls
    const found = new Set(names.flatMap((name) => made.get(name) ?? []));
    for (const source of found) for (const [word] of source.sql.matchAll(/\w+/g)) for (const next of made.get(word) ?? []) found.add(next);
    return [...found];
  };
  for (const [path, inside] of Map.groupBy([...folded.keys()].map((key) => key.split(SEP)), ([, path]) => path!)) {
    const route = routes[path];
    if (!route) continue;
    const near = called(ran[path] ?? route.sql.match(/\w+/g) ?? []);
    for (const step of new Set(inside.flat().filter((name) => name.startsWith(STEP)))) {
      const begins = new RegExp(`\\b${step.slice(STEP.length).replaceAll(/\W/g, "\\$&")}\\s+AS\\s+(?:(?:NOT\\s+)?MATERIALIZED\\s+)?\\(`, "i"), from = near.filter((source) => begins.test(source.sql));
      if (from[0] && (ran[path] || !begins.test(route.sql))) steps[path + SEP + step] = { ...from[0], sure: from.length === 1 };
    }
  }
  return { routes, steps };
}

// The time inside each stretch of names, in every round.
export type Rounds = Folded[];
export type Bar = { key: string; after: number[]; before: number[] };
const mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / Math.max(all.length, 1);
export function bars(after: Rounds, before: Rounds, group: (names: string[]) => string[][]): Bar[] {
  const found = new Map<string, Bar>();
  for (const [side, rounds] of [["after", after], ["before", before]] as const) rounds.forEach((round, n) => {
    for (const [key, ms] of round) for (const names of group(key.split(SEP))) {
      const name = names.join(SEP), bar = found.get(name) ?? { key: name, after: after.map(() => 0), before: before.map(() => 0) };
      bar[side][n]! += ms;
      found.set(name, bar);
    }
  });
  return [...found.values()];
}
// Two commits may ask different questions. Only what both asked can be compared: a new question is not a slower one.
export function askedOfBoth(after: Rounds, before: Rounds): { after: Rounds; before: Rounds; left: string[] } {
  const asked = (rounds: Rounds) => new Set(rounds.flatMap((round) => [...round.keys()].map((key) => key.split(SEP)[0]!)));
  const [now, then] = [asked(after), asked(before)], both = new Set([...now].filter((question) => then.has(question)));
  const only = (rounds: Rounds) => rounds.map((round) => new Map([...round].filter(([key]) => both.has(key.split(SEP)[0]!))));
  return { after: only(after), before: only(before), left: [...new Set([...now, ...then])].filter((question) => !both.has(question)) };
}
// A change counts when every round of one side is above every round of the other, and by more than two rounds of the same code differ by chance.
export const changed = ({ after, before }: Bar) => {
  const by = mean(after) - mean(before), apart = Math.min(...after) > Math.max(...before) || Math.max(...after) < Math.min(...before);
  return before.length > 0 && apart && Math.abs(by) > Math.max(5, 0.1 * mean(before)) ? by : 0;
};

const ms = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US"));
const rows = (head: string[], some: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map((_, i) => (i ? "---:" : "---")).join("|")}|`, ...some.map((r) => `| ${r.map((c) => c.replaceAll("|", "/")).join(" | ")} |`)].join("\n");
// The same for a session, which reads tables better than bars.
export function report(after: Rounds, before: Rounds, about: string): string {
  const of = (group: (names: string[]) => string[][]) => bars(after, before, group).sort((a, b) => mean(b.after) - mean(a.after)), whole = of(() => [["all"]])[0], total = mean(whole?.after ?? []);
  const place = (key: string) => key.split(SEP).join(" > "), cells = (b: Bar) => [place(b.key), ms(mean(b.after)), `${Math.round(100 * mean(b.after) / total)}%`];
  const planning = new Map(of(([, path, ...rest]) => (rest.includes(PLANNING) ? [[path!]] : [])).map((b) => [b.key, mean(b.after)]));
  const there = (n: number) => (n ? ms(n) : "not there");
  // of a part and what is inside it, the innermost that has most of the change is told: the rest is the same change again
  const moved = (group: (names: string[]) => string[][]) => of(group).map((b) => ({ b, by: changed(b) })).filter(({ by }) => by)
    .filter(({ b, by }, _, all) => !all.some((inner) => inner.b.key.startsWith(b.key + SEP) && inner.by / by > 0.8)).sort((x, y) => Math.abs(y.by) - Math.abs(x.by)).slice(0, 12)
    .map(({ b, by }) => [place(b.key), there(mean(b.before)), there(mean(b.after)), `${by > 0 ? "+" : "-"}${ms(Math.abs(by))}`]);
  const changes = before.length && whole ? [`## What changed`, `In all ${ms(mean(whole.before))} ms before and ${ms(total)} ms after. ${changed(whole) ? "" : "In all that is no more than two rounds of the same code differ. "}Only what moved in every round, and by more than 5 ms and a tenth, is listed.`,
    ...[moved(([, path]) => [[path!]]), moved(([, path, ...rest]) => rest.map((_, n) => [path!, ...rest.slice(0, n + 1)]))].map((some, n) => (some.length ? rows([n ? "Part" : "Route", "Before, ms", "After, ms", "Change"], some) : `No ${n ? "part" : "route"} changed.`))] : [];
  return [`# Where the time goes`, about, ...changes, `## Routes`, rows(["Route", "ms", "Of all", "Planning"], of(([, path]) => [[path!]]).slice(0, 12).map((b) => [...cells(b), `${Math.round(100 * (planning.get(b.key) ?? 0) / mean(b.after))}%`])),
    `## The widest parts`, `Time spent in that very part, not in what is inside it.`, rows(["Part", "ms", "Of all"], of(([, ...rest]) => [rest]).slice(0, 15).map(cells))].join("\n\n") + "\n";
}

// What the page draws: names once, and each stretch as numbers into them. What is too thin to be drawn goes to whatever it is inside of.
export function drawn(after: Rounds, before: Rounds): { names: string[]; stacks: [number[], number[], number[]][] } {
  const THIN = 0.05, names: string[] = [], at = new Map<string, number>(), kept = new Map<string, Bar>();
  for (const bar of bars(after, before, (stack) => [stack])) {
    const stack = bar.key.split(SEP), key = Math.max(mean(bar.after), mean(bar.before)) < THIN && stack.length > 3 ? stack.slice(0, -1).join(SEP) : bar.key, into = kept.get(key);
    if (into) for (const side of ["after", "before"] as const) into[side] = into[side].map((n, i) => n + bar[side][i]!); else kept.set(key, { ...bar, key });
  }
  const id = (name: string) => { if (!at.has(name)) { at.set(name, names.length); names.push(name); } return at.get(name)!; };
  const short = (all: number[]) => all.map((n) => Math.round(n * 100) / 100);
  return { stacks: [...kept.values()].map((b) => [b.key.split(SEP).map(id), short(b.after), short(b.before)]), names };
}
