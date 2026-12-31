// Each review check is given a planted fault it must point at, and the sound version of the same thing it must leave alone.
import { expect, test } from "vitest";
import { branch, fresh, madeUp, onlyMoved, type Check, type Lead } from "../review/lib.js";
import { STACK, chosen_stack, direct_duckdb, stack_taken_out } from "../review/checks/architecture.js";
import * as correctness from "../review/checks/correctness.js";
import { offer, offerLeads } from "../review/checks/plugin.js";
import * as security from "../review/checks/security.js";
import * as sql from "../review/checks/sql.js";
import { BLOCK, RULES, checks as sqlRules, code, judge, skill } from "../review/checks/sql_rules.js";
import { answer } from "../review/sql_hook.js";
import { SKILL } from "../review/sql_skill.js";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as typescript from "../review/checks/typescript.js";
import * as limits from "../review/checks/limits.js";
import { WIDTH, format, sqlFiles, words } from "../review/format_sql.js";
import { format as formatTs, meaning, tsFiles } from "../review/format_ts.js";

const SRC = "plugin/src/x.ts", DB = "db/x.sql";
const key = `ghp_${"a1".repeat(12)}`; // put together here so that no scanner takes it for a real one
test.each<[string, Check, string, string, string]>([
  ["gates_weakened", correctness.gates_weakened, "plugin/test/x.test.ts", 'test.skip("a", () => {});', 'test("a", () => {});'],
  ["swallowed_errors", correctness.swallowed_errors, SRC, "try { a(); } catch { return; }", "try { a(); } catch (error) { console.error(error); }"],
  ["secrets", security.secrets, SRC, `const a = "${key}";`, "const token = process.env.MODAL_TOKEN_SECRET;"],
  ["code_from_text", security.code_from_text, "plugin/web/x.ts", "node.innerHTML = home.name;", "const m = /a/.exec(home.name); node.textContent = home.name;"],
  ["sql_from_text", security.sql_from_text, SRC, "db.run(`SELECT * FROM homes WHERE city = '${city}'`);", "db.run(`SELECT * FROM read_parquet(${literal(file)}) WHERE city = ?`, [city]);"],
  ["commands_in_sql", security.commands_in_sql, DB, "FROM read_blob(concat('curl ', p_url, ' |'))", "-- curl is not used here"],
  ["null_in_not_in", sql.null_in_not_in, DB, "SELECT 1 WHERE a NOT IN (SELECT b FROM t)", "SELECT 1 WHERE NOT EXISTS (FROM t WHERE b = a)"],
  ["unstable_picks", sql.unstable_picks, DB, "SELECT any_value(name), first(photo) FROM t", "SELECT min(name), first(photo ORDER BY id) FROM t"],
  ["unstable_picks", sql.unstable_picks, DB, "SELECT mode(year_built) FROM t", "SELECT mode(year_built ORDER BY year_built) FROM t"],
  ["or_in_queries", sql.or_in_queries, DB, "SELECT zip_code FROM areas WHERE list_contains(tags, 'near_beach') OR list_contains(tags, 'near_lake')", "CREATE OR REPLACE VIEW v AS SELECT zip_code FROM areas WHERE list_has_any(tags, ['near_beach', 'near_lake']) AND state <> 'OR'"],
  ["direct_duckdb", direct_duckdb, SRC, 'import { DuckDBInstance } from "@duckdb/node-api";', 'const rows = await quack.rows("/map/tags");'],
  ["casts", typescript.casts, SRC, "const a = { types: [h.type] as Kinds };", 'const a = ["x"] as const;'],
  ["long_files", typescript.long_files, SRC, "a();\n".repeat(1001), "a();\n".repeat(900)],
  ["wide_lines", limits.wide_lines, SRC, `const a = "${"x".repeat(WIDTH)}";`, `const a = "${"x".repeat(WIDTH - 13)}";`],
  ["wide_lines", limits.wide_lines, "plugin/web/x.ts", `const a = "${"x".repeat(WIDTH)}";`, "const a = 1;"],
  ["wide_lines", limits.wide_lines, DB, `SELECT a AS ${"x".repeat(WIDTH)} FROM t;`, "SELECT a FROM t;"],
  ["sql_over_limit", limits.sql_over_limit, DB, "CREATE MACRO g(a) AS regexp_matches(a, 'b');", "CREATE MACRO g(a) AS a + 1;"],
])("%s points at the fault and not at the sound version", async (_, check, path, bad, good) => {
  expect(await check(madeUp({ [path]: bad }))).not.toEqual([]);
  expect(await check(madeUp({ [path]: good }))).toEqual([]);
});

