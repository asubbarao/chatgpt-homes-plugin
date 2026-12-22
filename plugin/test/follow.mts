// Asks a running server one question and follows it the way the list in the chat does, until everything has landed.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SearchResult, Update } from "../src/homes.js";

export async function connect(): Promise<Client> {
  const client = new Client({ name: "live-test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(process.env.MCP_URL ?? "http://127.0.0.1:3000/mcp")));
  return client;
}

export async function follow(client: Client, args: Record<string, unknown>) {
  const call = async (name: string, input: Record<string, unknown>) => {
    const answer = await client.callTool({ name, arguments: input }, undefined, { timeout: 180_000 });
    if (answer.isError) throw new Error(`${name}: ${JSON.stringify(answer.content)}`);
    return answer;
  };
  const search = async () => (await call("search_homes", args)).structuredContent as SearchResult;
  const { city, state, zip_code, zip_codes, looking_to, limit, ...asked } = args;
  const first = await search();
  let update: Update | undefined, shown: Record<string, string> = {}, updates = 0;
  for (let marker = first.marker; !update?.done; marker = update.marker, updates += 1) {
    const next = await call("homes_updates", { ...asked, search: { city, state, zip_code, zip_codes, looking_to, marker }, shown, ...(limit ? { limit } : {}) });
    update = next.structuredContent as Update;
    shown = { ...shown, ...(next._meta?.versions as Record<string, string>) };
  }
  return { first, updates, last: await search() };
}
