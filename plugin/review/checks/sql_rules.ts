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

// The lines of a SQL file with every comment blanked, and (unless `texts` is kept) what stands between quotes blanked too, so a word in a
// comment or in a text is never taken for SQL. Lines keep their numbers. A text or a /* comment */ may run over several lines.
export function code(sql: string, texts = false): string[] {
  let out = "", inside: "'" | '"' | "/*" | "--" | "" = "";
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!, two = sql.slice(i, i + 2);
    if (c === "\n") { out += c; if (inside === "--") inside = ""; continue; }
    if (inside === "--") out += " ";
    else if (inside === "/*") { out += " "; if (two === "*/") { out += " "; i++; inside = ""; } }
    else if (inside) {
      if (c !== inside) out += texts ? c : " ";
      else if (sql[i + 1] === inside) { out += texts ? two : "  "; i++; }
      else { out += c; inside = ""; }
    } else if (two === "--" || two === "/*") { out += "  "; i++; inside = two; }
    else { out += c; if (c === "'" || c === '"') inside = c; }
  }
  return out.split("\n");
}

type Custom = (bare: string[], raw: string[]) => number[];
// The checks a single line cannot answer. Each gives the numbers of the lines at fault.
const CUSTOM: Record<string, Custom> = {
  // ORDER BY may stand on the same line or on one of the three before it.
  limit_one: (bare) => bare.flatMap((line, i) => /\bLIMIT\s+1\b(?!\s*\d)/i.test(line) && !/\bORDER\s+BY\b/i.test(bare.slice(Math.max(i - 3, 0), i + 1).join(" ")) ? [i + 1] : []),
  // The reason is a comment on the line or on the one above. The third in one statement is at fault whatever it says.
  materialized_reason: (bare, raw) => {
    let seen = 0;
    return bare.flatMap((line, i) => {
      const has = /\bAS\s+MATERIALIZED\b/i.test(line), reason = /--\s*\S/.test(raw[i]!) || /^\s*--\s*\S/.test(raw[i - 1] ?? "");
      if (has) seen++;
      const fault = has && (!reason || seen > 2);
      if (line.includes(";")) seen = 0;
      return fault ? [i + 1] : [];
    });
  },
};

// Every line of one SQL file that breaks a rule which checks itself. `only` keeps some line numbers (those a branch wrote).
export function judge(path: string, sql: string, only?: Set<number>): Hit[] {
  const raw = sql.split("\n"), bare = code(sql), withTexts = code(sql, true), hits: Hit[] = [];
  for (const rule of RULES) {
    if (!(rule.pattern || rule.custom) || !new RegExp(rule.files ?? DB.source).test(path)) continue;
    const pattern = rule.pattern ? new RegExp(rule.pattern, "i") : undefined, lines = rule.on === "text" ? withTexts : bare;
    const found = pattern ? lines.flatMap((line, i) => (pattern.test(line) ? [i + 1] : [])) : CUSTOM[rule.id]!(bare, raw);
    for (const line of found) if (!only || only.has(line)) hits.push({ id: rule.id, level: rule.level, line, text: raw[line - 1]!.trim().slice(0, 300), say: say(rule) });
  }
  return hits;
}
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