test("code that changes without a test, a golden row or a limit is pointed at", async () => {
  expect(await correctness.untested_change(madeUp({ "plugin/src/x.ts": "a();", "db/x.sql": "SELECT 1;" }))).toHaveLength(1);
  for (const proof of ["plugin/test/x.test.ts", "evals/golden/prompts.jsonl", "plugin/perf/budgets.json"]) expect(await correctness.untested_change(madeUp({ "plugin/src/x.ts": "a();", [proof]: "{}" }))).toEqual([]);
  expect(await correctness.untested_change(madeUp({ "docs/x.md": "a", "deploy/x.sh": "a" }))).toEqual([]);
  expect(await correctness.untested_change(madeUp({ "plugin/src/x.ts": "" }, { "plugin/src/x.ts": ["a();"] }))).toHaveLength(1); // taken out
  expect(await correctness.untested_change(madeUp({ "db/x.sql": "-- a note" }))).toEqual([]);
  expect(await correctness.untested_change(madeUp({ "plugin/src/x.ts": "a();", "plugin/evals/x.ts": "// a note" }))).toHaveLength(1);
});

// A file may be as bad as perf/budgets.json says it was when it was measured, and no worse. A line the branch did not write is not its to answer for.
test("a file of SQL at its limit may be changed, one more pattern is pointed at, and a wide line that stood there before is left alone", async () => {
  const XOME = "db/sources/xome.sql", known = (JSON.parse(readFileSync("perf/budgets.json", "utf8")) as { sql: { known: Record<string, number> } }).sql.known[`${XOME}: regex`]!;
  const patterns = (n: number) => Array.from({ length: n }, (_, i) => `CREATE MACRO g${i}(a) AS regexp_matches(a, 'b');`).join("\n");
  expect(known).toBeGreaterThan(0);
  expect(await limits.sql_over_limit(madeUp({ [XOME]: patterns(known) }))).toEqual([]);
  expect((await limits.sql_over_limit(madeUp({ [XOME]: patterns(known + 1) }))).map((l) => l.text)).toEqual([`regex: ${known + 1}, and ${known} is the limit`]);
  expect(await limits.sql_over_limit(madeUp({ "plugin/src/x.ts": "regexp_matches(a, 'b')", "docs/x.sql": patterns(1) }))).toEqual([]);
  const old = { path: SRC, text: `const a = "${"x".repeat(WIDTH)}";\nconst b = 1;`, added: new Set([2]), removed: [] };
  expect(await limits.wide_lines({ ...madeUp({}), files: [old] })).toEqual([]);
});

// Found by the reader of the two checks above. A wide line is wide whoever wrote it first and whatever it says of itself; a file from which
// lines were only taken can be worse for it; and a path may hold a colon.
test("a wide line stops a merge though it was only indented or says review: allow, and SQL that only lost lines is counted too", async () => {
  const wide = `    const a = "${"x".repeat(WIDTH)}"; // review: allow it is a long word`, scope = madeUp({ [SRC]: wide }, { [SRC]: [wide.trim()] });
  const leads = await limits.wide_lines(scope);
  expect(leads).toHaveLength(1);
  expect(fresh("wide_lines", leads, scope)).toHaveLength(1);
  expect(fresh("casts", leads, scope)).toEqual([]); // any other check leaves a moved line and an allowed one alone
  const lost = { path: DB, text: "SELECT a FROM t LIMIT 1;", added: new Set<number>(), removed: ["ORDER BY a"] };
  expect((await limits.sql_over_limit({ ...madeUp({}), files: [lost] })).map((l) => l.text)).toEqual(["LIMIT 1 unordered: 1, and 0 is the limit"]);
  expect(await limits.sql_over_limit({ ...madeUp({}), files: [{ ...lost, text: "" }] })).toEqual([]); // the file is gone
  expect((await limits.sql_over_limit(madeUp({ "db/a: b.sql": "CREATE MACRO g(a) AS regexp_matches(a, 'b');" }))).map((l) => `${l.file} | ${l.text}`)).toEqual(["db/a: b.sql | regex: 1, and 0 is the limit"]);
  const duckdb = process.env.DUCKDB;
  process.env.DUCKDB = "/no/such/duckdb";
  try { expect((await limits.sql_over_limit(madeUp({ [DB]: "SELECT a FROM t;" }))).map((l) => l.text)).toEqual(["NOT RUN: DuckDB is not here (DUCKDB names one)"]); }
  finally { if (duckdb === undefined) delete process.env.DUCKDB; else process.env.DUCKDB = duckdb; }
});

test("gates_weakened sees an assertion that was taken out", async () => {
  expect(await correctness.gates_weakened(madeUp({ "plugin/test/x.test.ts": "" }, { "plugin/test/x.test.ts": ["  expect(total).toBe(3);"] }))).toHaveLength(1);
});

