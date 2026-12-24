// Keeps every line of the TypeScript in src/ and web/ within 160 characters, as format_sql.ts does for the SQL: `npm run format` breaks
// the longer ones, and test/review.test.ts fails while there is one. It breaks lines and does nothing else: a line that fits is left as
// it was written. After every break the file is built again and must come out the same program, or the break is taken back.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { WIDTH } from "./format_sql.js";

type Piece = { kind: "code" | "text" | "template" | "pattern" | "comment"; from: number; to: number; part?: boolean };  // part: code in a ${part}

const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|do|else|void|throw|new|delete|await|yield))\s*$/;

// The file as code, "text", /patterns/, comments and the plain stretches of a `template`: from its ` or a } to the next ${ or its end.
// What stands in a ${part} is code like any other.
export function pieces(ts: string): Piece[] {
  const found: Piece[] = [];
  let code = 0;
  const push = (piece: Piece) => { if (piece.from > code) found.push({ kind: "code", from: code, to: piece.from }); found.push(piece); code = piece.to; };
  const quoted = (from: number) => { let i = from + 1; while (i < ts.length && ts[i] !== ts[from] && ts[i] !== "\n") i += ts[i] === "\\" ? 2 : 1; return i + 1; };
  const template = (from: number): number => {
    let start = from, i = from + 1, since = -1;
    const plain = (to: number) => {
      push({ kind: "template", from: start, to });
      if (since >= 0) for (const piece of found.slice(since, -1)) if (piece.kind === "code") piece.part = true;
      since = found.length;
    };
    for (; i < ts.length && ts[i] !== "`"; i++) {
      if (ts[i] === "\\") i++;
      else if (ts[i] === "$" && ts[i + 1] === "{") { plain(i + 2); start = i = scan(i + 2, true); }
    }
    plain(i + 1);
    return i + 1;
  };
  // Code from here to the end of the file, or to the } that ends a ${part}. Says where it stopped.
  function scan(at: number, part: boolean): number {
    for (let depth = 0; at < ts.length;) {
      const c = ts[at]!, next = ts[at + 1];
      if (part && c === "{") depth++;
      if (part && c === "}" && depth-- === 0) return at;
      if (c === "/" && next === "/") { const end = ts.indexOf("\n", at); push({ kind: "comment", from: at, to: end < 0 ? ts.length : end }); }
      else if (c === "/" && next === "*") { const end = ts.indexOf("*/", at + 2); push({ kind: "comment", from: at, to: end < 0 ? ts.length : end + 2 }); }
      else if (c === "'" || c === '"') push({ kind: "text", from: at, to: quoted(at) });
      else if (c === "`") template(at);
      else if (c === "/" && BEFORE_PATTERN.test(ts.slice(Math.max(code, at - 12), at)) && (at > code || !["text", "template"].includes(found.at(-1)?.kind ?? ""))) {
        let i = at + 1, inClass = false;
        for (; i < ts.length && ts[i] !== "\n" && (inClass || ts[i] !== "/"); i++) { if (ts[i] === "\\") i++; else if (ts[i] === "[") inClass = true; else if (ts[i] === "]") inClass = false; }
        if (ts[i] !== "/") { at++; continue; }
        while (/[a-z]/.test(ts[i + 1] ?? "")) i++;
        push({ kind: "pattern", from: at, to: i + 1 });
      } else { at++; continue; }
      at = code;
    }
    return at;
  }
  scan(0, false);
  if (code < ts.length) found.push({ kind: "code", from: code, to: ts.length });
  return found;
}

