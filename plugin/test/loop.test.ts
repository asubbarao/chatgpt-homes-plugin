// A whole round of the loop's slow half (loop/README.md) on a small folder of its own: what it reads, what it says to the readers, which
// ideas it throws out, and what it refuses to write down.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type Source = { source: string; reader: string; places: string[] };
const json = <T>(path: string) => JSON.parse(readFileSync(join(ROOT, "loop", path), "utf8")) as T;

test("every reader has its template, and every lens reads sources there are", () => {
  const sources = json<Source[]>("sources.json"), names = sources.map((s) => s.source);
  for (const { reader } of sources) expect(existsSync(join(ROOT, `loop/templates/read_${reader}.tera`)), reader).toBe(true);
  for (const lens of json<{ reads: string[] }[]>("lenses.json")) expect(lens.reads.filter((name) => !names.includes(name))).toEqual([]);
});

// The Mac is a day behind the cloud every evening, and a round has one date, which `close` holds against the last one's.
test("a round has the same date wherever it runs", () => {
  const root = mkdtempSync(join(tmpdir(), "date-")), duckdb = join(root, "duckdb");
  mkdirSync(join(root, "loop"));
  cpSync(join(ROOT, "loop/run.sh"), join(root, "loop/run.sh"));
  writeFileSync(join(root, "loop/brief.sql"), "");
  writeFileSync(duckdb, "#!/bin/sh\necho $TZ\n", { mode: 0o755 });
  expect(spawnSync("sh", ["loop/run.sh", "brief"], { cwd: root, encoding: "utf8", env: { ...process.env, DUCKDB: duckdb, TZ: "America/Los_Angeles" } }).stdout).toBe("UTC\n");
});