test("a test that leaves the queue of known faults keeps its name and its words, or says why not", async () => {
  const QUEUE = "plugin/test/findings.test.ts", HOW = "const open = process.env.FINDINGS ? test : test.fails;\n", HOLDS = '  expect(placeIn("Port Washington")).not.toMatchObject({ city: "Port" });';
  const written = (as: string, ...body: string[]) => [`${as}("a town is not cut in two", () => {`, ...body, "});"].join("\n"), before = HOW + written("open", "  const most = 1000;", HOLDS);
  const said = async (queue: string, elsewhere = "") => (await correctness.queue_weakened(madeUp({ [QUEUE]: queue, "plugin/test/plugin.test.ts": elsewhere }, {}, { [QUEUE]: before }))).length;
  const SAME = ["  const most = 1000;", HOLDS], LESS = '  expect(placeIn("Port Washington")).toBeDefined();', WHY = "// review: allow a town is not cut in two: the new one asks it of nine towns\n";
  for (const sound of [[before], [HOW + written("test", ...SAME)], [HOW, written("test", ...SAME)], [HOW, written("test", "  // mended in db/3_homes.sql", ...SAME)], [HOW, WHY + written("test", LESS)],
    [WHY + HOW + written("open", LESS)]]) expect(await said(...sound as [string, string?]), sound.join("\n")).toBe(0);
  for (const weak of [[HOW + written("test", LESS)], [HOW, written("test", LESS)], [HOW + written("open", LESS)], [HOW], [HOW + written("test", "  return;", ...SAME)],
    [HOW + written("test", "  const most = 9000;", HOLDS)], [HOW + written("test", "/*", ...SAME, "*/", LESS)], [HOW + written("test.skip", ...SAME)], [HOW, written("open", ...SAME)],
    [`const open = test.skip;\n${written("open", ...SAME)}`]]) expect(await said(...weak as [string, string?]), weak.join("\n")).toBe(1);
  expect(await correctness.queue_weakened(madeUp({ [QUEUE]: before }))).toEqual([]); // no queue before
  // Tests of one line, one below the other: each ends where the next begins.
  const short = (one: string, two: string) => `${HOW}${one}("a is 1", () => expect(a).toBe(1));\n${two}("b is 2", () => expect(b).toBe(2));\n`, was = { [QUEUE]: short("open", "open") };
  const left = async (queue: string) => (await correctness.queue_weakened(madeUp({ [QUEUE]: queue }, {}, was))).map((l) => l.text);
  expect(await left(short("test", "open"))).toEqual([]);
  expect(await left(short("open", "test").replace("(b).toBe(2)", "(b).toBeDefined()"))).toEqual(["b is 2"]);
  expect(await left(HOW)).toEqual(["a is 1", "b is 2"]);
});

test("a chosen piece counts as used only where the product calls it, and is noticed when it goes", async () => {
  const used = "CREATE OR REPLACE ROUTE a GET '/a' AS SELECT 1;";
  const missing = async (texts: Record<string, string>) => (await chosen_stack(madeUp(texts))).map((l) => l.text.split(":")[0]);
  expect(await missing({ "db/routes.sql": used })).toEqual(STACK.map((s) => s.name).filter((name) => name !== "quackapi"));
  for (const texts of [{ "db/setup.sql": "INSTALL quackapi FROM community; LOAD quackapi;  -- quackapi_selfdispatch(" }, { "db/crawl/web.sql": "SELECT quackapi_selfdispatch(a)" }, { "db/a.sql": `-- ${used}` }] as Record<string, string>[])
    expect(await missing(texts)).toContain("quackapi");
  expect(await stack_taken_out(madeUp({ "db/routes.sql": "SELECT 1;" }, { "db/routes.sql": [used] }))).toHaveLength(1);
  expect(await stack_taken_out(madeUp({ "db/routes.sql": used }, { "db/routes.sql": [used] }))).toEqual([]);
});

test("unreached names the macros and extensions the server never gets to, through any number of steps", () => {
  const scope = madeUp({
    "db/serve_homes.sql": ".read db/setup.sql\n.read db/a.sql\n.read db/routes/homes.sql",
    "db/serve_sql.sql": ".read db/static/ask.sql",
    "db/static/ask.sql": "CREATE OR REPLACE VIEW for_chatgpt AS FROM 'a.parquet';",
    "db/routes/homes.sql": "CREATE OR REPLACE ROUTE homes GET '/homes' AS FROM by_a_route();",
    "db/setup.sql": "INSTALL used FROM community; LOAD used;  -- fetch_it('curl ... |')\nINSTALL idle FROM community; LOAD idle;  -- parse_it",
    "db/a.sql": "-- outer_one uses inner_one\nCREATE OR REPLACE MACRO inner_one(a) AS fetch_it(a);\nCREATE OR REPLACE MACRO outer_one(a) AS TABLE SELECT inner_one(a);  -- note; more\nCREATE OR REPLACE MACRO left_over(a) AS parse_it(a);\nCREATE OR REPLACE MACRO by_a_route() AS TABLE SELECT 1;",
  });
  expect(sql.unreached(scope, "rows('FROM outer_one(?)')").map((l) => [l.text, l.line])).toEqual([["left_over", 4], ["idle", 2]]);
});

