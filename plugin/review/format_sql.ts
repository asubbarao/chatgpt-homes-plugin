// Keeps every line of the SQL in db/ within 160 characters: `npm run format` breaks the longer ones, and test/review.test.ts fails while
// there is one. No formatter there is reads DuckDB's macros, lambdas and CREATE ROUTE, so this one breaks lines and does nothing else: a
// line that fits is left as it was written. What it wrote is read back and must be the same words, or it stops.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const WIDTH = 160;
type Piece = { kind: "code" | "text" | "name" | "comment"; from: number; to: number };

// The file as code, 'text' (also $w$...$w$), "names" and comments.
function pieces(sql: string): Piece[] {
  const found: Piece[] = [], special = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\//g;
  let at = 0;
  for (const m of sql.matchAll(special)) {
    if (m.index > at) found.push({ kind: "code", from: at, to: m.index });
    at = m.index + m[0].length;
    found.push({ kind: m[0][0] === "'" || m[0][0] === "$" ? "text" : m[0][0] === '"' ? "name" : "comment", from: m.index, to: at });
  }
  if (at < sql.length) found.push({ kind: "code", from: at, to: sql.length });
  return found;
}

// What must not change: every word and sign of the code, with a text written in parts put together, and the words of the comments.
export function words(sql: string): { code: string[]; comments: string[] } {
  const code: string[] = [], comments: string[] = [];
  let between = "x";  // what stood since the last text
  for (const { kind, from, to } of pieces(sql)) {
    const text = sql.slice(from, to);
    if (kind === "comment") comments.push(...text.replace(/^--/, "").split(/\s+/).filter(Boolean));
    else if (kind === "code") { between += text; code.push(...text.match(/\w+|[^\s\w]/g) ?? []); }
    else if (kind === "text" && /^\s*\n\s*$/.test(between) && text.startsWith("'")) { code.push(code.pop()!.slice(0, -1) + text.slice(1)); between = ""; }
    else { code.push(text); between = kind === "text" ? "" : "x"; }
  }
  return { code, comments };
}

const CLAUSE = /^ (?:BODY TYPE|FROM|WHERE|GROUP BY|ORDER BY|HAVING|QUALIFY|UNION|(?:LEFT |ANTI |SEMI |CROSS |ASOF |FULL |INNER )?JOIN|SELECT|EXCLUDE|REPLACE|VALUES|SET|ON CONFLICT) ?\b/;
const SPLIT = /\b(?:LEFT|ANTI|SEMI|CROSS|ASOF|FULL|INNER|CASE)$/;
const PART = /^ (?:AND|OR|WHEN|ELSE|ON|FILTER|OVER|BETWEEN|IN|THEN|\|\||\+|END) ?/;

// Where a line that is too long is best broken, or 0. The outermost place wins, then the furthest right.
function breakAt(line: string, open: Piece[], start: number, indent: number): number {
  let best = 0, least = Infinity, depth = 0, between = -1;
  const consider = (at: number, cost: number) => {
    const score = cost + depth * 45 + (WIDTH - at) * 0.6;
    if (at > indent + 24 && at <= WIDTH && at < line.length && score < least) { best = at; least = score; }
  };
  for (const { from, to } of open.filter((p) => p.kind === "code")) for (let i = Math.max(from - start, indent); i < Math.min(to - start, line.length); i++) {
    const c = line[i]!, rest = line.slice(i, i + 24);
    if (c === " " && SPLIT.test(line.slice(Math.max(i - 6, 0), i)) && /^ (?:JOIN|WHEN|BY)\b/.test(rest)) continue;  // LEFT JOIN and CASE WHEN stay together
    if ("([{".includes(c)) { depth++; consider(i + 1, 45); }
    else if (")]}".includes(c)) { if (depth > 0) depth--; }
    else if (c === "," && line[i + 1] === " ") consider(i + 1, 10);
    else if (c === " " && CLAUSE.test(rest)) consider(i, 0);
    else if (c === " " && PART.test(rest)) {
      if (rest.startsWith(" BETWEEN")) between = depth;
      else if (rest.startsWith(" AND") && between === depth) { between = -1; continue; }
      consider(i, /^ (?:AND|OR|WHEN) /.test(rest) ? 5 : 20);
    }
  }
  return best;
}

export function format(sql: string): string {
  let whole = sql, second = -1;  // where the rest of a broken line begins: it goes no deeper when it is broken again
  for (let from = 0; from < whole.length;) {
    const end = whole.indexOf("\n", from) < 0 ? whole.length : whole.indexOf("\n", from), line = whole.slice(from, end);
    if (line.length <= WIDTH || line.startsWith(".")) { from = end + 1; continue; }
    const here = pieces(whole).filter((p) => p.to > from && p.from < end), indent = /^ */.exec(line)![0].length, last = here.at(-1)!;
    const put = (text: string) => { whole = whole.slice(0, from) + text + whole.slice(end); };
    if (last.kind === "comment") {
      const words = whole.slice(last.from, end), code = line.slice(0, Math.max(last.from - from, 0)).trimEnd();
      if (code) { if (here[0]!.from < from && here[0]!.kind === "text") { from = end + 1; continue; } put(`${" ".repeat(indent)}${words}\n${code}`); continue; }  // to a line of its own, above
      const cut = line.lastIndexOf(" ", WIDTH);
      if (cut <= indent + 3) { from = end + 1; continue; }
      put(`${line.slice(0, cut)}\n${" ".repeat(indent)}-- ${line.slice(cut + 1)}`);
      continue;
    }
    const deeper = " ".repeat(from !== second && /^ *(?:[A-Z]{2}|\)|[a-z0-9_]+ AS (?:MATERIALIZED )?\()/.test(line) ? indent + 2 : indent), at = breakAt(line, here, from, indent);
    if (at) { put(`${line.slice(0, at)}\n${deeper}${line.slice(at).trimStart()}`); from = second = from + at + 1; continue; }
    // one long text: in two parts, which SQL reads as one when a line ends between them
    const text = here.find((p) => p.kind === "text" && whole[p.from] === "'" && !/\w/.test(whole[p.from - 1] ?? "") && p.from >= from && p.to <= end && p.to - from > WIDTH);
    const cut = text ? line.lastIndexOf(" ", WIDTH - 2) : -1;
    if (!text || cut <= text.from - from + 20) { from = end + 1; continue; }
    put(`${line.slice(0, cut + 1)}'\n${deeper}'${line.slice(cut + 1)}`);
    from = second = from + cut + 3;
  }
  const before = words(sql), after = words(whole);
  if (before.code.join("\n") !== after.code.join("\n") || before.comments.join(" ") !== after.comments.join(" ")) throw new Error("the formatter would have changed more than where lines end");
  return whole;
}

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const sqlFiles = () => readdirSync(`${ROOT}db`, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".sql"))
  .map((path): [string, string] => [`db/${path}`, readFileSync(`${ROOT}db/${path}`, "utf8")]);

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) for (const [path, was] of sqlFiles()) {
  const now = format(was);
  if (now !== was) writeFileSync(`${ROOT}${path}`, now);
  // a text with no space in it, which only a person can part
  now.split("\n").forEach((line, i) => { if (line.length > WIDTH) console.log(`${path}:${i + 1} is ${line.length} characters and has no place to break`); });
}
