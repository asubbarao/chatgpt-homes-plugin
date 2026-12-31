// The queue of what is known to be wrong and not yet mended. Whoever sees a fault and cannot mend it in the same pull request writes it
// here as a test that fails today, in a line. The run stays green only while it still fails: the moment someone mends it the run turns
// red until `open` becomes `test` and the test moves to where it belongs. So a fault is never only a sentence in a review.
// The loop takes the topmost one first (docs/internal/improvement-loop.md): new ones go on top, and one with a day it is due stands above the rest.
// To see why each one fails: FINDINGS=1 npx vitest run test/findings.test.ts
import { expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chosen_stack } from "../review/checks/architecture.js";
import { branch } from "../review/lib.js";

const open = process.env.FINDINGS ? test : test.fails;

// 2026-12-24: `npm run review` has said this on main since the check was written, and nobody acted on it.
open("the sitemap extension is put to its job", async () => {
  expect((await chosen_stack(branch("HEAD"))).map((lead) => lead.text)).toEqual([]);
});

// 2026-12-24: seen when the long lines were broken. widget.ts draws every screen and keeps what all of them share at its top: parting it
// needs a place for that first. (homes.ts was the other one; what the tools take and give now stands in shapes.ts.)
open("no file of TypeScript is over 1,000 lines", () => {
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  const long = ["src", "web"].flatMap((folder) => readdirSync(`${plugin}${folder}`).filter((file) => file.endsWith(".ts"))
    .map((file) => [`${folder}/${file}`, readFileSync(`${plugin}${folder}/${file}`, "utf8").split("\n").length] as const)).filter(([, lines]) => lines > 1000);
  expect(long).toEqual([]);
});