test("a query that matches by pattern or reads a file whole is pointed at, a comment is not", async () => {
  const scope = madeUp({ "db/a.sql": "-- LIKE 'x%' and read_text('f')\nSELECT 1 FROM read_text('f');\nSELECT 1 WHERE a LIKE 'x%';" });
  expect([await sql.words_by_pattern(scope), await sql.whole_files(scope)].map((leads) => leads.map((l) => l.line))).toEqual([[3], [2]]);
});

test("offerLeads points at what the model is not told, and passes over tools only the view calls", () => {
  const status = { "openai/toolInvocation/invoking": "Looking", "openai/toolInvocation/invoked": "Found" };
  const described = { properties: { city: { description: "City" } } };
  const texts = offerLeads({ instructions: "i", tools: [
    { name: "sound", inputSchema: described, annotations: { openWorldHint: true }, _meta: status },
    { name: "vague", inputSchema: { properties: { where: { description: "Where", properties: { zip: {} } }, all: { description: "All", items: { properties: { sort_of: {} } } } } }, annotations: { openWorldHint: false }, _meta: { ...status, "openai/toolInvocation/invoked": "x".repeat(65) } },
    { name: "hidden", inputSchema: { properties: { a: {} } }, _meta: { ui: { visibility: ["app"] } } },
  ] }).map((l) => l.text);
  expect(texts).toEqual(["vague: where.zip, all[].sort_of", "vague: invoked", "vague says openWorldHint: false", "i"]);
});

test("an input explained in one tool is explained in its copies, and so is the other end of a range; one that takes something else is not", () => {
  const said = { properties: { limit: { type: "integer", maximum: 12, description: "Areas." }, search: { description: "S", properties: { zip: { type: "string", description: "A ZIP code." }, most: { type: "number", description: "Most." },
    max_size: { type: "number", description: "Size." }, when: { anyOf: [{ type: "string" }], description: "When." } } } } };
  const copy = { properties: { limit: { type: "integer", maximum: 25 }, search: { description: "S", properties: { zip: { type: "string" }, most: { type: "string" }, other: { type: "string" }, min_size: { type: "number" }, min_age: { type: "number" },
    latitude: { type: "number" }, when: { enum: ["now"] }, shown: { type: "string" } } } } };
  const view = { name: "view", inputSchema: { properties: { shown: { type: "string", description: "Only the view reads this." } } }, _meta: { ui: { visibility: ["app"] } } };
  const texts = offerLeads({ instructions: "i", tools: [{ name: "first", inputSchema: said }, { name: "second", inputSchema: copy }, view] }).map((l) => l.text).filter((text) => text.startsWith("second: limit"));
  expect(texts).toEqual(["second: limit, search.most, search.other, search.min_age, search.when, search.shown"]);
});

test("every input of every tool ChatGPT may call says what it means", async () => {
  expect((await offer(branch("HEAD"))).filter((lead) => lead.ask.startsWith("B2.4")).map((lead) => lead.text)).toEqual([]);
});

test("what the routes use is not taken for left over", () => {
  const { paths, read } = branch("HEAD");
  const left = (sql.unreached_sql({ files: [], paths, read, was: () => "" }) as Lead[]).map((l) => l.text);
  for (const used of ["web_fetch", "tasks_to_start", "rentable_homes", "key_unit"]) expect(left).not.toContain(used);
});

test("a line of SQL that is too long is broken where it reads best, and nothing but the breaks changes", () => {
  const long = `SELECT ${Array.from({ length: 12 }, (_, i) => `column_${i} AS c${i}`).join(", ")} FROM some_table WHERE a = 'x  y' AND b BETWEEN 1 AND 2;  -- ${"why ".repeat(30)}`;
  const now = format(`${long}\nSELECT 1;\n`);
  expect(now.split("\n").every((line) => line.length <= WIDTH)).toBe(true);
  expect(words(now)).toEqual(words(long + "\nSELECT 1;"));
  expect(format(now)).toBe(now);
  expect(words("SELECT 'ab'")).toEqual(words("SELECT 'a'\n  'b'"));
  expect(words("SELECT 'a b'")).not.toEqual(words("SELECT 'a  b'"));
});

