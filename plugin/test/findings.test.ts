// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the oldest one first (docs/internal/improvement-loop.md). To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { chosen_stack } from "../review/checks/architecture.js";
import { offer } from "../review/checks/plugin.js";
import { branch } from "../review/lib.js";
import { placeIn } from "../web/searches.js";

const source = (file: string) => readFileSync(join(plugin, "src", file), "utf8");

const open = process.env.FINDINGS ? test : test.fails;
const plugin = fileURLToPath(new URL("..", import.meta.url));

// 2026-12-22, third review, item 21.
open("no line of TypeScript is longer than 160 characters", () => {
  const long = ["src", "web"].flatMap((folder) => readdirSync(join(plugin, folder)).filter((file) => file.endsWith(".ts"))
    .map((file) => [file, readFileSync(join(plugin, folder, file), "utf8").split("\n").filter((line) => line.length > 160).length] as const)).filter(([, lines]) => lines);
  expect(long).toEqual([]);
});

// 2026-12-23, review of all TypeScript, left as it was.
open("a town with a state's name in it, typed without its state, is not cut in two", () => {
  expect(placeIn("Port Washington")).not.toMatchObject({ city: "Port", state: "WA" });
});

// 2026-12-24: `npm run review` has said this on main since the check was written, and nobody acted on it.
open("the sitemap extension is put to its job", async () => {
  expect((await chosen_stack(branch("HEAD"))).map((lead) => lead.text)).toEqual([]);
});

// 2026-12-24: the same. ChatGPT fills in an input it is told nothing about by guessing.
open("every input of every tool ChatGPT may call says what it means", async () => {
  expect((await offer(branch("HEAD"))).filter((lead) => lead.ask.startsWith("B2.4")).map((lead) => lead.text)).toEqual([]);
});

// 2026-12-24, the prompts held by a model (docs/evaluation/prompts-by-claude.md): four runs out of four stumbled on this.
open("no tool tells the model to look something up that it has no tool for", () => {
  expect(["server.ts", "money.ts", "loan.ts"].filter((file) => /look up this week/i.test(source(file)))).toEqual([]);
});

// The same run: four of its nine misses. "dog ok" became dogs_allowed where pets_allowed was meant.
open("the tools say which of pets_allowed, dogs_allowed and cats_allowed to use when a person names one animal", () => {
  expect(source("homes.ts")).toMatch(/pets_allowed[^"`]{0,200}(dogs_allowed|one animal|a dog)[^"`]{0,200}(use|only when|unless)/i);
});
