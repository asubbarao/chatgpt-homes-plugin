// The PreToolUse hook of .claude/settings.json: an agent is about to write or change a .sql file under db/. Reads the event on stdin and
// holds what is being written to the rules of review/sql_rules.json. A rule that stops a merge refuses the call and says what to write
// instead; one that is only pointed at lets the call through with a note. Anything else, or any error here, says nothing: the call goes on.
import { readFileSync } from "node:fs";
import { allowed, judge } from "./checks/sql_rules.js";

type Event = { tool_name?: string; cwd?: string; tool_input?: { file_path?: string; content?: string; new_string?: string; edits?: { new_string?: string }[] } };
export function answer(event: Event): object | undefined {
  const input = event.tool_input ?? {}, file = `/${(input.file_path ?? "").replaceAll("\\", "/")}`, at = file.lastIndexOf("/db/");
  const path = at < 0 ? "" : file.slice(at + 1);
  if (!["Write", "Edit", "MultiEdit"].includes(event.tool_name ?? "") || !path.endsWith(".sql")) return;
  const written = [input.content, input.new_string, ...(input.edits ?? []).map((edit) => edit.new_string)].filter((text): text is string => !!text).join("\n");
  const hits = judge(path, written).filter((hit) => !allowed(hit.text)), block = hits.filter((hit) => hit.level === "block");
  if (!hits.length) return;
  const reasons = [...new Set((block.length ? block : hits).map((hit) => `${hit.say} (${hit.text.slice(0, 80)})`))].join(" | ");
  return { hookSpecificOutput: block.length
    ? { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `SQL rules (skill write-sql): ${reasons} | If the rule truly does not hold, end the line with "-- review: allow" and the measured reason.` }
    : { hookEventName: "PreToolUse", additionalContext: `SQL rules (skill write-sql): ${reasons}` } };
}
if (process.argv[1]?.endsWith("sql_hook.ts")) {
  try { const out = answer(JSON.parse(readFileSync(0, "utf8"))); if (out) console.log(JSON.stringify(out)); } catch { /* a hook that fails must not stop the work */ }
}
