// npm run flame [-- [--against <commit>] [--rounds <n>]]
// Where the database's time goes, as a flame graph: every question of perf/scenario.ts is asked, and DuckDB's profile of every statement behind it is
// folded into one picture. dist/flame/flame.html is for a person (tap a bar), flame.md for a session. --against asks the same of another commit, in a
// folder of its own, the two in turns so that whatever else the machine does falls on both. How to read it: docs/evaluation/flame.md
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { askedOfBoth, drawn, report, sources, type Folded, type Ran } from "./fold.js";

export const FLAME = "dist/flame";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function writeFlame(measured: Folded[], ran: Ran, other: Folded[] = [], against?: string): void {
  const { after, before, left } = against ? askedOfBoth(measured, other) : { after: measured, before: other, left: [] };
  if (!after[0]?.size) throw new Error(`${against} and this commit ask no question both, so there is nothing to compare`);
  const without = left.length ? ` ${left.length} questions that only one of the two asks are left out.` : "";
  let commit = "unknown", mended = "";
  // a copy sent to another computer has no history
  try { commit = git("rev-parse", "--short", "HEAD"); mended = git("status", "--porcelain", "--", "../db", "src") ? ", with changes not committed" : ""; } catch { /* unknown, then */ }
  const when = new Date().toISOString().slice(0, 16).replace("T", " ");
  const files = globSync("db/**/*.sql", { cwd: ".." }).sort().map((file) => ({ file, sql: readFileSync(`../${file}`, "utf8") }));
  const rounds = `${after.length} ${after.length > 1 ? "rounds" : "round"}`;
  mkdirSync(FLAME, { recursive: true });
  // </script> inside a name or an SQL text would end the page's data
  const data = JSON.stringify({ ...drawn(after, before), ...sources(files, after[0], ran), commit: `${commit}${mended}`, against: against ?? null, when: `${when} UTC`, rounds, without }).replaceAll("<", "\\u003c");
  writeFileSync(`${FLAME}/flame.html`, readFileSync("perf/flame.html", "utf8").replace("/*DATA*/null", () => data));
  writeFileSync(`${FLAME}/flame.md`, report(after, before, `DuckDB's own profiles of every question in plugin/perf/scenario.ts, on made-up homes and the real map. Commit ${commit}${mended}${against ? `, against ${against}` : ""}, ${when} UTC, ${rounds}.${without}`));
}

let measuring: ChildProcess | undefined;
async function measure(folder: string): Promise<{ folded: Folded; ran: Ran }> {
  const made = mkdtempSync(join(tmpdir(), "flame-")), file = join(made, "folded.json");
  try {
    measuring = spawn(resolve("node_modules/.bin/tsx"), [resolve("perf/flame_measure.ts"), file], { cwd: folder, stdio: ["ignore", "ignore", "inherit"] });
    const [code] = await once(measuring, "exit") as [number | null];
    if (code !== 0) throw new Error(`the questions could not all be asked in ${folder}`);
    const said = JSON.parse(readFileSync(file, "utf8")) as { folded: [string, number][]; ran: Ran };
    return { folded: new Map(said.folded), ran: said.ran };
  } finally { rmSync(made, { recursive: true, force: true }); }
}

async function main() {
  const { values: { against, rounds } } = parseArgs({ options: { against: { type: "string" }, rounds: { type: "string" } } });
  const times = Number(rounds ?? (against ? 4 : 1)), other = against && git("rev-parse", "--short", `${against}^{commit}`), after: Folded[] = [], before: Folded[] = [];
  if (!(times >= 1)) throw new Error("--rounds takes a number");
  const folder = other && mkdtempSync(join(tmpdir(), "flame-other-"));
  // Stopped halfway, as by a time limit, the round fails and the other commit's folder still goes.
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { measuring?.kill(); });
  let ran: Ran = {};
  try {
    if (folder) {
      git("worktree", "add", "--detach", "--force", folder, other);
      symlinkSync(resolve("node_modules"), `${folder}/plugin/node_modules`);
      execFileSync("node", ["build.mjs"], { cwd: `${folder}/plugin`, stdio: "ignore" });
    }
    for (let round = 0; round < times; round++) {
      if (folder) before.push((await measure(`${folder}/plugin`)).folded);
      const round = await measure(".");
      after.push(round.folded);
      ran = round.ran;
    }
  } finally { if (folder) { git("worktree", "remove", "--force", folder); rmSync(folder, { recursive: true, force: true }); } }
  writeFlame(after, ran, before, other || undefined);
  console.log(readFileSync(`${FLAME}/flame.md`, "utf8"));
  console.log(`For a person: plugin/${FLAME}/flame.html`);
}
if (process.argv[1]?.endsWith("flame.ts")) await main();
