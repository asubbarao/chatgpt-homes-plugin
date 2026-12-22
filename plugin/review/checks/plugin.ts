// Read off the server itself, as ChatGPT gets it. The rule numbers are those of docs/research/plugin-docs/rules-part-a.md (A)
// and rules-part-b.md (B). test/contract.test.ts already fails on missing hints, schemas and directory limits.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DuckDBInstance } from "@duckdb/node-api";
import { Homes } from "../../src/homes.js";
import { createServer } from "../../src/server.js";
import { lead, type Check, type Lead } from "../lib.js";

const SERVER = "plugin/src/server.ts";
type Schema = { description?: string; properties?: Record<string, Schema>; items?: Schema; default?: unknown };
export type Tool = { name: string; description?: string; inputSchema: Schema; annotations?: { openWorldHint?: boolean }; _meta?: Record<string, unknown> };
export type Offer = { tools: Tool[]; instructions: string };

async function offered(): Promise<Offer> {
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "review", version: "0" });
  await createServer(new Homes(await DuckDBInstance.create(":memory:"))).connect(far); // only asked what it offers, so no tables are needed
  await client.connect(near);
  try { return { tools: (await client.listTools()).tools as unknown as Tool[], instructions: client.getInstructions() ?? "" }; } finally { await client.close(); }
}

const undescribed = (schema: Schema, at = ""): string[] => Object.entries(schema.properties ?? {}).flatMap(([name, inner]) => {
  const here = at ? `${at}.${name}` : name;
  return [...(inner.description ? [] : [here]), ...undescribed(inner, here), ...undescribed(inner.items ?? {}, `${here}[]`)];
});

export function offerLeads({ tools, instructions }: Offer): Lead[] {
  const say = (text: string, ask: string) => lead(SERVER, 0, text, ask);
  return tools.flatMap((tool) => {
    const ui = tool._meta?.ui as { visibility?: string[] } | undefined, forModel = ui?.visibility?.includes("model") ?? true;
    if (!forModel) return [];
    const missing = undescribed(tool.inputSchema);
    return [
      ...(missing.length ? [say(`${tool.name}: ${missing.join(", ")}`, "B2.4: every input says what it means. Which of these could the model fill in wrongly?")] : []),
      ...["invoking", "invoked"].filter((when) => { const text = tool._meta?.[`openai/toolInvocation/${when}`]; return typeof text !== "string" || text.length > 64; })
        .map((when) => say(`${tool.name}: ${when}`, "A32: a status line of at most 64 characters is missing here.")),
      ...(tool.annotations?.openWorldHint === false ? [say(`${tool.name} says openWorldHint: false`, "A25: follow its handler to the end. Does any path fetch from the web? Then it is true.")] : []),
    ];
  }).concat(say(instructions.slice(0, 512), "A18: ChatGPT may weigh only these first 512 characters. Is what matters most in them?"));
}
export const offer: Check = async () => offerLeads(await offered());
