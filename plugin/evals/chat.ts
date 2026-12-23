// One conversation from the golden set, held with a model that has the plugin's tools. This is the middle one of the three
// levels in docs/evaluation/agentic.md: the model and the plugin are real, the chat around them is not ChatGPT's.
import { readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Homes } from "../src/homes.js";
import type { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import type { Call, Turn } from "./grade.js";

const STEPS = 12; // answers of the model within one turn; a conversation that needs more is going in circles
// The skill with the page it refers to: this model has no way to open a file.
const skill = () => ["SKILL.md", "references/who-is-asking.md"].map((file) => readFileSync(new URL(`../../plugins/homes/skills/find-homes/${file}`, import.meta.url), "utf8")).join("\n\n").replace(/^---[\s\S]*?\n---\n/, "").replaceAll("homes:", "");
type Tool = { type: "function"; name: string; description?: string; parameters: object; strict: false };
type Item = { type: string; name?: string; arguments?: string; call_id?: string; content?: { type: string; text?: string }[] };
export type Reply = { id: string; output: Item[]; usage?: { input_tokens: number; output_tokens: number } };
export type Ask = (request: { model: string; instructions: string; input: object[]; tools: Tool[]; previous_response_id?: string }) => Promise<Reply>;

// OpenAI's Responses API. A busy or failing server is asked again twice.
export const openai: Ask = async (request) => {
  for (let tries = 1; ; tries += 1) {
    const answer = await fetch(`${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"}/responses`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify(request),
    });
    if (answer.ok) return await answer.json() as Reply;
    const said = await answer.text();
    if (tries === 3 || (answer.status !== 429 && answer.status < 500)) throw new Error(`the model answered ${answer.status}: ${said.slice(0, 300)}`);
    await new Promise((again) => setTimeout(again, 5000 * tries));
  }
};

export async function converse(says: string[], homes: Homes, places: Places, model: string, ask: Ask = openai) {
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "evals", version: "0" });
  await createServer(homes, undefined, places).connect(far);
  await client.connect(near);
  try {
    // Only the tools ChatGPT may call; the others are for the view.
    const tools = (await client.listTools()).tools.filter((t) => (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility?.includes("model") ?? true)
      .map((t): Tool => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema, strict: false }));
    const instructions = ["You are a helpful assistant in a chat app. You have a plugin called homes.", client.getInstructions(), skill()].join("\n\n");
    const usage = { prompt: 0, completion: 0 }, turns: Turn[] = [];
    let previous: string | undefined;
    for (const say of says) {
      const calls: Call[] = [];
      let input: object[] = [{ role: "user", content: say }], text = "";
      for (let step = 0; input.length; step += 1) {
        if (step === STEPS) throw new Error(`no answer after ${STEPS} steps`);
        const reply = await ask({ model, instructions, input, tools, ...(previous ? { previous_response_id: previous } : {}) });
        previous = reply.id;
        usage.prompt += reply.usage?.input_tokens ?? 0;
        usage.completion += reply.usage?.output_tokens ?? 0;
        text = reply.output.flatMap((item) => (item.type === "message" ? item.content ?? [] : [])).map((part) => part.text ?? "").join("");
        input = [];
        for (const item of reply.output.filter((i) => i.type === "function_call")) {
          const call: Call = { tool: item.name!, args: {}, error: false, answer: null };
          let output: unknown;
          try {
            call.args = JSON.parse(item.arguments || "{}");
            const { structuredContent, content, isError } = await client.callTool({ name: call.tool, arguments: call.args });
            Object.assign(call, { error: Boolean(isError), answer: structuredContent ?? null });
            output = { structuredContent, content }; // what ChatGPT passes to the model; _meta goes to the view alone
          } catch (error) { call.error = true; output = { error: String(error) }; }
          calls.push(call);
          input.push({ type: "function_call_output", call_id: item.call_id, output: JSON.stringify(output) });
        }
      }
      turns.push({ say, calls, text });
    }
    return { turns, usage };
  } finally { await client.close(); }
}
