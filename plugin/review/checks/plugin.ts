// Read off the server itself, as ChatGPT gets it. The rule numbers are those of docs/research/plugin-docs/rules-part-a.md (A)
// and rules-part-b.md (B). test/contract.test.ts already fails on missing hints, schemas and directory limits.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Homes } from "../../src/homes.js";
import { Quack } from "../../src/quack.js";
import { createServer } from "../../src/server.js";
import { lead, type Check, type Lead } from "../lib.js";

const SERVER = "plugin/src/server.ts";
type Schema = { description?: string; type?: unknown; enum?: unknown; anyOf?: unknown; properties?: Record<string, Schema>; items?: Schema; default?: unknown };
export type Tool = { name: string; description?: string; inputSchema: Schema; annotations?: { openWorldHint?: boolean }; _meta?: Record<string, unknown> };
export type Offer = { tools: Tool[]; instructions: string };

async function offered(): Promise<Offer> {
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "review", version: "0" });
  await createServer(new Homes(new Quack("db/serve_homes.sql"))).connect(far); // only asked what it offers, so no process is ever started
  await client.connect(near);
  try { return { tools: (await client.listTools()).tools as unknown as Tool[], instructions: client.getInstructions() ?? "" }; } finally { await client.close(); }
}

// Every input with its place, whether it says what it means, and what it takes: its schema without the words and the lists.
type Input = { at: string; name: string; takes: string; said: boolean };
const inputs = (schema: Schema, at = ""): Input[] => Object.entries(schema.properties ?? {}).flatMap(([name, inner]) => {
  const here = at ? `${at}.${name}` : name, { description, properties: _, items: __, enum: ___, ...takes } = inner;
  return [{ at: here, name, takes: JSON.stringify(takes), said: Boolean(description) }, ...inputs(inner, here), ...inputs(inner.items ?? {}, `${here}[]`)];
});
// ChatGPT reads every tool before it reads the person, so an input explained in one place is explained in its copies (src/shapes.ts
// sends the words of a field once and leaves them off the copies), and so is the other end of a range: min_sqft beside max_sqft.
// A copy takes the same: same type, same limits. search_homes' limit is no copy of find_areas' limit. test/contract.test.ts holds
// all that is sent under a limit, so words are spent only where a name leaves room for a wrong guess.
// These names were read on 2026-12-24 and say it all. A new input that is not here and has no words is a lead.
const PLAIN = ["latitude", "longitude", "max_miles", "within_miles", "kind", "property_types", "min_bathrooms", "max_bathrooms", "min", "max", "home_id", "hoa_usd_month", "marker"];
const partner = (name: string) => name.replace(/^(min|max)_/, (_, end: string) => (end === "min" ? "max_" : "min_"));
const undescribed = (schema: Schema, all: Input[]): string[] =>
  inputs(schema).filter((one) => !one.said && !PLAIN.includes(one.name) && !all.some((other) => other.said && [one.name, partner(one.name)].includes(other.name) && other.takes === one.takes)).map((one) => one.at);

export function offerLeads({ tools, instructions }: Offer): Lead[] {
  const say = (text: string, ask: string) => lead(SERVER, 0, text, ask);
  const forModel = (tool: Tool) => (tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility?.includes("model") ?? true;
  const all = tools.filter(forModel).flatMap((tool) => inputs(tool.inputSchema));
  return tools.flatMap((tool) => {
    if (!forModel(tool)) return [];
    const missing = undescribed(tool.inputSchema, all);
    return [
      ...(missing.length ? [say(`${tool.name}: ${missing.join(", ")}`, "B2.4: every input says what it means. Which of these could the model fill in wrongly?")] : []),
      ...["invoking", "invoked"].filter((when) => { const text = tool._meta?.[`openai/toolInvocation/${when}`]; return typeof text !== "string" || text.length > 64; })
        .map((when) => say(`${tool.name}: ${when}`, "A32: a status line of at most 64 characters is missing here.")),
      ...(tool.annotations?.openWorldHint === false ? [say(`${tool.name} says openWorldHint: false`, "A25: follow its handler to the end. Does any path fetch from the web? Then it is true.")] : []),
    ];
  }).concat(say(instructions.slice(0, 512), "A18: ChatGPT may weigh only these first 512 characters. Is what matters most in them?"));
}
export const offer: Check = async () => offerLeads(await offered());
