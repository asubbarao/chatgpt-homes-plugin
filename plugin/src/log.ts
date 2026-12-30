// What the server says about itself: one JSON line per event on standard output, which the host keeps. The fields, and what
// must never be among them (what was asked, addresses, home ids), are in docs/evaluation/telemetry.md. Nothing reads these
// lines to decide anything.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { JSONRPCMessage, McpServer, RequestId, Transport } from "@modelcontextprotocol/server";

export type Event = Record<string, string | number | boolean | string[] | null | undefined>;
type Severity = "INFO" | "WARN" | "ERROR";
export const VERSION = process.env.SERVICE_VERSION || "dev";

export function log(event_name: string, fields: Event, severity_text: Severity = "INFO") {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), severity_text, event_name, "service.version": VERSION, ...fields }));
}

const kindOf = (error: unknown) => (error instanceof Error ? error.constructor.name : "_OTHER");
// Why something failed, without what it was working on: errors of DuckDB and Node quote addresses and values after their first words.
export function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return /^the site (answered \d+|refused \([^)]*\))/.exec(text)?.[0] ?? /^[A-Z][A-Za-z ]{1,40} Error(?=:)/.exec(text)?.[0] ?? kindOf(error);
}

// What ended the whole server, and the line of ours it came from: never its message, which can quote what was asked.
export function crashed(error: unknown) {
  const at = error instanceof Error ? /\((?:file:\/\/)?([^()\s]*\/src\/[^()\s]+)\)/.exec(error.stack ?? "")?.[1] : undefined;
  log("server.crash", { "error.type": reason(error), at: at && basename(at) }, "ERROR");
}

// The memory this container holds that cannot be given back, all its processes together. The host ends one of them when it goes past
// its limit. Nothing where there is no container, as on a Mac.
export function memoryHeld(file = "/sys/fs/cgroup/memory.stat"): number | undefined {
  try { return Math.round(Number(/^anon (\d+)$/m.exec(readFileSync(file, "utf8"))![1]) / 1e6); } catch { return undefined; }
}

// The database processes that run now, by number, with the part of the server each is (src/quack.ts).
export const PARTS = new Map<number, "homes" | "sql">();
// The same memory by part: which one grows cannot be told from the whole. Nothing where the system does not say.
export function memoryByPart(status = (pid: number) => readFileSync(`/proc/${pid}/status`, "utf8")): Record<string, number> {
  const held: Record<string, number> = {};
  for (const [pid, part] of [[process.pid, "front"], ...PARTS] as const) {
    try {
      const field = `memory_${part}_mb`, kb = Number(/^RssAnon:\s+(\d+) kB$/m.exec(status(pid))![1]);
      held[field] = (held[field] ?? 0) + Math.round(kb * 1024 / 1e6);
    } catch { /* it ended just now, or this is a Mac */ }
  }
  return held;
}

// The SDK turns whatever a tool throws into an ordinary answer. This tells `threw` first, so that our own mistakes can be told apart.
export function noteThrows(server: McpServer, threw: (request: RequestId, error: unknown) => void) {
  const register = server.registerTool.bind(server) as (name: string, config: object, handler: (...given: any[]) => unknown) => unknown;
  server.registerTool = ((name: string, config: { inputSchema?: { shape: object } }, handler: (...given: any[]) => unknown) => {
    FIELDS.set(name, Object.keys(config.inputSchema?.shape ?? {}));
    return register(name, config, async (...given: any[]) => {
      try { return await handler(...given); } catch (error) { threw(given.at(-1).mcpReq.id, error); throw error; }
    });
  }) as typeof server.registerTool;
}

type Asked = { id?: RequestId; method?: string; params?: { name?: unknown; arguments?: object; clientInfo?: { name?: unknown } } };
const short = (name: unknown) => (typeof name === "string" ? name.slice(0, 80) : undefined); // the caller chooses it
const size = (list: unknown) => (Array.isArray(list) ? list.length : undefined);

// The fields the SDK found wrong, from its "field.part: what is wrong, other: ...": only names the tool itself has, since the rest can quote
// what was asked.
const FIELDS = new Map<string, string[]>();
const wrong = (tool: string | undefined, text = "") => [...new Set([...text.matchAll(/[:,] (\w+)(?:\.[^:]*)?: /g)].map(([, field]) => field!))]
  .filter((field) => FIELDS.get(tool ?? "")?.includes(field));

// The numbers in a tool's answer that say how it went. A tool without one of them has no such field.
function numbers(found: Record<string, any> = {}): Event {
  return {
    "homes.returned": size(found.homes) ?? (found.home ? 1 : undefined), "homes.total_matches": found.total_matches,
    "homes.still_loading": size(found.still_loading), "homes.could_not_read": size(found.could_not_read), "homes.partial": found.coverage?.partial,
    "homes.zip_codes_fitting": found.zip_codes_fitting,
  };
}

// One line for each request in `body`, when its answer is sent or when the caller leaves first. Call before the transport is connected.
export function watch(body: unknown, transport: Transport, client: string | undefined) {
  const began = performance.now(), request_id = crypto.randomUUID(), threw = new Map<RequestId, unknown>();
  const open = new Map(([body].flat() as Asked[]).flatMap((asked) => (asked?.id !== undefined && asked.method ? [[asked.id, asked]] : [])));
  const end = (id: RequestId, outcome?: "cancelled", answer?: { result?: Record<string, any>; error?: { code: number } }) => {
    const asked = open.get(id);
    if (!asked) return;
    open.delete(id);
    const about: Event = {
      "mcp.method.name": short(asked.method), request_id, duration_ms: Math.round(performance.now() - began),
      "client.name": short(asked.params?.clientInfo?.name) ?? short(client),
    };
    if (asked.method !== "tools/call") return log("mcp.request", { ...about, outcome: outcome ?? (answer?.error ? "error" : "ok"), "error.type": answer?.error
      && String(answer.error.code) });
    const result = answer?.result, failed = answer?.error || result?.isError, broke = threw.has(id);
    const said: string | undefined = result?.content?.[0]?.text, misfit = !result?._meta?.why && said?.startsWith("Input validation error");
    const how = outcome ?? (!failed ? "ok" : broke ? "exception" : "tool_error");
    log("mcp.tool_call", {
      ...about, "gen_ai.tool.name": short(asked.params?.name), outcome: how,
      // The SDK's own refusals, such as input that does not match the schema, are the code they stand for; ours say why in a fixed word.
      "error.type": how === "exception" ? kindOf(threw.get(id)) : how === "tool_error"
        ? (answer?.error ? String(answer.error.code) : misfit ? "-32602" : result?._meta?.why ?? "_OTHER") : undefined,
      "homes.refused": how === "tool_error" && misfit ? wrong(short(asked.params?.name), said) : undefined,
      "homes.asked": Object.keys(asked.params?.arguments ?? {}).filter((field) => /^[a-z_]{1,30}$/.test(field)),
      memory_mb: memoryHeld(), ...memoryByPart(),
      ...(how === "ok" ? numbers(result?.structuredContent) : {}),
    }, how === "exception" ? "ERROR" : how === "tool_error" ? "WARN" : "INFO");
  };
  const send = transport.send.bind(transport);
  transport.send = (message: JSONRPCMessage, options) => {
    if ("id" in message && message.id !== undefined && ("result" in message || "error" in message)) end(message.id, undefined, message);
    return send(message, options);
  };
  return { threw: (id: RequestId, error: unknown) => { threw.set(id, error); }, left: () => { for (const id of [...open.keys()]) end(id, "cancelled"); } };
}
