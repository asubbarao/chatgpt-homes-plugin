// The PreToolUse hook of .claude/settings.json: an agent is about to write or change a .sql file under db/. Reads the event on stdin and
// holds what is being written to the rules of review/sql_rules.json. A rule that stops a merge refuses the call and says what to write
// instead; one that is only pointed at lets the call through with a note. Anything else, or any error here, says nothing: the call goes on.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allowed, judge } from "./checks/sql_rules.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type Edit = { old_string?: string; new_string?: string; replace_all?: boolean };
type Event = { tool_name?: string; cwd?: string; tool_input?: Edit & { file_path?: string; content?: string; edits?: Edit[] } };
// The file as it will be after the call, judged whole so that a line is read with the lines around it. Only faults the file did not have
// already count: what stood there before is not this call's to answer for, as in `npm run review`.
export function answer(event: Event, root = ROOT): object | undefined {
  const input = event.tool_input ?? {}, given = input.file_path ?? "";
  if (!["Write", "Edit", "MultiEdit"].includes(event.tool_name ?? "") || !given.endsWith(".sql")) return;
  const file = isAbsolute(given) ? given : resolve(event.cwd ?? root, given), path = relative(root, file).replaceAll("\\", "/");
  if (!path.startsWith("db/")) return;
  const was = existsSync(file) ? readFileSync(file, "utf8") : "";
  const edit = (text: string, e: Edit) => (e.old_string === undefined ? text : e.replace_all ? text.replaceAll(e.old_string, e.new_string ?? "") : text.replace(e.old_string, () => e.new_string ?? ""));
  const now = input.content ?? (input.edits ?? [input]).reduce(edit, was);
  // A fault the file had before the call, on the same line of text, is passed over once for each time it stood there.
  const before = Map.groupBy(judge(path, was), (hit) => `${hit.id}|${hit.text}`);
  const hits = judge(path, now).filter((hit) => !allowed(hit.text) && !before.get(`${hit.id}|${hit.text}`)?.pop()), block = hits.filter((hit) => hit.level === "block");
  if (!hits.length) return;
  const reasons = [...new Set((block.length ? block : hits).map((hit) => `${hit.say} (${hit.text.slice(0, 80)})`))].join(" | ");
  return { hookSpecificOutput: block.length
    ? { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `SQL rules (skill write-sql): ${reasons} | If the rule truly does not hold, end the line with "-- review: allow" and the measured reason.` }
    : { hookEventName: "PreToolUse", additionalContext: `SQL rules (skill write-sql): ${reasons}` } };
}
if (process.argv[1]?.endsWith("sql_hook.ts")) {
  try { const out = answer(JSON.parse(readFileSync(0, "utf8"))); if (out) console.log(JSON.stringify(out)); } catch { /* a hook that fails must not stop the work */ }
}
