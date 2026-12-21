// HTTP front door: POST /mcp. A fresh server per request, so nothing about a conversation is kept.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { Homes } from "./homes.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const allowedHosts = ["localhost", "127.0.0.1", ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST] : [])];
process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the repo folder: db/ holds the SQL, data/ the homes
mkdirSync("data", { recursive: true });
// DuckDB runs each query on one of Node's shared worker threads, and Node has four unless told otherwise. Fetches would then
// go four at a time whatever the control table allows, so npm start sets UV_THREADPOOL_SIZE.
if (!process.env.UV_THREADPOOL_SIZE) console.warn("UV_THREADPOOL_SIZE is not set: only four fetches can run at once. Use npm start.");
// READ_SITES=no answers from the homes already saved, for work without the network.
const homes = await Homes.open(process.env.HOMES_DB ?? "data/landed.duckdb", process.env.READ_SITES !== "no");

const app = createMcpExpressApp({ host: "127.0.0.1", allowedHosts });
app.post("/mcp", async (req, res) => {
  const server = createServer(homes);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_req, res) => { res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }); });
app.listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/mcp`));
