// HTTP front door: POST to one address. A fresh server per request, so nothing about a conversation is kept.
import { availableParallelism } from "node:os";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { Homes } from "./homes.js";
import { Places } from "./query.js";
import { log, reason, VERSION, watch } from "./log.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1"; // 0.0.0.0 in a container, whose own front door is the only way in
const allowedHosts = ["localhost", "127.0.0.1", ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST] : [])];
// A request that a web page sends names the page's site. Only our own and ChatGPT's may; ChatGPT's servers and other programs name none.
const allowedOrigins = [...allowedHosts, "chatgpt.com"];
process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the repo folder: db/ holds the SQL, data/ the homes
mkdirSync("data", { recursive: true });
// DuckDB runs each query on one of Node's shared worker threads, and Node has four unless told otherwise. Fetches would then
// go four at a time whatever the control table allows, so npm start sets UV_THREADPOOL_SIZE.
if (!process.env.UV_THREADPOOL_SIZE) console.warn("UV_THREADPOOL_SIZE is not set: only four fetches can run at once. Use npm start.");
// READ_SITES=no answers from the homes already saved, for work without the network.
const homes = await Homes.open(process.env.HOMES_DB ?? "data/landed.duckdb", process.env.READ_SITES !== "no");
// The map's own tables, for ChatGPT to query: there once the static data has been derived (db/static/ask.sql).
// Opened twice, each a process of its own: what is outside a home's door never waits behind ChatGPT's questions, nor ends with one.
const [places, door] = existsSync("db/static/ask.sql") ? await Promise.all([Places.open(), Places.open()]) : [];

const app = createMcpExpressApp({ host, allowedHosts, allowedOrigins });
// MCP_PATH makes the address hard to guess while the server runs on somebody's own computer: it has no sign-in.
const path = process.env.MCP_PATH ?? "/mcp";
app.post(path, async (req, res) => {
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const watched = watch(req.body, transport, req.get("user-agent")?.split(/[/ ]/)[0]);
  const server = createServer(homes, watched.threw, places, door);
  res.on("close", () => { watched.left(); void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    log("mcp.request", { "mcp.method.name": "unknown", outcome: "error", "error.type": reason(error) }, "ERROR");
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "The server could not answer." }, id: null });
  }
});
app.all(path, (_req, res) => { res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }); });
// Healthy is when the homes and the map both answer a question. The version says which commit is running.
app.get("/health", async (_req, res) => {
  try {
    await Promise.all([homes.query("SELECT 1"), door?.ask("SELECT 1 AS up")]);
    res.json({ status: "ok", "service.version": VERSION });
  } catch (error) {
    log("health", { outcome: "error", "error.type": reason(error) }, "ERROR");
    res.status(503).json({ status: "failing", "service.version": VERSION });
  }
});
const listening = app.listen(port, host, (error?: Error) => {
  if (error) { // somebody else has the port
    log("server.start", { outcome: "error", "error.type": reason(error) }, "ERROR");
    console.error(error.message);
    return end(1);
  }
  console.log(`http://${host}:${port}`); // not the path: it may be a secret
  // How many threads the homes are worked out on: many more than there are processors, and they only get in each other's way.
  void homes.query<{ threads: number }>("SELECT current_setting('threads')::INTEGER AS threads").catch(() => []).then(([set]) =>
    log("server.start", { duration_ms: Math.round(performance.now()), threads: set?.threads ?? null, processors: availableParallelism() }));
});
function end(code: number) {
  places?.close();
  door?.close();
  process.exit(code);
}
// Asked to stop: no new questions, the answers under way are finished, and what takes longer than ten seconds is left.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => {
  if (stopping) return end(1); // asked twice
  stopping = true;
  log("server.stop", { signal });
  listening.close(() => end(0));
  listening.closeIdleConnections();
  setTimeout(() => end(0), 10_000).unref();
});
