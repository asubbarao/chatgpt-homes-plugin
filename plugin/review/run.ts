// npm run review -- [architecture] [correctness] [security] [plugin] [sql] [typescript] [limits] [--base origin/main]
// Prints the leads of each group of checks on this branch. A lead is a question, not a verdict, so most never fail a build.
// With --strict (as `npm run verify` runs it) the ones in STRICT do: each is a rule alok set, or a mistake that was made twice.
import { branch, onlyMoved, type Check } from "./lib.js";
import * as architecture from "./checks/architecture.js";
import * as correctness from "./checks/correctness.js";
import * as limits from "./checks/limits.js";
import * as plugin from "./checks/plugin.js";
import * as security from "./checks/security.js";
import * as sql from "./checks/sql.js";
import { BLOCK, checks as sqlRules } from "./checks/sql_rules.js";
import * as typescript from "./checks/typescript.js";

// One group per review skill. A new skill is a line here, a file in checks/ and a SKILL.md.
const GROUPS: Record<string, Record<string, Check>> = {
  architecture: { chosen_stack: architecture.chosen_stack, stack_taken_out: architecture.stack_taken_out, direct_duckdb: architecture.direct_duckdb },
  correctness: { gates_weakened: correctness.gates_weakened, swallowed_errors: correctness.swallowed_errors, untested_change: correctness.untested_change, queue_weakened: correctness.queue_weakened },
  security: { secrets: security.secrets, code_from_text: security.code_from_text, sql_from_text: security.sql_from_text, commands_in_sql: security.commands_in_sql },
  plugin: { offer: plugin.offer },
  sql: { null_in_not_in: sql.null_in_not_in, unstable_picks: sql.unstable_picks, or_in_queries: sql.or_in_queries, words_by_pattern: sql.words_by_pattern, whole_files: sql.whole_files, unreached_sql: sql.unreached_sql, ...sqlRules },
  typescript: { casts: typescript.casts, long_files: typescript.long_files },
  limits: { wide_lines: limits.wide_lines, sql_over_limit: limits.sql_over_limit },
};

const STRICT = ["stack_taken_out", "direct_duckdb", "secrets", "commands_in_sql", "untested_change", "queue_weakened", "wide_lines", "sql_over_limit", ...BLOCK];

const args = process.argv.slice(2), strict = args.includes("--strict"), broken: string[] = [];
if (strict) args.splice(args.indexOf("--strict"), 1);
const at = args.indexOf("--base"), base = at < 0 ? "origin/main" : args.splice(at, 2)[1];
const unknown = args.filter((name) => !(name in GROUPS));
if (!base || unknown.length) {
  console.error(`${unknown.length ? `No group named ${unknown.join(", ")}` : "--base needs a commit or branch"}. Groups: ${Object.keys(GROUPS).join(", ")}.`);
  process.exit(2);
}
const scope = branch(base);
console.log(`${scope.files.length} files changed since ${base}.`);
for (const group of args.length ? args : Object.keys(GROUPS)) for (const [name, check] of Object.entries(GROUPS[group]!)) {
  const leads = await check(scope), asks = Map.groupBy(leads, (l) => l.ask);
  console.log(`\n## ${group}: ${name}, ${leads.length} to look at`);
  const moved = (l: { file: string; line: number; text: string }) => { const f = scope.files.find((f) => f.path === l.file); return onlyMoved(l.text, f?.removed ?? [], f?.text.split("\n") ?? [], l.line); };
  // A line that was only moved, indented again or broken in two was not written by this branch, and one that says `review: allow` with its reason was looked at.
  const fresh = leads.filter((l) => !/review: allow \S/.test(l.text) && !moved(l));
  if (strict && fresh.length && STRICT.includes(name)) broken.push(name);
  for (const [ask, found] of asks) console.log(`${ask}\n${found.map((l) => `  ${l.file}${l.line ? `:${l.line}` : ""}  ${l.text}`).join("\n")}`);
}
if (broken.length) {
  console.error(`\nNot to be merged as it is: ${broken.join(", ")}. Put it right. Where the rule truly does not hold, end the line with a comment that says "review: allow" and why.`);
  process.exit(1);
}
