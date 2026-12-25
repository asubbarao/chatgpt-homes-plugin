// alok's SQL rules as rows (review/sql_rules.json), and everything that reads them: the checks of `npm run review -- sql`, the hook that
// answers an agent as it writes a .sql file (review/sql_hook.ts) and the skill an agent reads before it writes one (review/sql_skill.ts).
// A new rule is a row. A rule with a `pattern` checks itself; one that names a `check` is checked by that function in checks/sql.ts or
// checks/architecture.ts; one that is only taught has neither. This file imports nothing of the repository, so the hook starts fast.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Rule = {
  id: string; level: "block" | "warn" | "taught"; rule: string; instead: string; source: string;
  pattern?: string; on?: "text"; files?: string; check?: string; custom?: boolean;
};
export type Hit = { id: string; level: Rule["level"]; line: number; text: string; say: string };

export const RULES: Rule[] = JSON.parse(readFileSync(fileURLToPath(new URL("../sql_rules.json", import.meta.url)), "utf8"));
const DB = /^db\/.*\.sql$/;
export const say = (rule: Rule) => `${rule.id}: ${rule.rule} Instead: ${rule.instead}`;

// A SQL file three times over, each with the same lines and columns: `bare` has every comment and whatever stands between quotes blanked, so
// a word in a comment or in a text is never taken for SQL; `texts` keeps the texts; `notes` keeps only the comments. A text may be between
// ' ', " " or $tag$ $tag$ and, like a /* comment */, may run over several lines.
export function parts(sql: string): { bare: string; texts: string; notes: string } {
  let bare = "", texts = "", notes = "", inside = "", escapes = false;  // escapes: in an E'text' a backslash takes the next character with it
  const put = (chars: string, to: "code" | "text" | "note") => {
    const blank = chars.replace(/[^\n]/g, " ");
    bare += to === "code" ? chars : blank; texts += to === "note" ? blank : chars; notes += to === "note" ? chars : blank;
  };
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!, two = sql.slice(i, i + 2);
    if (inside === "--") { if (c === "\n") { inside = ""; put(c, "code"); } else put(c, "note"); i++; }
    else if (inside === "/*") { if (two === "*/") { put(two, "note"); i += 2; inside = ""; } else { put(c, "note"); i++; } }
    else if (inside) {
      if (escapes && c === "\\") { put(two, "text"); i += 2; }
      else if (!sql.startsWith(inside, i)) { put(c, "text"); i++; }
      else if (inside.length === 1 && sql[i + 1] === inside) { put(two, "text"); i += 2; }
      else { put(inside, "code"); i += inside.length; inside = ""; }
    } else if (two === "--" || two === "/*") { put(two, "note"); i += 2; inside = two; }
    else {
      const open = c === "'" || c === '"' ? c : c === "$" ? /^\$([A-Za-z_]\w*)?\$/.exec(sql.slice(i, i + 40))?.[0] : undefined;
      escapes = open === "'" && /(?<![\w$])e$/i.test(sql.slice(Math.max(i - 2, 0), i));
      put(open ?? c, "code"); i += (open ?? c).length; inside = open ?? "";
    }
  }
  return { bare, texts, notes };
}
export const code = (sql: string, texts = false) => parts(sql)[texts ? "texts" : "bare"].split("\n");
const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;