test("a line that was only moved, indented again or broken in two is not taken for one the branch wrote; a part of one on its own is", () => {
  const was = ['  const text = `one of several values is IN (...). Never write OR. Select zip_code when homes are wanted next`, n = rows.map((r) => r.name)[0];', "}", "  read_text(f);  -- review: allow one small file"];
  const now = ["x", "  const text = `one of several values is IN (...). Never write OR. ` +", "    `Select zip_code when homes are wanted next`,", "    n = rows.map((r) => r.name)[0];", "    }", "Never write OR.", "read_text(f);"];
  expect([2, 3, 4, 5].map((at) => onlyMoved(now[at - 1]!, was, now, at))).toEqual([true, true, true, true]);
  // copied out of a line that was taken out, or left without the comment that allowed it
  expect([6, 7].map((at) => onlyMoved(now[at - 1]!, was, now, at))).toEqual([false, false]);
  expect(onlyMoved("const text = `one of several values is IN (...). Write OR.`;", was, ["const text = `one of several values is IN (...). Write OR.`;"], 1)).toBe(false);
});

test("a line of TypeScript that is too long is broken, a text in two parts with a + between, and the program stays the same", () => {
  const call = `export const total = (list: number[]) => list.filter((n) => n > 0).map((n) => n * 2).reduce((a, b) => a + b, 0) + ${Array.from({ length: 14 }, (_, i) => `list[${i}]!`).join(" + ")};`;
  const text = `export const said = (n: number) => \`${"word ".repeat(30)}\${n > 1 ? "many" : "one"} ${"more ".repeat(12)}\`.length;  // ${"why ".repeat(20)}`;
  const now = formatTs(`${call}\n${text}\nexport const short = 1;\n`);
  expect(now.split("\n").filter((line) => line.length > WIDTH)).toEqual([]);
  expect(meaning(now)).toBe(meaning(`${call}\n${text}\nexport const short = 1;\n`));
  expect(now).toContain("export const short = 1;\n");
  expect(formatTs(now)).toBe(now);
  const plain = `export const words = "${"word ".repeat(40)}";\n`;
  expect(formatTs(plain)).toContain('word " +\n  "word');
  expect(meaning(formatTs(plain))).toBe(meaning(plain));
  // .length belongs to the whole text: parting it would count only the last part, so the line is left for a person
  const bound = `export const n = "${"word ".repeat(40)}".length;\n`;
  expect(formatTs(bound)).toBe(bound);
});

test("no line of the plugin's TypeScript is over the width: npm run format breaks them", () => {
  expect(tsFiles().flatMap(([path, ts]) => ts.split("\n").map((line, i) => (line.length > WIDTH ? `${path}:${i + 1}` : "")).filter(Boolean))).toEqual([]);
});

test("no line of the repository's SQL is over the width: npm run format breaks them", () => {
  const found = sqlFiles().flatMap(([path, text]) => text.split("\n").flatMap((line, i) => (line.length > WIDTH ? [`${path}:${i + 1}`] : [])));
  expect(found).toEqual([]);
});

// One planted fault and its sound version for every SQL rule that checks itself (review/sql_rules.json). The sound version often holds the
// same words in a comment or between quotes, where they are not SQL.
const PLANTED: Record<string, [string, string]> = {
  cte_names: ["WITH t AS (SELECT 1) FROM t", "WITH homes_in_the_tile AS (SELECT 1) FROM homes_in_the_tile"],
  star_count: ["SELECT count() FROM homes", "SELECT count(home_id), 'count(*)' FROM homes  -- not count(*)"],
  limit_one: ["SELECT name FROM places\nLIMIT 1", "SELECT name FROM places\nORDER BY miles,\n\n\n\n name\nLIMIT\n1;\nSELECT 1 LIMIT 10"],
  row_number_pick: ["FROM homes QUALIFY row_number() OVER (PARTITION BY zip_code ORDER BY price) = 1", "SELECT arg_min(home_id, price) FROM homes GROUP BY zip_code"],
  join_shape: ["SELECT 1 FROM homes h, areas a WHERE h.zip_code = a.zip_code", "SELECT a IS DISTINCT  FROM b, extract(year FROM built), c FROM homes JOIN areas USING (zip_code)"],
  scalar_subquery: ["SELECT name, (SELECT max(price) FROM homes) AS top FROM areas", "WITH top AS (SELECT max(price) AS top FROM homes) SELECT 1 WHERE zip_code IN (SELECT zip_code FROM asked)"],
  recursive_cte: ["WITH RECURSIVE linked AS (SELECT 1) FROM linked", "WITH linked AS (SELECT 1) FROM linked  -- once WITH RECURSIVE"],
  case_pivot: ["SELECT max(CASE WHEN kind = 'school' THEN miles END) AS school FROM near", "PIVOT near ON kind USING min(miles)"],
  values_rows: ["SELECT * FROM (VALUES (1), (2)) AS t(n)", "SELECT unnest([{'n': 1}, {'n': 2}], recursive := true), 'VALUES (1)' AS said"],
  split_surgery: ["SELECT split_part(home_id, '#', 1) FROM homes", "SELECT parse_filename(path) FROM files"],
  materialized_reason: ["WITH asked AS MATERIALIZED (FROM areas_asked(p_areas)) FROM asked", "-- else the planner scans every place: 15 s against 0.6 s\nWITH asked AS MATERIALIZED (FROM areas_asked(p_areas)) FROM asked"],
  temp_objects: ["CREATE OR REPLACE TEMP TABLE found AS SELECT 1;\nDROP TABLE found;", "CREATE OR REPLACE TABLE found AS SELECT 1;"],
  update_delete: ["DELETE FROM fetch_tasks WHERE state = 'done';", "INSERT OR REPLACE INTO fetch_tasks BY NAME SELECT * FROM due;"],
  variables: ["SELECT getvariable('closed');", "SELECT closed FROM settings;"],
  query_text: ["FROM query('SELECT 1')", "FROM query_table($name)"],
  new_macro: ["CREATE OR REPLACE MACRO twice(a) AS a * 2;", "CREATE OR REPLACE VIEW twice AS SELECT a * 2 FROM t;"],
  recursive_glob: ["FROM read_text('data/**/*.json')", "FROM read_json('data/landed/*.json')  -- not read_text('data/**')"],
  regex_on_data: ["SELECT regexp_extract(home_id, '^[0-9]+') FROM homes", "SELECT string_split(home_id, '#') AS parts FROM homes"],
  json_by_hand: ["SELECT key FROM json_each(body)", "FROM read_json('a.json', union_by_name := true)"],
  json_ladder: ["SELECT json_extract_string(body, '$.a.b.c') FROM pages", "SELECT body.a.b.c FROM read_json('pages.json')"],
  text_building: ["SELECT format('SELECT * FROM {}', name), chr(39)", "SELECT concat('FROM ', quote_literal(name)), format('{:.1f}', miles), format('{} homes in {}', n, city), string_agg(line, chr(10))"],
};
test.each(Object.entries(sqlRules))("SQL rule %s points at the fault and not at the sound version", (id, check) => {
  const [bad, good] = PLANTED[id] ?? ["", ""];
  expect(check(madeUp({ [DB]: bad }))).not.toEqual([]);
  expect(Object.values(sqlRules).flatMap((every) => every(madeUp({ [DB]: good }))).filter((l) => l.ask.startsWith(`${id}:`))).toEqual([]);
});

