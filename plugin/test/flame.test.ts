// The flame graph (npm run flame): the time DuckDB tells is all in it, under names a person can follow, and a change is told from chance.
import { globSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { answer, quoted } from "../evals/duckdb.js";
import { askedOfBoth, bars, changed, drawn, fold, ranBy, report, SEP, sources, type Folded } from "../perf/fold.js";

const sum = (folded: Folded) => [...folded.values()].reduce((a, b) => a + b, 0);
const place = (...names: string[]) => names.join(SEP);
function profile(sql: string, path = "/q", step = "a question") {
  const file = join(mkdtempSync(join(tmpdir(), "flame-test-")), "plan.json");
  answer(`CREATE TABLE homes AS SELECT range AS id, range % 1000 AS zip FROM range(300000);\nSET threads = 1; SET enable_profiling = 'json'; SET profiling_output = ${quoted(file)};\n${sql};\nRESET enable_profiling;`);
  return { step, path, statement: 0, sql, plan: JSON.parse(readFileSync(file, "utf8")) as { query: { total_time: number } } };
}
const SQL = `WITH near AS MATERIALIZED (SELECT id, zip FROM homes WHERE id % 3 = 0), best AS MATERIALIZED (SELECT n.zip, max(h.id) AS top FROM near n JOIN homes h ON h.id = n.id GROUP BY n.zip)
SELECT zip, top FROM best JOIN near USING (zip) ORDER BY top, id`;

test("every step of the SQL has its own bar, and what comes after a step is not inside it", () => {
  const asked = profile(SQL), folded = fold([asked]), keys = [...folded.keys()];
  const has = (...names: string[]) => expect(keys.filter((key) => key.startsWith(place("a question", "/q", ...names))), names.join(" > ")).not.toEqual([]);
  has("Planning", "Names, types and macros"); has("Planning", "Looking for a better plan", "join order");
  has("Running", "step near", "Read homes"); has("Running", "step best", "Join on id"); has("Running", "step best", "Read step near"); has("Running", "outside the named steps", "Sort");
  expect(keys.filter((key) => key.includes(place("step near", "step best")))).toEqual([]);
  expect(sum(folded)).toBeCloseTo(asked.plan.query.total_time * 1000, 0); // one processor: the parts make the whole
});

test("both halves of a recursive step are inside it", () => {
  const keys = [...fold([profile("WITH RECURSIVE walk AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM walk JOIN homes ON homes.id = walk.n WHERE n < 30) SELECT sum(n) FROM walk")]).keys()];
  expect(keys).toContain(place("a question", "/q", "Running", "step walk", "Read homes"));
  expect(keys.filter((key) => key.includes(place("outside the named steps", "Read homes")))).toEqual([]);
});

test("nothing the live server reads comes from the speed tests, whose routes run any SQL and tell its plan", () => {
  const files = globSync("../db/**/*.sql");
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((file) => /^\.read plugin\//m.test(readFileSync(file, "utf8")) || readFileSync(file, "utf8").includes("'/test"))).toEqual([]);
});

test("names do not differ from one list of homes to the next, or two graphs could not be compared", () => {
  const read = (n: number) => ({ query: { total_time: 1 }, operator: [{ type: "TABLE_SCAN", timing: 1, extra_info: { Table: `merged.main.homes_${n}` }, children: [] }] });
  const [first, ninth] = [1, 9].map((n) => fold([{ step: "s", path: "/p", statement: 0, sql: `SELECT id FROM merged.homes_${n}`, plan: read(n) }]));
  expect([...ninth!.keys()]).toEqual([...first!.keys()]);
  expect([...first!.keys()].join()).toContain("Read merged.homes");
  const file = (path: string) => [...fold([{ step: "s", path: "/p", statement: 0, sql: "", plan: { query: { total_time: 1 }, operator: [{ type: "TABLE_SCAN", timing: 1, extra_info: { "Filename(s)": path } }] } }]).keys()][0]!.split(SEP).at(-1);
  expect(file("data/raw/source=rentable/day=2026-12-31/e3105eb1-9c83bc07721a0.parquet")).toBe("Read a file of raw");
  expect(file("data/records/zip=78704.parquet")).toBe("Read a file of records");
  expect(file("db/static/data/us/state=TX/us0.parquet")).toBe("Read the map's files: us");
  expect(file("db/static/data/ask/places.parquet")).toBe("Read the map's files: places");
});

const round = (merge: number, rank = 100): Folded => new Map([[place("q", "/merge", "Running", "step homes", "Sort"), merge], [place("q", "/rank", "Planning"), rank], [place("q", "/rank", "Running", "step a", "Group"), 0.01]]);
const byRoute = ([, path]: string[]) => [[path!]];
test("a change counts only when every round shows it and it is large enough to matter", () => {
  const by = (after: number[], before: number[]) => changed(bars(after.map((n) => round(n)), before.map((n) => round(n)), byRoute).find((b) => b.key === "/merge")!);
  expect(by([200, 210, 205], [100, 110, 105])).toBeCloseTo(100);
  expect(by([100, 210, 205], [100, 110, 105]), "one round was as fast as before").toBe(0);
  expect(by([106, 107, 108], [100, 101, 102]), "less than a tenth").toBe(0);
  expect(by([4, 4, 4], [1, 1, 1]), "3 ms").toBe(0);
  expect(by([200], []), "nothing to compare with").toBe(0);
});
test("a question only one of the two commits asks is left out, and told", () => {
  const added = new Map([...round(200), [place("a new question", "/rank", "Planning"), 999]]), { after, before, left } = askedOfBoth([added], [round(100)]);
  expect(left).toEqual(["a new question"]);
  expect([sum(after[0]!), sum(before[0]!)]).toEqual([300.01, 200.01]);
});
test("the report names the route and the part that changed, and stays short enough to be read with other notes", () => {
  const said = report([round(200), round(205)], [round(100), round(104)], "About.");
  expect(said).toContain("| /merge | 102 | 203 | +101 |");
  expect(said).toContain("| /merge > Running > step homes > Sort | 102 | 203 | +101 |");
  expect(said, "the same change once, where it happened").not.toContain("| /merge > Running | 102");
  expect(said).not.toContain("| /rank | 100 | 100 |");
  const many = (ms: number): Folded => new Map(Array.from({ length: 400 }, (_, n) => [place("a question", `/fetch/a_long_name_${n}`, "Running", "step with_a_name", "Join by comparing pairs"), ms + n]));
  expect(report([many(500)], [many(50)], "About.").length).toBeLessThan(6000);
});
test("what is too thin to draw is kept in what it is inside of", () => {
  const { names, stacks } = drawn([round(200)], []);
  expect(stacks.map(([stack]) => stack.map((i) => names[i]).join(" > "))).toContain("q > /rank > Running > step a");
  expect(stacks.reduce((all, [, after]) => all + after[0]!, 0)).toBeCloseTo(300.01);
});

test("a bar leads to the SQL behind it: the route's own, or the macro it calls, though others have a step of that name", () => {
  const files = [{ file: "db/routes/x.sql", sql: "CREATE OR REPLACE GROUP homes WITH (prefix='/homes', auth=plugin);\n\n-- Puts the homes in order.\nCREATE OR REPLACE ROUTE homes_rank POST '/rank' GROUP homes AS\nWITH judged AS (SELECT 1 AS a) FROM judged JOIN near();" },
    { file: "db/near.sql", sql: "CREATE MACRO far() AS TABLE WITH seen AS (SELECT 1 AS b) FROM seen;\nCREATE MACRO near() AS TABLE FROM close;\nCREATE VIEW close AS WITH seen AS (SELECT 2 AS b) FROM seen;" }];
  const { routes, steps } = sources(files, new Map([[place("q", "/homes/rank", "Running", "step judged", "Group"), 1], [place("q", "/homes/rank", "Running", "step seen", "Group"), 1]]));
  expect(routes["/homes/rank"]).toMatchObject({ file: "db/routes/x.sql", line: 4, said: "Puts the homes in order." });
  expect(Object.keys(steps)).toEqual([place("/homes/rank", "step seen")]);
  expect(steps[place("/homes/rank", "step seen")]).toMatchObject({ file: "db/near.sql", line: 3 });
});

test("of the macros a route could call, the one that ran is shown; where none can be told apart, that is said", () => {
  const reader = (name: string, n: number) => `CREATE MACRO ${name}(f) AS TABLE WITH pages AS (SELECT ${n} AS a) FROM pages;`;
  const files = [{ file: "x.sql", sql: `CREATE OR REPLACE ROUTE land POST '/land' AS SELECT quackapi_selfdispatch(CASE WHEN $a THEN 'FROM first(1)' ELSE 'FROM second(1)' END);\n${reader("first", 1)}\n${reader("second", 2)}` }];
  const folded = new Map([[place("q", "/land", "Running", "step pages", "Group"), 1]]), key = place("/land", "step pages");
  expect(sources(files, folded, ranBy([{ path: "/land", sql: "INSERT INTO t FROM second('first')" }])).steps[key]).toMatchObject({ line: 3, sure: true });
  expect(sources(files, folded, ranBy([{ path: "/land", sql: "EXECUTE asked(1)" }])).steps[key]).toMatchObject({ line: 2, sure: false });
});
