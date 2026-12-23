// Finds the queries inside SQL files, for perf/rules.sql to judge. DuckDB gives the tree of a query only (json_serialize_sql), so the
// query is taken out of what surrounds it: a macro, a view, a route, an insert, a copy, or a text that is run later.
export type Text = { file: string; line: number; head: string; queries: string[] };

const QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|(\$\w*\$)[\s\S]*?\1/g;
// The same text with every quote and comment blanked out, so that what is found in it is SQL, and at the same place.
const blanked = (text: string) => text.replace(QUOTED, (part) => part.replace(/[^\n]/g, " "));

// The statements of a text, cut at semicolons, without DuckDB's dot commands and the comments above them.
export function statements(text: string): { sql: string; at: number }[] {
  const plain = text.replace(/^\.\w[^\n]*/gm, (line) => " ".repeat(line.length)), bare = blanked(plain), found: { sql: string; at: number }[] = [];
  for (let from = 0, end = 0; from < plain.length; from = end + 1) {
    end = bare.indexOf(";", from);
    if (end < 0) end = plain.length;
    const start = from + bare.slice(from, end).search(/\S/);
    if (start >= from) found.push({ sql: plain.slice(start, end).trimEnd(), at: start });
  }
  return found;
}

// Every way to read a statement as a query, the most complete first: rules.sql takes the first that DuckDB can read.
function readings(sql: string): string[] {
  const bare = blanked(sql), found: string[] = [];
  if (/^(SELECT|WITH|FROM)\b/i.test(sql)) return [sql];
  // SET a = b, c = d FROM x WHERE y reads the same after SELECT, and so do rows of VALUES.
  const listed = /^(?:CREATE\b[\s\S]*?\bAS\s+)?UPDATE\b[\s\S]*?\bSET\b|^INSERT\b[^()]*(?:\([^()]*\)\s*)?\bVALUES\b/i.exec(bare);
  if (listed) return [`SELECT ${sql.slice(listed[0].length, (bare.search(/\bRETURNING\b/i) + 1 || bare.length + 1) - 1)}`];
  if (/^CREATE\s+(OR\s+REPLACE\s+)?(GROUP|EXTENSION|SEMANTIC)\b/i.test(bare)) return [];
  if (/^(INSTALL|LOAD|SET|RESET|ATTACH|DETACH|DROP|BEGIN|COMMIT|USE|CHECKPOINT|PRAGMA|VACUUM|ANALYZE)\b/i.test(sql)) return [];
  const ends = [bare.length, ...[/\)\s*TO\b(?![\s\S]*\)\s*TO\b)/i, /\bON CONFLICT\b/i, /\bRETURNING\b/i].map((end) => bare.search(end)).filter((at) => at > 0)];
  const body = /\bAS\s+(?:TABLE\s+)?(?=\S)/i.exec(bare);
  const starts = [...body ? [body.index + body[0].length] : [], ...[...bare.matchAll(/\b(SELECT|WITH|FROM)\b/gi)].slice(0, 4).map((m) => m.index)];
  for (const end of ends) for (const start of starts) found.push(sql.slice(start, end));
  // a macro that answers one value is an expression, and one with several forms is several
  if (/^CREATE\b[^(]*\b(MACRO|FUNCTION)\b/i.test(sql) && body) found.push(`SELECT ${sql.slice(body.index + body[0].length)}`);
  return found;
}

export function texts(file: string, text: string): Text[] {
  const line = (at: number) => text.slice(0, at).split("\n").length;
  return statements(text).flatMap(({ sql, at }) => [
    { file, line: line(at), head: blanked(sql).replace(/\s+/g, " ").slice(0, 80).toUpperCase(), queries: readings(sql) },
    // SQL kept as text, to be run by a connection of its own: only a text that is whole can be read
    ...[...sql.matchAll(/'((?:[^']|'')*)'/g)].filter(([, inner]) => /^\s*(WITH|SELECT|INSERT|COPY|CREATE|UPDATE|DELETE)\s[\s\S]{40}/
        .test(inner!) && /\bFROM\s/.test(inner!))
      .map((m) => ({ file, line: line(at + m.index), head: "TEXT", queries: [m[1]!.replaceAll("''", "'")] })),
  ]);
}