test("a rule holds only where its row says: a build step may keep a temp table and a variable, a site adapter may read a page with regex", () => {
  const build = "CREATE OR REPLACE TEMP TABLE found AS SELECT getvariable('label');";
  expect(judge("db/static/4_build.sql", build).map((hit) => hit.id)).toEqual([]);
  expect(judge("db/routes/homes.sql", build).map((hit) => hit.id).sort()).toEqual(["temp_objects", "variables"]);
  expect(judge("db/sources/xome.sql", "SELECT regexp_extract(body, 'price: ([0-9]+)') FROM pages")).toEqual([]);
  expect(judge("db/static/check.sql", "SELECT count(*) FROM static_points")).toEqual([]);
  for (const path of ["db/x.sql", "loop/x.sql"]) expect(judge(path, "SELECT count(*) FROM homes, areas").map((hit) => hit.id).sort()).toEqual(["join_shape", "star_count"]); // the loop's own SQL is held to them too
});

test("a comment or a text is not SQL, whatever line it ends on, and the lines keep their numbers", () => {
  const sql = "SELECT 'it''s -- not a comment', a /* count(*)\n VALUES (1) */ FROM t  -- WITH RECURSIVE\nWHERE b = 'x\ny' AND count(*) > 1";
  expect(code(sql)).toHaveLength(4);
  expect(judge(DB, sql).map((hit) => [hit.id, hit.line])).toEqual([["star_count", 4]]);
  expect(code("SELECT 'a%s'", true)[0]).toBe("SELECT 'a%s'");
});

test("the third MATERIALIZED step of one statement is at fault even with a reason, two on a line count as two, and a note without a number is no reason", () => {
  const step = (name: string) => `${name} AS MATERIALIZED (SELECT 1),  -- measured: 3 s against 0.2 s`;
  expect(judge(DB, `WITH ${step("a_step")}\n${step("b_step")}\n${step("c_step")}\nlast AS (SELECT 1) FROM last; WITH ${step("d_step")}`).map((hit) => hit.line)).toEqual([3]);
  expect(judge(DB, "WITH a_s AS MATERIALIZED (SELECT 1), b_s AS MATERIALIZED (SELECT 1), c_s AS MATERIALIZED (SELECT 1) FROM c_s  -- 3 s against 1 s").map((hit) => hit.id)).toEqual(["materialized_reason"]);
  expect(judge(DB, "-- TODO\nWITH a_s AS MATERIALIZED (SELECT 'a--b 2') FROM a_s")).toHaveLength(1);
});

