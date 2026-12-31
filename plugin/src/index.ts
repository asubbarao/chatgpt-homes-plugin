// HTTP front door: POST to one address. A fresh server per request, so nothing about a conversation is kept.
import { availableParallelism } from "node:os";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { Homes } from "./homes.js";
import { crashed, log, memoryHeld, reason, VERSION, watch } from "./log.js";
import { endNotes, keepNotes, tellQuick } from "./recorder.js";
import { ICON, PAGES } from "./pages.js";
import { notesFor, savedIn } from "./saved.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1"; // 0.0.0.0 in a container, whose own front door is the only way in
// the second is how Railway asks a new version whether it is healthy
const allowedHosts = ["localhost", "127.0.0.1", ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST, "healthcheck.railway.app"] : [])];
// A request that a web page sends names the page's site. Only our own and ChatGPT's may; ChatGPT's servers and other programs name none.
const allowedOrigins = [...allowedHosts, "chatgpt.com"];
process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the repo folder: db/ holds the SQL, data/ the homes
// Whatever nobody caught ends the server, and the host starts it again. Before it listens nobody has asked anything, so then the message can be told too.
let listens = false;
process.on("uncaughtException", (error) => {
  crashed(error);
  endNotes(); // it was told why
  if (!listens) console.error(error.message);
  process.exit(1);
});
process.on("exit", (code) => { tellQuick(); log("server.exit", { code, up_s: Math.round(process.uptime()), memory_mb: memoryHeld() },
  code ? "ERROR" : "INFO"); });
if (!existsSync("db/static/data/ask/places.parquet")) throw new Error("There is no map of the country in db/static/data: is the volume there?");
const saved = savedIn();
keepNotes(notesFor(saved));
// READ_SITES=no answers from the homes already saved, for work without the network.
const homes = await Homes.open(saved, process.env.READ_SITES !== "no");
// SQL that ChatGPT writes runs in a second process (db/serve_sql.sql): it never holds up a search, nor ends one.
const places = await homes.places();

const app = createMcpExpressApp({ host, allowedHosts, allowedOrigins });
// MCP_PATH makes the address hard to guess while the server runs on somebody's own computer: it has no sign-in.
const path = process.env.MCP_PATH ?? "/mcp";
app.post(path, async (req, res) => {
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const watched = watch(req.body, transport, req.get("user-agent")?.split(/[/ ]/)[0]);
  const server = createServer(homes, watched.threw, places);
  res.on("close", () => { watched.left(); void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    log("mcp.request", { "mcp.method.name": "unknown", outcome: "error", "error.type": reason(error) }, "ERROR");
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "The server could not answer." }, id: null });
  }
});
app.all(path, (_req, res) => { res.status(405).set("Allow", "POST")
  .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }); });
// Healthy is when both database processes answer a question in time. The version says which commit is running, and the
// deployment which start of it: deploy/railway.sh waits for a new one.
const about = { "service.version": VERSION, ...(process.env.RAILWAY_DEPLOYMENT_ID ? { deployment: process.env.RAILWAY_DEPLOYMENT_ID } : {}) };
const inTime = <T>(asked: Promise<T>) => new Promise<T>((answered, failed) => {
  const late = setTimeout(() => failed(new Error("no answer within 15 seconds")), 15_000);
  void asked.then(answered, failed).finally(() => clearTimeout(late));
});
app.get("/health", async (_req, res) => {
  const parts = { homes: inTime(homes.threads()), sql: places.check() };
  const failing = (await Promise.all(Object.entries(parts).map(([part, asked]) => Promise.resolve(asked).then(() => [], (error: unknown) => {
    log("health", { part, outcome: "error", "error.type": reason(error) }, "ERROR");
    return [part];
  })))).flat();
  res.status(failing.length ? 503 : 200).json({ status: failing.length ? "failing" : "ok", ...about, ...(failing.length ? { failing } : {}) });
});
for (const [at, html] of Object.entries(PAGES)) app.get(at, (_req, res) => { res.type("html").send(html); });
app.get("/icon.png", (_req, res) => { res.type("png").set("Cache-Control", "public, max-age=86400").send(ICON); });
const listening = app.listen(port, host, (error?: Error) => {
  if (error) { // somebody else has the port
    log("server.start", { outcome: "error", "error.type": reason(error) }, "ERROR");
    console.error(error.message);
    return end(1);
  }
  listens = true;
  console.log(`http://${host}:${port}`); // not the path: it may be a secret
  // How many threads the homes are worked out on: many more than there are processors, and they only get in each other's way.
  void homes.threads().catch(() => null).then((threads) =>
    log("server.start", { duration_ms: Math.round(performance.now()), threads, processors: availableParallelism() }));
});
function end(code: number) {
  homes.close();
  places.close();
  endNotes();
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
