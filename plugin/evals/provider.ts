// How evals/promptfooconfig.yaml runs one case. A file of its own, because Promptfoo sees no other export beside a default one.
import { fileURLToPath } from "node:url";
import { converse } from "./chat.js";
import type { Turn } from "./grade.js";
import { Places } from "../src/query.js";
import { MadeUpHomes } from "./homes.js";
import { rows } from "./promptfoo.js";

// What the judge reads. Long tool answers are cut, as a judge needs the facts of a few homes, not all of them. The homes the
// person sees are kept whole.
const most = (tool: string) => (tool === "show_homes" || tool === "compare_homes" ? 30_000 : 6000);
const transcript = (turns: Turn[]) => turns.map((turn, i) => [`## Turn ${i + 1}`, `Person: ${turn.say}`,
  ...turn.calls.map((call) => `Tool ${call.tool} ${JSON.stringify(call.args)}\nAnswer: ${(JSON.stringify(call.answer) ?? "").slice(0, most(call.tool))}`), `Assistant: ${turn.text}`].join("\n")).join("\n\n");

let plugin: Promise<[MadeUpHomes, Places]> | undefined;
export default class Conversation {
  private readonly model: string;
  constructor({ config }: { config?: { model?: string } } = {}) { this.model = process.env.EVAL_MODEL || config?.model || "gpt-6.2-sol"; }
  id() { return `homes-plugin:${this.model}`; }
  async callApi(_prompt: string, { vars }: { vars: { id: string } }) {
    try {
      const row = rows().find((r) => r.id === vars.id)!;
      const [homes, places] = await (plugin ??= Promise.all([MadeUpHomes.create(), Places.open(undefined, undefined, fileURLToPath(new URL("../..", import.meta.url)))]));
      const { turns, usage } = await converse(row.turns.map((t) => t.say), homes, places, this.model);
      return { output: transcript(turns), metadata: { turns }, tokenUsage: { ...usage, total: usage.prompt + usage.completion } };
    } catch (error) { return { error: String(error) }; }
  }
}
