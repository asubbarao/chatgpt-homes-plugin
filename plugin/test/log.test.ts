// What the server writes about itself: that each call leaves one line saying how it went, and nothing of what was asked.
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Homes } from "../src/homes.js";
import { reason, watch } from "../src/log.js";
import { Refused, taskRunner } from "../src/runner.js";
import { createServer } from "../src/server.js";
import { database } from "./database.js";

let homes: Homes;
beforeAll(async () => { homes = new Homes(await database()); });
afterEach(() => { vi.restoreAllMocks(); });

const written = () => { const out = vi.spyOn(console, "log").mockImplementation(() => undefined); return () => out.mock.calls.map(([line]) => JSON.parse(line as string)); };
// One request, as index.ts handles it. Without `answers` the caller leaves before there is an answer.
async function ask(params: Record<string, unknown>, from = homes, method = "tools/call", answers = true) {
  const lines = written(), body = { jsonrpc: "2.0" as const, id: 7, method, params }, [near, far] = InMemoryTransport.createLinkedPair();
  const watched = watch(body, far, "openai-mcp"), answered = new Promise((heard) => { near.onmessage = heard; });
  if (answers) { await createServer(from, watched.threw).connect(far); await near.start(); await near.send(body); await answered; }
  watched.left();
  return lines();
}

test("a call that answers leaves one line, with its counts and the names of the fields used, not their values", async () => {
  const lines = await ask({ name: "search_homes", arguments: { city: "Secretville", state: "TX", looking_to: "rent", other_wishes: ["near my mother"] } });
  // one line for the call, and one for where the search's time went
  expect(lines.map((l) => l.event_name)).toEqual(["search.rank", "mcp.tool_call"]);
  expect(lines[0]).toMatchObject({ areas: 1, homes: 0, matches: 0, merge_ms: expect.any(Number), rank_ms: expect.any(Number) });
  expect(lines[1]).toMatchObject({ event_name: "mcp.tool_call", severity_text: "INFO", "gen_ai.tool.name": "search_homes", "client.name": "openai-mcp", outcome: "ok",
    "homes.returned": 0, "homes.total_matches": 0, "homes.still_loading": 0, "homes.asked": ["city", "state", "looking_to", "other_wishes"] });
  expect(JSON.stringify(lines)).not.toMatch(/secretville|mother|TX/i);
});

test("input that does not fit the schema, input we turn down, and our own mistake are told apart", async () => {
  expect((await ask({ name: "search_homes", arguments: { state: 5 } }))[0]).toMatchObject({ outcome: "tool_error", "error.type": "-32602", severity_text: "WARN" });
  vi.restoreAllMocks();
  expect((await ask({ name: "get_home", arguments: { home_id: "nope" } }))[0]).toMatchObject({ outcome: "tool_error", "error.type": "_OTHER" });
  vi.restoreAllMocks();
  const broken = new Homes(null as never);
  expect((await ask({ name: "get_home", arguments: { home_id: "a" } }, broken))[0]).toMatchObject({ outcome: "exception", "error.type": "TypeError", severity_text: "ERROR" });
});

test("a caller who leaves first, and a request that is no tool call, leave a line too", async () => {
  expect((await ask({ name: "search_homes", arguments: {} }, homes, "tools/call", false))[0]).toMatchObject({ outcome: "cancelled" });
  vi.restoreAllMocks();
  expect((await ask({}, homes, "tools/list"))[0]).toMatchObject({ event_name: "mcp.request", "mcp.method.name": "tools/list", outcome: "ok" });
});

test("a fetch that ends leaves a line that does not name the page", async () => {
  const lines = written(), runner = await taskRunner(await database(), async ({ task }) => { if (task.endsWith("no")) throw new Refused(403, new Date(Date.now() + 1000)); });
  const task = (name: string, source: string) => ({ task: `page|https://site.example/secretville-tx/${name}`, source, area: null, label: "x", detail: {}, place: 1 });
  await runner.ask([task("yes", "xome"), task("no", "rentable")]);
  await vi.waitFor(() => expect(lines()).toHaveLength(2));
  expect(lines().sort((a, b) => a.source.localeCompare(b.source))).toMatchObject([
    { event_name: "fetch.task", source: "rentable", kind: "page", state: "failed", refused: true, error: "the site refused (403)", severity_text: "WARN" },
    { event_name: "fetch.task", source: "xome", kind: "page", state: "done", refused: false, waited_ms: expect.any(Number), duration_ms: expect.any(Number) }]);
  expect(JSON.stringify(lines())).not.toMatch(/secretville|https/);
});

test("the reason of a failure quotes no address", () => {
  expect(reason(new Error("the site answered 502"))).toBe("the site answered 502");
  expect(reason(new Error("IO Error: could not open https://site.example/austin-tx"))).toBe("IO Error");
  expect(reason(new TypeError("no 78704"))).toBe("TypeError");
});

test("a call to a tool that does not exist is a failed call, with the code the caller got", async () => {
  const [line] = await ask({ name: "buy_home", arguments: {} });
  expect(line).toMatchObject({ event_name: "mcp.tool_call", severity_text: "WARN", "gen_ai.tool.name": "buy_home", outcome: "tool_error", "error.type": expect.stringMatching(/^-32\d{3}$/) });
});
