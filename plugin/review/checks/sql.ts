import { lead, lineOf, linesLike, type Check, type Lead, type Scope } from "../lib.js";

const SQL = /^(db\/.*\.sql|plugin\/src\/.*\.ts)$/;

// x NOT IN (a list holding one NULL) is never true, so one bad row empties the whole answer.
export const null_in_not_in = linesLike(SQL, /\bNOT IN \((SELECT|FROM)\b/i, "Can that column ever be NULL? If so nothing passes: use NOT EXISTS or an anti join.");

// The same rows must always give the same answer.
export const unstable_picks = linesLike(/^(db\/(sources\/)?\w+\.sql|plugin\/src\/.*\.ts)$/, /\bany_value\(|\b(first|last|list|string_agg|array_agg)\((?![^()]*(\([^()]*\)[^()]*)*ORDER BY)/i,
  "Is the order fixed, or can two runs over the same rows differ?", /^\s*(--|\/\/)|\.(first|last|list)\(|\bconst\b/i);

// Either/or is asked of a list, not spelled out: alok's rule for every query.
export const or_in_queries = linesLike(SQL, /(?<!')\bOR\b(?! REPLACE)/, "Either/or without OR: list_has_any(tags, [...]) on a list column, or IN on a plain one. If neither can say it, is there a tag or column missing?", /^\s*(--|\/\/)/);

type Definition = { name: string; body: string; file: string; line: number };
// The SQL the server loads, following .read from db/load.sql, split into what it defines and what it simply runs.
function loaded({ read }: Scope) {
  const definitions: Definition[] = [], runs: string[] = [];
  const open = (file: string) => {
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
  open("db/load.sql");
  return { definitions, runs };
}
const words = (text: string) => new Set(text.match(/\w+/g));

// Macros and views that nothing the server runs leads to, and extensions wanted only by those. The functions of an extension
// are those its INSTALL line names after "--".
export function unreached(scope: Scope, server: string): Lead[] {
  const { definitions, runs } = loaded(scope), used = words([server, ...runs.filter((r) => !/\bINSTALL\b/.test(r))].join("\n"));
  for (let more = true; more;) {
    more = false;
    for (const d of definitions) if (used.has(d.name) && !d.body.startsWith("\0")) { for (const word of words(d.body)) used.add(word); d.body = "\0"; more = true; }
  }
  const setup = scope.read("db/setup.sql");
  return [
    ...definitions.filter((d) => !used.has(d.name)).map((d) => lead(d.file, d.line, d.name, "The server never gets here. Does it belong with whatever does use it, or nowhere?")),
    ...[...setup.matchAll(/^INSTALL (\w+)[^\n]*-- (.+)$/gm)].filter(([, , says]) => !(says!.replace(/\([^)]*\)/g, "").match(/\w+/g) ?? []).some((word) => used.has(word)))
      .map((m) => lead("db/setup.sql", lineOf(setup, m.index), m[1]!, "The server loads this extension and seems to call nothing in it. If docs/internal/stack.md names it, put it to its job; if not, what breaks without it?")),
  ];
}
// What the server asks is in the routes, and in the files that start each database.
const SERVES = /^db\/(routes\/\w+|serve_\w+|carry_on)\.sql$|^plugin\/src\/\w+\.ts$/;
export const unreached_sql: Check = (scope) => unreached(scope, scope.paths.filter((path) => SERVES.test(path)).map((path) => scope.read(path).replace(/^\s*(--|\/\/).*$/gm, "")).join("\n"));
