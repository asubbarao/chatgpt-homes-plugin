// HTTP front door: POST /mcp. A fresh server per request, so nothing about a conversation is kept.
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { Homes } from "./homes.js";
import { createServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);
const allowedHosts = ["localhost", "127.0.0.1", ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST] : [])];
// READ_SITES=no answers from the saved homes only, for work without the network.
const setup = process.env.READ_SITES === "no" ? undefined : fileURLToPath(new URL("../../db/load.sql", import.meta.url));
const homes = await Homes.open(process.env.HOMES_DB ?? "homes.duckdb", setup);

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