// The program a file is, whatever its lines look like, and the words of its comments.
export function meaning(ts: string): string {
  const comments = pieces(ts).filter((p) => p.kind === "comment").flatMap((p) => ts.slice(p.from, p.to).replace(/^\/[/*]|\*\/$/g, "").split(/\s+/).filter(Boolean));
  return `${transformSync(ts, { loader: "ts", minify: true }).code}\n${comments.join(" ")}`;
}

const PART = /^ (?:&&|\|\||\?\?|\?|:|\+|\|) /;
// A comment that speaks to a tool about the line it is on stays on that line.
const TO_A_TOOL = /review: allow|@ts-|oxlint|eslint|v8 ignore|c8 ignore/;

// Where a line that is too long is best broken, or 0. The outermost place wins, then the furthest right.
function breakAt(line: string, open: Piece[], start: number, indent: number): number {
  let best = 0, least = Infinity, depth = 0;
  const place = (at: number, cost: number) => {
    const score = cost + depth * 45 + (WIDTH - at) * 0.6 + (line.length - at < 24 ? 60 : 0);  // a few words alone on a line read badly
    if (at > indent + 24 && at <= WIDTH && line.trimEnd().length - at >= 12 && score < least) { best = at; least = score; }
  };
  for (const { from, to, part } of open.filter((p) => p.kind === "code")) for (let i = Math.max(from - start, indent); i < Math.min(to - start, line.length); i++) {
    const c = line[i]!, rest = line.slice(i, i + 5), consider = (at: number, cost: number) => place(at, cost + (part ? 60 : 0));  // a text is better parted than a ${part} of it
    if ("([{".includes(c)) { if (!")]}".includes(line[i + 1] ?? ")")) consider(i + 1, 45); depth++; }
    else if (")]}".includes(c)) { if (depth > 0) depth--; }
    else if (c === "," && line[i + 1] === " ") consider(i + 1, 10);
    else if (c === ";" && line[i + 1] === " ") consider(i + 1, 3);
    else if (c === "." && /[)\]]/.test(line[i - 1] ?? "") && /[a-zA-Z_]/.test(line[i + 1] ?? "")) consider(i, 8);
    else if (c === "=" && line[i + 1] === ">" && line[i + 2] === " " && line[i + 3] !== "{") consider(i + 2, 20);
    else if (c === " " && rest.startsWith(" = ")) consider(i + 2, 30);
    else if (c === " " && PART.test(rest)) consider(i, /^ (?:&&|\|\|) /.test(rest) ? 5 : rest.startsWith(" + ") ? 30 : 15);
  }
  return best;
}

export function format(ts: string): string {
  let whole = ts, second = -1;  // where the rest of a broken line begins: it goes no deeper when it is broken again
  const same = meaning(ts);
  for (let from = 0; from < whole.length;) {
    const end = whole.indexOf("\n", from) < 0 ? whole.length : whole.indexOf("\n", from), line = whole.slice(from, end);
    if (line.length <= WIDTH) { from = end + 1; continue; }
    const here = pieces(whole).filter((p) => p.to > from && p.from < end), indent = /^ */.exec(line)![0].length, last = here.at(-1)!, was = whole;
    // Put it, and take it back if the program is then another one.
    const put = (text: string): boolean => {
      whole = whole.slice(0, from) + text + whole.slice(end);
      try { if (meaning(whole) === same) return true; } catch { /* no program at all */ }
      whole = was;
      return false;
    };
    const comment = last.kind === "comment" && whole.startsWith("//", last.from) && last.from >= from ? whole.slice(last.from, end) : "";
    if (comment && !TO_A_TOOL.test(comment)) {
      const code = line.slice(0, last.from - from).trimEnd();
      if (code.trim()) { if (!put(`${" ".repeat(indent)}${comment}\n${code}`)) from = end + 1; continue; }  // to a line of its own, above
      const cut = line.lastIndexOf(" ", Math.min(WIDTH, Math.ceil((line.length + indent) / 2) + 12));  // two lines of a like length, not one word left over
      if (cut <= indent + 3 || !put(`${line.slice(0, cut)}\n${" ".repeat(indent)}// ${line.slice(cut + 1)}`)) from = end + 1;
      continue;
    }
    const deeper = " ".repeat(from === second ? indent : indent + 2), at = breakAt(line, here, from, indent);
    if (at && put(`${line.slice(0, at).trimEnd()}\n${deeper}${line.slice(at).trimStart()}`)) { from = second = from + line.slice(0, at).trimEnd().length + 1; continue; }
    // one long text: in two parts with a + between them, after a space in its plain words, or else after a comma or where a ${part} begins
    const texts = here.filter((p) => p.kind === "text" || p.kind === "template"), mark = (p: Piece) => (p.kind === "template" ? "`" : whole[p.from]!);
    const places = texts.flatMap((p) => {
      const part = whole.startsWith("${", p.to - 2), a = Math.max(p.from + 1, from + indent) + 24, b = Math.min(p.to - (part ? 2 : 1), end, from + WIDTH - 3);
      const after = (signs: string[]) => Math.max(...signs.map((sign) => whole.lastIndexOf(sign, b - 2) + 1));
      return [after([" "]), after([",", ";", "}"]), part && p.to - 2 <= b ? p.to - 2 : 0].filter((at) => at > a).slice(0, 1).map((at) => ({ at: at - from, mark: mark(p) }));
    }).sort((one, other) => other.at - one.at);
    const cut = places.find((place) => put(`${line.slice(0, place.at)}${place.mark} +\n${deeper}${place.mark}${line.slice(place.at)}`));
    if (cut) { from = second = from + cut.at + 4; continue; }
    from = end + 1;
  }
  return whole;
}

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
export const tsFiles = () => ["src", "web"].flatMap((folder) => readdirSync(`${PLUGIN}${folder}`).filter((file) => file.endsWith(".ts"))
  .map((file): [string, string] => [`${folder}/${file}`, readFileSync(`${PLUGIN}${folder}/${file}`, "utf8")]));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) for (const [path, was] of tsFiles()) {
  const now = format(was);
  if (now !== was) writeFileSync(`${PLUGIN}${path}`, now);
  // what only a person can part
  now.split("\n").forEach((line, i) => { if (line.length > WIDTH) console.log(`plugin/${path}:${i + 1} is ${line.length} characters and has no place to break`); });
}