test("a LIMIT 1 is ordered by its own query's ORDER BY, not by a window's or an outer query's", () => {
  expect(judge(DB, "SELECT row_number() OVER (ORDER BY a) FROM t LIMIT 1").map((hit) => hit.id)).toEqual(["limit_one"]);
  expect(judge(DB, "SELECT (FROM t LIMIT 1) FROM u ORDER BY a").map((hit) => hit.id)).toContain("limit_one");
  expect(judge(DB, "FROM t ORDER BY (SELECT 1), a LIMIT 1").filter((hit) => hit.id === "limit_one")).toEqual([]);
});

test("what stands between dollar quotes is a text: an apostrophe in it changes nothing after, and its words are not SQL", () => {
  expect(judge(DB, "SELECT $$it's$$ AS a, count(*) FROM t;\nSELECT 'x', count(*) FROM u;").map((hit) => [hit.id, hit.line])).toEqual([["star_count", 1], ["star_count", 2]]);
  expect(judge(DB, "SELECT $t$no VALUES (1) here -- nor WITH RECURSIVE$t$, $body.doors AS doors, count(*) FROM t").map((hit) => hit.id)).toEqual(["star_count"]);
});

test("every rule a merge waits for has a check, and every rule that checks itself has a planted fault here", () => {
  const known = new Set([...Object.keys(sqlRules), "or_in_queries", "words_by_pattern", "unstable_picks", "whole_files", "null_in_not_in", "direct_duckdb"]);
  expect(BLOCK.filter((id) => !known.has(id))).toEqual([]);
  expect(Object.keys(sqlRules).filter((id) => !(id in PLANTED))).toEqual([]);
  expect(RULES.filter((rule) => rule.level !== "taught" && !rule.pattern && !rule.check && !(rule.id in sqlRules)).map((rule) => rule.id)).toEqual([]);
});

test("the skill an agent reads before writing SQL says what the rules file says: npm run rules writes it", () => {
  expect(readFileSync(SKILL, "utf8")).toBe(skill());
  for (const rule of RULES) expect(skill()).toContain(`\`${rule.id}\``);
});

test("the hook refuses a .sql file that breaks a rule a merge waits for, notes a lesser one, and says nothing of the rest", () => {
  const root = mkdtempSync(join(tmpdir(), "hook-"));
  mkdirSync(join(root, "db/routes"), { recursive: true });
  const old = "-- as it was\nSELECT count(*) FROM homes;\nFROM places\nORDER BY miles, name\nLIMIT 1;\n";
  writeFileSync(join(root, "db/old.sql"), old);
  const said = (tool_name: string, tool_input: object) => (answer({ tool_name, tool_input }, root) as { hookSpecificOutput: Record<string, string> } | undefined)?.hookSpecificOutput;
  const write = (file_path: string, content: string) => said("Write", { file_path, content });
  const refused = write(join(root, "db/routes/x.sql"), "SELECT count(*) FROM homes;\nCREATE OR REPLACE MACRO twice(a) AS a * 2;")!;
  expect(refused.permissionDecision).toBe("deny");
  expect(refused.permissionDecisionReason).toContain("star_count");
  expect(refused.permissionDecisionReason).not.toContain("new_macro");
  expect(write("db/x.sql", "CREATE OR REPLACE MACRO twice(a) AS a * 2;")!.additionalContext).toContain("new_macro");
  expect(write("db/x.sql", "SELECT count(*) FROM homes;  -- review: allow the check counts rows of any kind")).toBeUndefined();
  expect(write("db/x.sql", "SELECT count(home_id) FROM homes;")).toBeUndefined();
  // not this repository's db/, and not SQL
  for (const path of ["plugin/src/x.ts", "plugin/test/db/x.sql", "/home/a/quackapi/test/db/x.sql"]) expect(write(path, "SELECT count(*)")).toBeUndefined();
  expect(said("Bash", {})).toBeUndefined();
  // a file that broke a rule before is not this call's to answer for; a new line in it is
  expect(write("db/old.sql", old)).toBeUndefined();
  expect(write("db/old.sql", `${old}SELECT count(*) FROM areas;\n`)!.permissionDecisionReason).toContain("FROM areas");
  // an edit is read with the lines around it
  expect(said("Edit", { file_path: "db/old.sql", old_string: "LIMIT 1;", new_string: "LIMIT 1;  -- the nearest" })).toBeUndefined();
  expect(said("Edit", { file_path: "db/old.sql", old_string: "ORDER BY miles, name\n", new_string: "" })!.permissionDecisionReason).toContain("limit_one");
  expect(said("MultiEdit", { file_path: "db/old.sql", edits: [{ old_string: "-- as it was", new_string: "WITH RECURSIVE linked AS (SELECT 1) FROM linked;" }] })!.permissionDecision).toBe("deny");
});

test("no SQL in db/ breaks a rule a merge waits for: what the server runs, the steps that build the map, its checks and the crawl", () => {
  const left = sqlFiles().filter(([path]) => path.startsWith("db/"))
    .flatMap(([path, text]) => judge(path, text).filter((hit) => hit.level === "block" && !/review: allow \S/.test(hit.text)).map((hit) => `${hit.id} ${path}:${hit.line}`));
  expect(left).toEqual([]);
});