// What was measured: a number with what it counts. "step 1" is not one.
const MEASURED = /\d\s*[kM]?\s*(?:s|sec(?:ond)?s?|ms|min(?:ute)?s?|hours?|[KMG]i?B|rows?|files?|times|x|%)(?![\w])/i;
type Custom = (file: { bare: string; notes: string }) => number[];
// The checks a single line cannot answer. Each gives the numbers of the lines at fault.
const ENDS_FROM = /^(WHERE|GROUP|ORDER|SELECT|HAVING|QUALIFY|LIMIT|OFFSET|UNION|EXCEPT|INTERSECT|WINDOW|RETURNING|SET)$/i;
const CUSTOM: Record<string, Custom> = {
  // A comma among the tables of a FROM, wherever the lines end and whatever stands before it: a bracketed query, a USING (...), an ON.
  // Inside its own brackets a FROM starts anew, and the FROM of EXTRACT(year FROM day) or IS DISTINCT FROM is no list of tables.
  join_shape: ({ bare }) => {
    const found: number[] = [], inFrom = [false];
    let last = "";
    for (const token of bare.matchAll(/\w+|[()[\]{},;]/g)) {
      const word = token[0], top = inFrom.length - 1;
      if ("([{".includes(word)) inFrom.push(false);
      else if (")]}".includes(word)) { if (top > 0) inFrom.pop(); }
      else if (word === ";") inFrom[top] = false;
      else if (word === ",") { if (inFrom[top]) found.push(lineAt(bare, token.index)); }
      else if (bare[token.index - 1] === ".") { /* a field named from, order or set is no keyword */ }
      else if (/^USING$/i.test(word)) { if (!/^\s*\(/.test(bare.slice(token.index + 5))) inFrom[top] = true; }
      else if (/^FROM$/i.test(word)) inFrom[top] = !/^(DISTINCT|DELETE|COPY)$/i.test(last) && !(top > 0 && /\b(EXTRACT|TRIM|SUBSTRING|OVERLAY)\s*\([^()]*$/i.test(bare.slice(0, token.index)));
      else if (ENDS_FROM.test(word)) inFrom[top] = false;
      last = word;
    }
    return found;
  },
  // The ORDER BY must be the query's own: back from the LIMIT to where its query starts, passing over whatever stands in brackets (a window
  // has an ORDER BY too).
  limit_one: ({ bare }) => [...bare.matchAll(/\bLIMIT\s+1\b(?!\s*\d)/gi)].flatMap((found) => {
    let own = "", depth = 0;
    for (let i = found.index - 1; i >= 0; i--) {
      const c = bare[i]!;
      if (c === ")") depth++;
      else if (c === "(") { if (!depth) break; depth--; }
      else if (c === ";" && !depth) break;
      else if (!depth) own = c + own;
    }
    return /\bORDER\s+BY\b/i.test(own) ? [] : [lineAt(bare, found.index)];
  }),
  // The reason is a comment with a number in it (what was measured), on the line or alone on the line above. The third in one statement is at
  // fault whatever it says.
  materialized_reason: ({ bare, notes }) => {
    const note = notes.split("\n"), line = bare.split("\n");
    let seen = 0;
    return [...bare.matchAll(/\bAS\s+MATERIALIZED\b|;/gi)].flatMap((found) => {
      if (found[0] === ";") { seen = 0; return []; }
      const at = lineAt(bare, found.index), reason = MEASURED.test(note[at - 1]!) || (!line[at - 2]?.trim() && MEASURED.test(note[at - 2] ?? ""));
      return ++seen > 2 || !reason ? [at] : [];
    });
  },
};

// Every line of one SQL file that breaks a rule which checks itself. `only` keeps some line numbers (those a branch wrote).
export function judge(path: string, sql: string, only?: Set<number>): Hit[] {
  const file = parts(sql), raw = sql.split("\n"), hits: Hit[] = [];
  for (const rule of RULES) {
    if (!(rule.pattern || rule.custom) || !new RegExp(rule.files ?? DB.source).test(path)) continue;
    // A pattern is held against the whole file, not line by line: a query broken over two lines is the same query. The line is where
    // the match's first word stands.
    const pattern = rule.pattern ? new RegExp(rule.pattern, "gim") : undefined, text = rule.on === "text" ? file.texts : file.bare;
    // A match that runs over lines is the branch's if the branch wrote any of them; the line said is the first of those.
    const matched = pattern ? [...text.matchAll(pattern)].flatMap((m) => {
      const first = lineAt(text, m.index + m[0].search(/[^\s,]/)), last = lineAt(text, m.index + m[0].trimEnd().length - 1);
      const lines = Array.from({ length: last - first + 1 }, (_, i) => first + i).filter((line) => !only || only.has(line));
      return lines.slice(0, 1);
    }) : [];
    const found = [...new Set([...matched, ...(rule.custom ? CUSTOM[rule.id]!(file).filter((line) => !only || only.has(line)) : [])])];
    for (const line of found) hits.push({ id: rule.id, level: rule.level, line, text: raw[line - 1]!.trim().slice(0, 300), say: say(rule) });
  }
  return hits;
}
// The steps that build the map, its checks and questions, the optional semantic layer and the crawl: none of them is run by the server.
export const BUILT = /^db\/(static\/(\d_\w+|check|questions|semantic)|crawl\/\w+)\.sql$/;
// A line that ends with `review: allow` and its reason was looked at by a person or carries its measurement.
export const allowed = (text: string) => /review: allow \S/.test(text);

type Scope = { files: { path: string; text: string; added: Set<number> }[] };
type Lead = { file: string; line: number; text: string; ask: string };
// One check per rule that checks itself, in the form review/run.ts takes: the lines this branch wrote.
export const checks: Record<string, (scope: Scope) => Lead[]> = Object.fromEntries(RULES.filter((rule) => rule.pattern || rule.custom).map((rule) => [rule.id, ({ files }: Scope) =>
  files.filter((f) => f.path.endsWith(".sql")).flatMap((f) => judge(f.path, f.text, f.added).filter((hit) => hit.id === rule.id).map((hit) => ({ file: f.path, line: hit.line, text: hit.text, ask: hit.say })))]));
// The rules a merge waits for.
export const BLOCK = RULES.filter((rule) => rule.level === "block").map((rule) => rule.check ?? rule.id);

const GROUPS: [string, string[]][] = [
  ["Shape of a query", ["query_first", "first_cte_declares", "reduce_first", "needed", "lossless", "cte_names"]],
  ["What is not written", ["or_in_queries", "words_by_pattern", "star_count", "unstable_picks", "limit_one", "row_number_pick", "join_shape", "scalar_subquery", "recursive_cte", "case_pivot", "values_rows",
    "split_surgery", "materialized_reason", "temp_objects", "update_delete", "variables", "query_text", "new_macro"]],
  ["Reading data", ["whole_files", "recursive_glob", "regex_on_data", "json_by_hand", "json_ladder", "null_stays_null", "null_in_not_in"]],
  ["Building and running statements", ["text_building", "direct_duckdb"]],
  ["Proof", ["run_it", "prove_rewrite", "measure_claims", "never_impossible"]],
];
const MARK = { block: "stops a merge", warn: "is pointed at", taught: "is for the reader to judge" };
// The skill an agent reads before writing SQL: every rule, with what to write instead.
export function skill(): string {
  const left = RULES.filter((rule) => !GROUPS.some(([, ids]) => ids.includes(rule.id))).map((rule) => rule.id);
  if (left.length) throw new Error(`No group in the skill for ${left.join(", ")}: add it to GROUPS in review/checks/sql_rules.ts`);
  const row = (id: string) => { const rule = RULES.find((r) => r.id === id)!; return `- \`${rule.id}\` (${MARK[rule.level]}). ${rule.rule} **Instead:** ${rule.instead}`; };
  return `---
name: write-sql
description: Use before writing or changing any SQL in db/ or a query built in plugin/src: a route, a macro, a view, a site adapter, a build step.
---

# Write SQL by alok's rules

This file is made from \`plugin/review/sql_rules.json\` by \`npm run rules\`. Change a rule there, never here.

Three things hold you to these rules. A hook answers when you write a \`.sql\` file in a session on a computer (cloud sessions load no hooks). \`npm run review -- sql --strict\`, a
part of \`npm run verify\`, stops a merge for the lines your branch wrote. The reviewer cites these ids. Where a rule truly does not hold, end the line with \`-- review: allow\` and the
measured reason.

${GROUPS.map(([title, ids]) => `## ${title}\n\n${ids.map(row).join("\n")}`).join("\n\n")}

What was slow here and why, and how to judge what no pattern can see, is in \`review-sql\`. A mistake alok points out becomes a row in the rules file with a planted fault in
\`plugin/test/review.test.ts\`, the same day.
`;
}
