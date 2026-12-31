// The speed tests catch what they are there for: each kind of fault, made on purpose, is found, and a sound query is left alone.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { answer, quoted } from "../evals/duckdb.js";
import { judgePlans, judgeSql } from "../perf/judge.js";

const TABLES = `CREATE TABLE many AS SELECT range AS id, range % 40 AS few, hash(range) % 1000 AS spread FROM range(200000);
CREATE TABLE short AS SELECT range AS id, range % 40 AS few FROM range(2000);`;
function faults(sql: string): string[] {
  const file = join(mkdtempSync(join(tmpdir(), "plan-")), "plan.json");
  answer(`${TABLES}\nSET enable_profiling = 'json'; SET profiling_output = ${quoted(file)};\n${sql};\nRESET enable_profiling;`);
  const measures = judgePlans([{ step: "test", path: "q", statement: 0, held: 0, plan: JSON.parse(readFileSync(file, "utf8")) }]);
  expect(measures.map((m) => m.budget)).toEqual(expect.arrayContaining(["rows", "megabytes"]));
  return measures.filter((m) => m.budget === "plans").map((m) => m.subject);
}
test.each([
  ["every pair", "SELECT count(m.id) FROM many m JOIN short s ON m.id BETWEEN s.id * 90 AND s.id * 90 + s.few", ["q: compares every pair"]],
  ["a join on too coarse a key", "SELECT count(m.id) FROM many m JOIN short s USING (few)", ["q: join explodes"]],
  ["a condition that comes after the scan", "SELECT count(m.id) FROM many m JOIN (FROM short WHERE few = 3) s ON m.id % 100000 = s.id", ["q: filters too late"]],
  ["a table read twice", "SELECT count(id) FROM many WHERE few = 1 UNION ALL SELECT max(id) FROM many WHERE spread < 900", ["q: reads a table again"]],
  ["a sound join", "SELECT count(m.id) FROM many m JOIN short s ON m.id = s.id WHERE m.id < 2000", []],
  ["a join of two tables put under each other, of which DuckDB counts no rows", "SELECT count(id) FROM (SELECT range AS id FROM range(200000) UNION ALL SELECT range FROM range(100000, 300000)) WHERE id % 40 IN (SELECT few FROM short)", []],
  ["one row handed to all", "SELECT count(m.id) FROM many m, (SELECT max(id) AS top FROM short) s WHERE m.id >= s.top", []],
])("a plan with %s", (_, sql, found) => { expect(faults(sql)).toEqual(found); });

const broken = (sql: string) => judgeSql([{ file: "x.sql", sql }]).map((m) => `${m.subject} ${m.amount}`).sort();
test.each([
  ["CREATE MACRO f(a) AS TABLE SELECT id FROM t WHERE a = 1 OR b = 2", ["x.sql: or 1"]],
  ["CREATE OR REPLACE ROUTE r POST '/r' GROUP g BODY TYPE '{\"a\":\"VARCHAR\"}' AS SELECT count(*) FROM t WHERE a = $body.a", ["x.sql: count(*) 1"]],
  ["INSERT INTO t BY NAME SELECT any_value(a) AS a FROM t, u ON CONFLICT DO NOTHING RETURNING a", ["x.sql: any_value 1", "x.sql: join of everything 1"]],
  ["COPY (SELECT a FROM t WHERE a LIKE 'b%') TO 'c.parquet' (FORMAT parquet)", ["x.sql: like 1"]],
  ["CREATE MACRO g(a) AS regexp_matches(a, 'b')", ["x.sql: regex 1"]],
  ["CREATE MACRO g(a) AS regexp_replace(a, '[^0-9]', '', 'g')", []],
  ["CREATE TEMP TABLE t AS SELECT (SELECT max(b) FROM u) AS b FROM t", ["x.sql: subquery in SELECT 1", "x.sql: temporary table 1"]],
  ["WITH RECURSIVE r AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM r WHERE n < 5) FROM r LIMIT 1", ["x.sql: LIMIT 1 unordered 1", "x.sql: recursive 1"]],
  ["UPDATE t SET a = 1 FROM u WHERE t.id = u.id OR t.b", ["x.sql: or 1"]],
  ["SELECT run('SELECT a, b, c, d FROM t WHERE a = 1 OR b = 2 OR c = 3')", ["x.sql: or 1"]],
  ["SELECT 'a OR b; count(*)' AS said, a FROM t JOIN u USING (id) -- OR 1", []],
  ["CREATE VIEW v AS SELECT FROM WHERE", ["x.sql: unread 1"]],
])("the rules on %s", (sql, found) => { expect(broken(`-- a comment; with a semicolon\n${sql};\n`)).toEqual(found); });
