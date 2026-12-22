// HTTP front door: POST to one address. A fresh server per request, so nothing about a conversation is kept.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { Homes } from "./homes.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1"; // 0.0.0.0 in a container, whose own front door is the only way in
const allowedHosts = ["localhost", "127.0.0.1", ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST] : [])];
process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the repo folder: db/ holds the SQL, data/ the homes
mkdirSync("data", { recursive: true });
// DuckDB runs each query on one of Node's shared worker threads, and Node has four unless told otherwise. Fetches would then
// go four at a time whatever the control table allows, so npm start sets UV_THREADPOOL_SIZE.
if (!process.env.UV_THREADPOOL_SIZE) console.warn("UV_THREADPOOL_SIZE is not set: only four fetches can run at once. Use npm start.");
// READ_SITES=no answers from the homes already saved, for work without the network.
const homes = await Homes.open(process.env.HOMES_DB ?? "data/landed.duckdb", process.env.READ_SITES !== "no");

// One line per request says which tool was called and how long it took, never what was asked for.
const called = (message: { method?: string; params?: { name?: string; clientInfo?: { name?: string } } } | undefined) =>
  JSON.stringify([message?.method, message?.params?.name ?? message?.params?.clientInfo?.name].filter(Boolean).join(" ").slice(0, 80));

const app = createMcpExpressApp({ host, allowedHosts });
// MCP_PATH makes the address hard to guess while the server runs on somebody's own computer: it has no sign-in.
const path = process.env.MCP_PATH ?? "/mcp";
app.post(path, async (req, res) => {
  const server = createServer(homes);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const began = Date.now(), asked = [req.body].flat().map(called).join(", ");
  res.on("close", () => { console.log(`${asked} ${res.statusCode} ${Date.now() - began} ms`); void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "The server could not answer." }, id: null });
  }
});
app.all(path, (_req, res) => { res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }); });
app.get("/health", (_req, res) => { res.type("text").send("ok"); });
app.listen(port, host, () => console.log(`http://${host}:${port}${path}`));
