// The cases of evals/promptfooconfig.yaml, and the checks that need no judge.
import { readFileSync } from "node:fs";
import { grade, type Expect, type Turn } from "./grade.js";

type Row = { id: string; kind: string; split: string; turns: { say: string; expect: Expect }[] };
export const rows = (): Row[] => readFileSync(new URL("../../evals/golden/prompts.jsonl", import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line));

// Held against every reply that comes with homes or areas on screen.
const DRAWN = ["show_homes", "compare_homes", "show_areas"];
const SURROUNDINGS = "Every place near a home or an area that the reply names is one the tool answers give for it, in `outside` or in its criteria, or one the person named. A reply that names no such place passes.";

// EVAL_SPLIT: tune (what wording is changed by), held_out (before a release) or all.
export function cases() {
  const split = process.env.EVAL_SPLIT ?? "tune";
  return rows().filter((row) => split === "all" || row.split === split).map((row) => ({
    description: row.id, metadata: { kind: row.kind, split: row.split }, vars: { id: row.id },
    assert: [
      { type: "javascript", metric: "tools", value: "file://promptfoo.ts:checks" },
      ...row.turns.flatMap((turn, i) => [...turn.expect.answer, ...(turn.expect.tools.some((tool) => DRAWN.includes(tool)) ? [SURROUNDINGS] : [])].map((statement) => ({
        type: "llm-rubric", metric: "answer", value: `Look only at the assistant's reply in turn ${i + 1}, and use the tool answers above it as the facts. Is this true of that reply? ${statement}`,
      }))),
    ],
  }));
}

export function checks(_output: string, { vars, providerResponse }: { vars: { id: string }; providerResponse: { metadata: { turns: Turn[] } } }) {
  const { turns } = providerResponse.metadata, expected = rows().find((r) => r.id === vars.id)!.turns;
  const componentResults = expected.flatMap(({ expect }, i) => grade(expect, turns[i]!, turns.slice(0, i)).map((c) => ({ pass: c.pass, score: c.pass ? 1 : 0, reason: `turn ${i + 1}, ${c.what}: ${c.reason}` })));
  const failed = componentResults.filter((c) => !c.pass);
  return { pass: !failed.length, score: 1 - failed.length / componentResults.length, reason: failed.map((c) => c.reason).join("; ") || "tools as expected", componentResults };
}