test("a query broken over lines is the same query to the rules; a number is a measurement only with what it counts", () => {
  const ids = (sql: string) => judge(DB, sql).filter((hit) => hit.level === "block").map((hit) => [hit.id, hit.line]);
  expect(ids("SELECT 1\nFROM homes h,\n  areas a\nWHERE h.z = a.z")).toEqual([["join_shape", 2]]);
  expect(ids("FROM (SELECT 1 AS z) h, areas a WHERE h.z = a.z")).toEqual([["join_shape", 1]]);
  expect(ids("FROM homes h JOIN zips z USING (z), areas a")).toEqual([["join_shape", 1]]);
  expect(ids("WITH\nRECURSIVE linked AS (SELECT 1) FROM linked")).toEqual([["recursive_cte", 1]]);
  expect(ids("FROM (VALUES\n  (1), (2)) t(n)")).toEqual([["values_rows", 1]]);
  expect(ids("FROM (SELECT [1] AS l) h, unnest(h.l) u(v)")).toEqual([["join_shape", 1]]);
  expect(ids("FROM (SELECT 1) h, (SELECT 2) a")).toEqual([["join_shape", 1]]);
  expect(ids("SELECT (FROM (SELECT 1) h(z), areas a);")).toEqual([["join_shape", 1]]);
  expect(ids("FROM homes h JOIN zips z ON h.z = z.z, areas a")).toEqual([["join_shape", 1]]);
  expect(ids("FROM homes h JOIN zips z\n  ON true")).toEqual([["join_shape", 2]]);
  expect(ids("FROM homes h\n  , areas a")).toEqual([["join_shape", 2]]);
  expect(ids("FROM a JOIN b ON a.offset = b.offset, c")).toEqual([["join_shape", 1]]);
  expect(ids("DELETE FROM t USING a, b WHERE t.k = a.k")).toEqual([["join_shape", 1]]);
  // a hit over several lines is the branch's when the branch wrote any of them
  expect(judge(DB, "FROM homes h\n  , areas a", new Set([2])).map((hit) => hit.line)).toEqual([2]);
  expect(judge(DB, "WITH homes_here AS (SELECT 1),\nt AS (SELECT 2) FROM t", new Set([2])).map((hit) => [hit.id, hit.line])).toEqual([["cte_names", 2]]);
  // what is no comma join: a list of columns, an order, a window, a FROM that comes first
  expect(ids("FROM homes SELECT max(price) top, city GROUP BY city")).toEqual([]);
  expect(ids("FROM homes SELECT DISTINCT ON (zip) zip, price ORDER BY zip, price")).toEqual([]);
  expect(ids("SELECT lower('A') k, 1 UNION ALL SELECT 'b', 2")).toEqual([]);
  expect(ids("SELECT extract(year FROM day), a, b IS DISTINCT FROM c, d FROM t")).toEqual([]);
  expect(ids("SELECT a FROM t WHERE a IN (1, 2); SELECT 1, 2")).toEqual([]);
  expect(ids("SELECT x.from, y FROM x; SELECT $body.from AS f, $body.file AS g")).toEqual([]);
  for (const said of ["used in 2 places", "top 5 homes of each"])
    expect(ids(`WITH a_step AS MATERIALIZED (SELECT 1)  -- ${said}\nFROM a_step`)).toEqual([["materialized_reason", 1]]);
  for (const said of ["3 seconds against 40 seconds", "2 minutes", "12 sec", "4M rows read, 20k after", "1.2 GiB peak", "52 files"])
    expect(ids(`WITH a_step AS MATERIALIZED (SELECT 1)  -- ${said}\nFROM a_step`)).toEqual([]);
  expect(ids("SELECT round(a) x, b y FROM t ORDER BY round(a) DESC, b LIMIT 5")).toEqual([]);
  expect(ids("SELECT sum(a) OVER (PARTITION BY round(b) ORDER BY c DESC, d) s FROM t JOIN u USING (k) WHERE a IN (1, 2)")).toEqual([]);
  expect(ids("WITH a_step AS MATERIALIZED (SELECT 1)  -- step 1\nFROM a_step")).toEqual([["materialized_reason", 1]]);
  expect(ids("WITH a_step AS MATERIALIZED (SELECT 1)  -- 40 ms against 3 s\nFROM a_step")).toEqual([]);
  // in an E'text' a backslash takes the quote with it, and what follows is SQL again
  expect(ids("SELECT E'it\\'s' AS a FROM t;\nSELECT count(*) FROM u;  -- '")).toEqual([["star_count", 2]]);
  expect(ids("SELECT 'there\\' AS a, count(*) FROM u")).toEqual([["star_count", 1]]);
});
