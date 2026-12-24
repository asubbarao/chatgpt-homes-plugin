// The golden prompts through a model that has no API to call: a Claude session, which costs nothing beyond the plan it runs on.
// It is the model loop of docs/evaluation/agentic.md, with the model's answers carried by file instead of by request:
//   tsx evals/relay.ts offer            what the model is given: instructions, the skill, the tools, and each conversation's first words
//   tsx evals/relay.ts step moves.json  plays every conversation as far as moves.json goes, and prints what the model sees next
//   tsx evals/relay.ts grade moves.json the checks that need no judge (grade.ts), by kind, and the whole record in logs/
// moves.json is { "<id>": [step, ...] }, where a step is { "calls": [{ "tool", "args" }] } or { "text": "the reply" }, which ends a turn.
// The model must not see evals/golden: it gets only what `offer` and `step` print. It is not ChatGPT's model, so this shows whether the
// wording can be followed, not what ChatGPT does with it. EVAL_SPLIT as in promptfoo.ts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { grade, type Call, type Turn } from "./grade.js";
import { MadeUpHomes } from "./homes.js";
import { rows } from "./promptfoo.js";

type Step = { calls?: { tool: string; args: Record<string, unknown> }[]; text?: string };
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const skill = () => ["SKILL.md", "references/who-is-asking.md"].map((file) => readFileSync(`${ROOT}/plugins/homes/skills/find-homes/${file}`, "utf8")).join("\n\n").replace(/^---[\s\S]*?\n---\n/, "").replaceAll("homes:", "");
const chosen = () => { const split = process.env.EVAL_SPLIT ?? "tune"; return rows().filter((row) => split === "all" || row.split === split); };
const cut = (answer: unknown, most: number) => { const text = JSON.stringify(answer) ?? ""; return text.length > most ? `${text.slice(0, most)}… (cut, ${text.length} characters)` : text; };

const [how, file] = process.argv.slice(2);
let out = ""; // written whole before the process ends: a pipe takes 64 KB at a time, and an exit cuts off the rest
const homes = await MadeUpHomes.create(), places = await Places.open(ROOT);
async function connect() {
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "evals", version: "0" });
  await createServer(homes, undefined, places).connect(far);
  await client.connect(near);
  return client;
}

// One conversation as far as its steps go. `waits`: the turn the model has to go on with, or null when the conversation is over.
async function play(says: string[], steps: Step[]) {
  const client = await connect(), turns: Turn[] = [];
  let at = 0;
  try {
    for (const say of says) {
      const turn: Turn = { say, calls: [], text: "" };
      let ended = false;
      for (; at < steps.length && !ended; at += 1) {
        const step = steps[at]!;
        for (const { tool, args } of step.calls ?? []) {
          const call: Call = { tool, args: args ?? {}, error: false, answer: null };
          try {
            const { structuredContent, isError, content } = await client.callTool({ name: tool, arguments: call.args });
            Object.assign(call, { error: Boolean(isError), answer: structuredContent ?? (isError ? { error: content } : null) });
          } catch (error) { Object.assign(call, { error: true, answer: { error: String(error) } }); }
          turn.calls.push(call);
        }
        if (typeof step.text === "string") { turn.text = step.text; ended = true; }
      }
      if (!ended) return { turns, waits: turn };
      turns.push(turn);
    }
    return { turns, waits: null };
  } finally { await client.close(); }
}

if (how === "offer") {
  const client = await connect();
  const tools = (await client.listTools()).tools.filter((t) => (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility?.includes("model") ?? true)
    .map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }));
  out = JSON.stringify({ instructions: ["You are a helpful assistant in a chat app. You have a plugin called homes.", client.getInstructions(), skill()].join("\n\n"), tools, conversations: chosen().map((row) => ({ id: row.id, say: row.turns[0]!.say })) });
} else if (how === "step" || how === "grade") {
  const moves = JSON.parse(readFileSync(file!, "utf8")) as Record<string, Step[]>, record: object[] = [], seen: object[] = [];
  const tally = new Map<string, [number, number]>();
  for (const row of chosen()) {
    const { turns, waits } = await play(row.turns.map((t) => t.say), moves[row.id] ?? []);
    const told = (turn: Turn, most: number) => ({ person: turn.say, calls: turn.calls.map((c) => ({ tool: c.tool, args: c.args, answer: cut(c.answer, /^(show|compare)_/.test(c.tool) ? most * 3 : most) })), ...(turn.text ? { you_replied: turn.text } : {}) });
    if (waits) seen.push({ id: row.id, before: turns.map((turn) => told(turn, 1500)), now: told(waits, 12_000) });
    if (how === "grade") {
      const checks = waits ? [{ what: "tools", pass: false, reason: "the conversation was not finished" }] : row.turns.flatMap(({ expect }, i) => grade(expect, turns[i]!, turns.slice(0, i)).map((c) => ({ ...c, reason: `turn ${i + 1}: ${c.reason}` })));
      const failed = checks.filter((c) => !c.pass), [pass, all] = tally.get(row.kind) ?? [0, 0];
      tally.set(row.kind, [pass + (failed.length ? 0 : 1), all + 1]);
      record.push({ id: row.id, kind: row.kind, split: row.split, pass: !failed.length, failed: failed.map((c) => `${c.what}, ${c.reason}`), turns });
      if (failed.length) console.log(`FAILED ${row.id}\n${failed.map((c) => `  ${c.what}, ${c.reason.slice(0, 600)}`).join("\n")}`);
    }
  }
  if (how === "step") out = JSON.stringify({ waiting: seen.length, conversations: seen });
  else {
    const all = [...tally.values()].reduce(([a, b], [pass, n]) => [a + pass, b + n], [0, 0]);
    for (const [kind, [pass, n]] of tally) console.log(`${kind.padEnd(14)} ${pass} of ${n}`);
    console.log(`${"all".padEnd(14)} ${all[0]} of ${all[1]}, by tool calls alone; no judge read the replies`);
    mkdirSync(`${ROOT}/logs`, { recursive: true });
    writeFileSync(`${ROOT}/logs/prompts-${process.env.EVAL_MODEL ?? "claude"}.json`, JSON.stringify(record, null, 1));
  }
} else { console.error("offer, step <moves.json> or grade <moves.json>"); process.exitCode = 2; }
process.stdout.write(`${out}\n`, () => process.exit()); // the database process ends with this one
