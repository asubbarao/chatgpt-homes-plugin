// The daily reading of the logs: silent on a good day, and names each fault on a bad one.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { findings } from "../evals/health.js";

const times = (n: number, line: object) => Array.from({ length: n }, () => line);
const call = (tool: string, more = {}) => ({ event_name: "mcp.tool_call", severity_text: "INFO", "gen_ai.tool.name": tool, outcome: "ok", duration_ms: 100, "service.version": "abc1234", ...more });
function read(lines: object[]) {
  const file = join(mkdtempSync(join(tmpdir(), "health-")), "day.jsonl");
  writeFileSync(file, ["npm start, not a log line", ...lines.map((line) => JSON.stringify(line))].join("\n"));
  return findings([file]).map((f) => f.finding);
}

test("a good day, a quiet day and a few slow calls are no finding", () => {
  expect(read([...times(30, call("search_homes", { "homes.total_matches": 9 })), ...times(3, call("show_homes", { duration_ms: 900 })), { event_name: "server.start", duration_ms: 2000 }])).toEqual([]);
  expect(read([])).toEqual([]);
});

test("each kind of fault is named, exceptions first", () => {
  expect(read([
    call("get_home", { outcome: "exception", "error.type": "TypeError", severity_text: "ERROR" }),
    ...times(25, call("show_homes", { duration_ms: 900 })),
    ...times(20, call("find_areas")), ...times(5, call("find_areas", { outcome: "tool_error" })),
    ...times(25, call("search_homes", { "homes.total_matches": 0 })),
    ...times(20, { event_name: "fetch.task", source: "xome", state: "failed", error: "the site answered 502" }),
    { event_name: "fetch.task", source: "rentable", state: "failed", refused: true },
    { event_name: "server.start", duration_ms: 12000 },
    { event_name: "data.ended", severity_text: "ERROR", serve: "serve_homes.sql", signal: "SIGKILL", why: "out of memory: the system ended it", under_way: ["homes /homes/merge 900 ms"] },
    { event_name: "data.out_of_memory", severity_text: "ERROR", under_way: ["homes /homes/rank 90 ms"], used_for: ["HASH_TABLE 250 MB"] },
    { event_name: "server.vanished", severity_text: "ERROR", under_way: ["homes /homes/merge 40 ms"] },
    call("get_home", { memory_mb: 950 }),
    { event_name: "map.source_down", severity_text: "WARN", files: ["disasters.csv"] },
    { event_name: "map.refresh", severity_text: "ERROR", step: "check" },
  ])).toEqual([
    "A database ran out of memory", "A process died: serve_homes.sql", "A process died: the whole server", "An error outside a tool: map.refresh", "Our code broke in get_home", "ChatGPT keeps calling find_areas wrongly", "Many searches find nothing",
    "The server is close to its memory limit", "The server restarts too often or slowly", "rentable refused us", "show_homes is slow", "xome is failing", "A map source could not be downloaded",
  ]);
});
