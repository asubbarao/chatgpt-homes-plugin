import { lead, lineOf, linesLike, type Check, type Lead, type Scope } from "../lib.js";

const SQL = /^((db|loop)\/.*\.sql|plugin\/src\/.*\.ts)$/;

// x NOT IN (a list holding one NULL) is never true, so one bad row empties the whole answer.
export const null_in_not_in = linesLike(SQL, /\bNOT IN \((SELECT|FROM)\b/i, "Can that column ever be NULL? If so nothing passes: use NOT EXISTS or an anti join.");

// The same rows must always give the same answer.
export const unstable_picks = linesLike(/^(db\/(sources\/)?\w+\.sql|plugin\/src\/.*\.ts)$/, /\bany_value\(|\b(first|last|list|mode|string_agg|array_agg)\((?![^()]*(\([^()]*\)[^()]*)*ORDER BY)/i,
  "Is the order fixed, or can two runs over the same rows differ?", /^\s*(--|\/\/)|\.(first|last|list)\(|\bconst\b/i);

// Work on every row that a smaller step would have saved, and readers that take a file whole.
export const words_by_pattern = linesLike(/^((db|loop)\/.*\.sql|plugin\/src\/.*\.ts)$/, /(?<!')\bI?LIKE\s+'/, "starts_with, ends_with, contains, or equality on a part of the key: the scan can use those.", /^\s*(--|\/\/)/);
export const whole_files = linesLike(/^(db|loop)\/.*\.sql$/, /\bread_(text|blob)\(/i, "read_json, read_ndjson, read_csv and read_parquet stream a file; this takes it whole. Is it one small answer?", /^\s*--/);

// Either/or is asked of a list, not spelled out: alok's rule for every query.
export const or_in_queries = linesLike(SQL, /(?<!')\bOR\b(?! REPLACE)/, "Either/or without OR: list_has_any(tags, [...]) on a list column, or IN on a plain one. If neither can say it, is there a tag or column missing?", /^\s*(--|\/\/)/);

const START = ["db/serve_homes.sql", "db/serve_sql.sql"];
type Definition = { name: string; body: string; file: string; line: number };
// The SQL the two Quack API processes load, following .read from the file each starts with, split into what it defines and what it simply runs: the routes are there.
function loaded({ read }: Scope) {
  const definitions: Definition[] = [], runs: string[] = [];
  const seen = new Set<string>(), open = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = read(file);
    let at = 0;
    for (const statement of text.split(/(?<=;)[ \t]*(?=--|\n|$)/)) {
      const code = statement.replace(/^\s*--.*$/gm, ""), made = /CREATE (?:OR REPLACE )?(?:MACRO|VIEW) (\w+)/.exec(code);
      if (made) definitions.push({ name: made[1]!, body: code.slice(made.index + made[0].length), file, line: lineOf(text, text.indexOf(made[0], at)) });
      else runs.push(code);
      at += statement.length;
    }
    for (const [, next] of text.matchAll(/^\.read (.+)$/gm)) open(next!);
  };
  START.forEach(open);
  return { definitions, runs };
}
const words = (text: string) => new Set(text.match(/\w+/g));

// Macros and views that nothing the server runs leads to (the views of ask.sql are for the questions ChatGPT writes), and extensions wanted only by those. The functions of an extension
// are those its INSTALL line names after "--".
export function unreached(scope: Scope, server: string): Lead[] {
  const { definitions, runs } = loaded(scope), used = words([server, ...runs.filter((r) => !/\bINSTALL\b/.test(r))].join("\n"));
  for (let more = true; more;) {
    more = false;
    for (const d of definitions) if (used.has(d.name) && !d.body.startsWith("\0")) { for (const word of words(d.body)) used.add(word); d.body = "\0"; more = true; }
  }
  const setup = scope.read("db/setup.sql");
  return [
    ...definitions.filter((d) => !used.has(d.name) && d.file !== "db/static/ask.sql").map((d) => lead(d.file, d.line, d.name, "The server never gets here. Does it belong with whatever does use it, or nowhere?")),
    ...[...setup.matchAll(/^INSTALL (\w+)[^\n]*-- (.+)$/gm)].filter(([, , says]) => !(says!.replace(/\([^)]*\)/g, "").match(/\w+/g) ?? []).some((word) => used.has(word)))
      .map((m) => lead("db/setup.sql", lineOf(setup, m.index), m[1]!, "The server loads this extension and seems to call nothing in it. If docs/internal/stack.md names it, put it to its job; if not, what breaks without it?")),
  ];
}
// What the server asks is in the routes, and in the files that start each database.
const SERVES = /^db\/(routes\/\w+|serve_\w+|carry_on)\.sql$|^plugin\/src\/\w+\.ts$/;
export const unreached_sql: Check = (scope) => unreached(scope, scope.paths.filter((path) => SERVES.test(path)).map((path) => scope.read(path).replace(/^\s*(--|\/\/).*$/gm, "")).join("\n"));