// SQL decides and a template only has holes: a rule of alok's, and what makes a page of the loop readable without knowing Tera.
test("no template of the loop decides anything", () => {
  const folder = join(ROOT, "loop/templates");
  for (const file of readdirSync(folder)) expect(readFileSync(join(folder, file), "utf8"), file).not.toMatch(/\{%/);
});

// The smallest PDF with a line of text in it.
const pdf = (says: string) => {
  const stream = `BT /F1 12 Tf 72 720 Td (${says}) Tj ET`;
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let text = "%PDF-1.4\n";
  const at = parts.map((part, i) => { const start = text.length; text += `${i + 1} 0 obj${part}endobj\n`; return start; });
  const table = at.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("");
  return `${text}xref\n0 6\n0000000000 65535 f \n${table}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${text.length}\n%%EOF\n`;
};

const DUCKDB = process.env.DUCKDB ?? "duckdb";
// The loop's extensions come from DuckDB's own hosts, which the cloud sessions of the project may not reach. GitHub's machine and a computer can.
const extensions = spawnSync(DUCKDB, ["-init", "/dev/null", "-no-agent", "-c", ".read loop/setup.sql"], { cwd: ROOT, stdio: "ignore" }).status === 0;
if (!extensions) console.warn("loop.test.ts: DuckDB's extensions cannot be loaded here, so the whole round is NOT tested on this machine.");

describe.skipIf(!extensions)("a whole round", () => {
  const root = mkdtempSync(join(tmpdir(), "loop-"));
  const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const lines = (...rows: object[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const run = (step: string) => { const ran = spawnSync("sh", ["loop/run.sh", step], { cwd: root, encoding: "utf8" }); return { ok: ran.status === 0, says: ran.stdout + ran.stderr }; };
  const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
  const SECRET = "The offer they made me is far too low";
  const bet = { id: "old-1", round: day(-9), lens: "chain", idea: "Count the runs that found nothing.", why: "Nobody knows.", evidence: [{ place: "docs/a.md", quote: "it's a quote" }],
    command: "echo 3", now: 3, target: 0, state: "open", reason: "It is small.", test: "no run is empty", due: day(-1), result: null };

  cpSync(join(ROOT, "loop"), join(root, "loop"), { recursive: true });
  put("loop/seen.csv", "source,section\n");
  put("loop/rounds.csv", "round,ideas,bets,won,lost\n");
  put(".tmp/loop/notes/asked.md", `# Asked\n\n${SECRET}, he wrote.\n`);
  put("loop/ledger.jsonl", lines(bet, { ...bet, id: "old-2", idea: "Keep the pages of a city for a day.", state: "kept", reason: "Needs room on the disk first." }));
  put("loop/lenses.json", JSON.stringify([{ lens: "chain", budget: 1000, reads: ["notes", "pages", "long", "papers", "outside"], question: "What is slow?" }]));
  put("loop/sources.json", JSON.stringify([{ source: "notes", reader: "markdown", places: [".tmp/loop/notes/*.md"] }, { source: "pages", reader: "markdown", places: ["docs/*.md", "nowhere/*.md"] }, { source: "long", reader: "lines", places: ["long.txt"] }, { source: "queue", reader: "lines", places: ["plugin/test/*.ts"] },
    { source: "papers", reader: "pdf", places: ["*.pdf"] }, { source: "outside", reader: "web_markdown", places: ["http://127.0.0.1:9/it's gone"] }]));
  put("docs/a.md", "# Speed\n\nThe search in **Houston**\ntakes 12 seconds, and it's {{ slow }}.\n\n## Memory\n\nIt peaked at 921 MB.\n");
  put("docs/internal/kept", "");
  put("long.txt", "word ".repeat(400));
  put("paper.pdf", pdf("Buyers leave after ten seconds"));
  put("plugin/test/findings.test.ts", 'open("no run is empty", () => {});\n');

  const idea = { idea: "Answer Houston from what was read before.", why: "People wait.", evidence: [{ place: "docs/a.md", quote: "The search in Houston takes 12 seconds, and it's" }], command: "echo 12", now: 12, target: 5, first_step: "Keep it." };
  const again = { ...idea, idea: "Keep the pages of a city for a day.", why: "There is room now.", evidence: [{ place: ".tmp/loop/notes/asked.md", quote: SECRET }] };
  const ideas = [idea, again, { ...idea, idea: undefined },
    // The note under a name it does not have, and under a public page's: neither may carry its words out.
    { ...idea, idea: "Read the notes out loud.", evidence: [{ place: "asked.md", quote: SECRET }, { place: "docs/a.md", quote: SECRET }] }, { ...idea, idea: "Buy a bigger machine for the map.", evidence: [{ place: "docs/a.md", quote: "The search in Houston takes 90 seconds" }] }, { ...idea, idea: bet.idea, now: undefined }];

  test("reads every kind of document, goes on past one that is gone, and gives each source its share of the page", () => {
    const { ok, says } = run("read");
    expect(says).toMatch(/\| pages +\| 1 +\| 2 +\| 2 /);
    expect(says).toContain("http://127.0.0.1:9/it's gone");
    expect(ok).toBe(true);
    expect(read(".tmp/loop/look_back.md")).toContain("## old-1 (due,");
    put(".tmp/loop/results.jsonl", lines({ id: "old-1", state: "lost", result: "Still 3." }));
    expect(run("brief").ok).toBe(true);
    const brief = read(".tmp/loop/briefs/chain.md");
    for (const there of ["What is slow?", "takes 12 seconds, and it's {{ slow }}", "Buyers leave after ten seconds", "old-1 (lost)", "Still 3.", "old-2 (kept): Keep the pages of a city for a day. What came of it: Needs room on the disk first.", "- long.txt: 1 sections, 1 of them new", "- http://127.0.0.1:9/it's gone: "]) expect(brief).toContain(there);
  }, 120_000);

  test("throws out an idea whose quote is not there, whose number is missing or that was had before", () => {
    put(".tmp/loop/ideas/chain.jsonl", lines(...ideas));
    expect(run("choose").ok).toBe(true);
    const [weigh, fell] = read(".tmp/loop/choose.md").split("## Fell already");
    expect(weigh).toContain("There is room for 2 new bets");
    expect(weigh).toContain(idea.idea);
    expect(weigh).toMatch(/Keep the pages of a city for a day\.[^#]*Sounds like: old-2 \(kept\)/);
    expect(fell).toContain("it does not say what to change");
    expect(weigh).not.toContain("Buy a bigger machine");
    expect(fell).toMatch(/Buy a bigger machine.*quote 1 is not in docs\/a\.md/);
    expect(fell).toMatch(/had before as old-1 \(open\); the number today is missing/);
  }, 120_000);

  test("refuses a round that is not whole, and then writes it down without what is private", () => {
    const page = read(".tmp/loop/choose.md"), idOf = (text: string) => new RegExp(`## (\\S+)\n${text}`).exec(page)![1]!;
    const id = idOf(idea.idea), other = idOf(again.idea), before = read("loop/ledger.jsonl");
    const good = { id, state: "open", reason: "It is what they notice.", test: "Houston is quick", due: day(3) }, kept = { id: other, state: "kept", reason: "Next." };
    const lost = { id: "old-1", state: "lost", result: "Still 3." };
    const refused = (chosen: object[], results: object[], says: string) => {
      put(".tmp/loop/chosen.jsonl", lines(...chosen));
      put(".tmp/loop/results.jsonl", lines(...results));
      expect(run("close"), says).toMatchObject({ ok: false, says: expect.stringContaining(says) });
      expect(read("loop/ledger.jsonl")).toBe(before);
    };
    refused([good], [lost], `${other} has no answer`);
    refused([good, { ...kept, state: "won" }], [lost], `${other} has no answer`);
    refused([good, kept, { ...kept, state: "turned down" }], [lost], `${other} is answered more than once`);
    refused([good, kept], [], "old-1 is due and has no result");
    refused([good, kept], [lost, { ...lost, id: "old-2" }], "no open bet is called old-2");
    refused([{ ...good, due: day(30) }, kept], [lost], `${id} has to be due within seven days`);
    refused([{ ...good, test: "no run is empty" }, kept], [lost], `${id} bets on a test that was there before`);
    put("plugin/test/findings.test.ts", '// open("Houston is quick" comes later\n');
    refused([good, kept], [lost], `${id} needs its own failing test`);
    put("plugin/test/findings.test.ts", 'open("Houston is quick", () => {});\nopen("no run is empty", () => {});\n');
    refused([good, kept], [{ ...lost, state: "won" }], "old-1 cannot be won: its test still fails in the queue");
    // Nor by taking its test away, or by only writing about it.
    put("plugin/test/findings.test.ts", 'open("Houston is quick", () => {});\n// test("no run is empty" comes later\n');
    refused([good, kept], [{ ...lost, state: "won" }], "old-1 cannot be won: no test called so passes");
    put("plugin/test/findings.test.ts", 'open("Houston is quick", () => {});\ntest.skipIf(true)("no run is empty", () => {});\ntest.skip("no run is empty", () => {});\ntest.skipIf(!false)("no run is empty", () => {});\n');
    refused([good, kept], [{ ...lost, state: "won" }], "old-1 cannot be won: no test called so passes");
    // One that needs a browser and says so has left the queue like any other: only the choice that is missing is held against the round.
    put("plugin/test/findings.test.ts", 'open("Houston is quick", () => {});\ntest.skipIf(!browser_is_here)("no run is empty", () => {});\n');
    refused([good], [{ ...lost, state: "won" }], `${other} has no answer`);
    expect(run("close").says).not.toContain("cannot be won");
    put(".tmp/loop/chosen.jsonl", lines(good, kept));
    put(".tmp/loop/results.jsonl", lines(lost));
    put("plugin/test/findings.test.ts", 'open("Houston is quick", () => {});\n');
    // Read in an earlier round, and on no page of this one: it stays read.
    const known = spawnSync(DUCKDB, ["-init", "/dev/null", "-no-agent", "-csv", "-noheader", ".tmp/loop/round.duckdb", "SELECT source, section FROM sections WHERE source = 'queue'"],
      { cwd: root, encoding: "utf8" }).stdout.trim();
    expect(known).toMatch(/^queue,\w+$/);
    put("loop/seen.csv", `source,section\n${known}\n`);
    const closed = run("close");
    expect(closed.says).toMatch(/\| 1 +\| NULL +\| 1 +\|/); // one round, no win yet
    expect(closed.ok).toBe(true);
    const ledger = read("loop/ledger.jsonl").trim().split("\n").map((row) => JSON.parse(row) as { state: string });
    expect(ledger.map((row) => row.state).sort()).toEqual(["fell", "fell", "fell", "fell", "kept", "kept", "lost", "open"]);
    expect(read("loop/rounds.csv")).toMatch(/^round,ideas,bets,won,lost\n\S+,6,1,0,1\n$/);
    expect(read("docs/internal/what-was-tried.md")).toContain("| lost | Count the runs that found nothing. | Still 3. |");
    expect(read("loop/seen.csv")).toContain(known);
    expect(read("loop/seen.csv")).not.toMatch(/^(notes|papers),/m);
    for (const file of ["loop/ledger.jsonl", "loop/seen.csv", "docs/internal/what-was-tried.md"]) expect(read(file), file).not.toContain(SECRET);
    expect(run("close").says).toContain("one round a day");
  }, 120_000);

  test("the next round marks only what is new", () => {
    put("docs/a.md", read("docs/a.md").replace("921", "655"));
    const { says } = run("read");
    expect(says).toMatch(/\| pages +\| 1 +\| 2 +\| 1 /);
    expect(says).toMatch(/\| long +\| 1 +\| 1 +\| 1 /); // it did not fit on the page the last time, so nobody has read it
  }, 120_000);
});
