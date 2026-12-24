// Each review check is given a planted fault it must point at, and the sound version of the same thing it must leave alone.
import { expect, test } from "vitest";
import { branch, madeUp, onlyMoved, type Check, type Lead } from "../review/lib.js";
import { STACK, chosen_stack, direct_duckdb, stack_taken_out } from "../review/checks/architecture.js";
import * as correctness from "../review/checks/correctness.js";
import { offer, offerLeads } from "../review/checks/plugin.js";
import * as security from "../review/checks/security.js";
import * as sql from "../review/checks/sql.js";
import * as typescript from "../review/checks/typescript.js";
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
  ["or_in_queries", sql.or_in_queries, DB, "SELECT zip_code FROM areas WHERE list_contains(tags, 'near_beach') OR list_contains(tags, 'near_lake')", "CREATE OR REPLACE VIEW v AS SELECT zip_code FROM areas WHERE list_has_any(tags, ['near_beach', 'near_lake']) AND state <> 'OR'"],
  ["direct_duckdb", direct_duckdb, SRC, 'import { DuckDBInstance } from "@duckdb/node-api";', 'const rows = await quack.rows("/map/tags");'],
  ["casts", typescript.casts, SRC, "const a = { types: [h.type] as Kinds };", 'const a = ["x"] as const;'],
  ["long_files", typescript.long_files, SRC, "a();\n".repeat(1001), "a();\n".repeat(900)],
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

test("gates_weakened sees an assertion that was taken out", async () => {
  expect(await correctness.gates_weakened(madeUp({ "plugin/test/x.test.ts": "" }, { "plugin/test/x.test.ts": ["  expect(total).toBe(3);"] }))).toHaveLength(1);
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
    "db/serve_map.sql": ".read db/static/ask.sql",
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
  const left = (sql.unreached_sql({ files: [], paths, read }) as Lead[]).map((l) => l.text);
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
