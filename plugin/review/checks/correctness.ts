import { all, bare, lead, linesLike, type Check } from "../lib.js";

const TESTS = /(^|\/)test\/|\.test\.|^\.github\//;

// A test, a lint rule or a CI step that used to be able to fail, and now cannot.
export const gates_weakened: Check = all(
  linesLike(/^(?!plugin\/review\/).*\.(m?ts|yml|json)$/, /\b(test|describe|it)\.(skip|only|todo)\b|@ts-(ignore|expect-error|nocheck)|(eslint|oxlint)-disable|continue-on-error: *true|\|\| true\b/,
    "Does this silence the failure it was meant to catch?"),
  ({ files }) => files.filter((f) => TESTS.test(f.path)).flatMap((f) => f.removed.filter((text) => /\b(expect|test|it)\(/.test(text)).map((text) =>
    lead(f.path, 0, text, "This assertion was taken out. Is what it held still held by another?"))),
);

export const swallowed_errors = linesLike(/^(plugin\/(src|web)|deploy)\//, /catch\s*(\(\w*\))?\s*\{|\.catch\(|except( \w+)?:/,
  "What does the person see when this fails, and is every way it can fail one that may be hidden?", /throw|console\.error/);

// Every fix comes with the test that would have caught it; that is the whole loop. Code that changed while no test, golden row or limit did.
// A change of comments alone is not one.
const PROVES = /^(plugin\/test\/|evals\/golden\/|plugin\/perf\/budgets\.json$|db\/static\/(questions|check)\.sql$)/, NOTE = /^\s*(\/\/|--|\*|\/\*|$)/;
export const untested_change: Check = ({ files }) => {
  const code = files.filter((f) => /^(plugin\/(src|web)\/.*\.(ts|html|css)|(db|loop)\/.*\.sql)$/.test(f.path) && !PROVES.test(f.path)
    && (f.removed.some((text) => !NOTE.test(text)) || f.text.split("\n").some((text, i) => f.added.has(i + 1) && !NOTE.test(text))));
  return code.length && !files.some((f) => PROVES.test(f.path)) ? [lead(code[0]!.path, 0, code.map((f) => f.path).join(", "), "Code changed and no test, golden row or limit did. Which test fails without this change? Write it first.")] : [];
};

// A test that leaves the queue of known faults (plugin/test/findings.test.ts) stands among the others under its name, word for word. Turned into
// `test` with a weaker assertion it passes, and the fault is still there: a trial did just that on 2026-12-31 and nothing stopped it.
// What it cannot see: a helper the test calls (map_marks.ts) that was made to say less. gates_weakened points at those.
const QUEUE = "plugin/test/findings.test.ts";
// A test goes on until the next line that begins at the margin with anything but a closing bracket.
const testsOf = (text: string) => [...text.matchAll(/^(test|open)\("((?:[^"\\]|\\.)*)"(.*(?:\n(?:[\s})\]].*)?)*)/gm)].map(([, as, name, rest]) =>
  ({ as: as!, name: name!, body: bare(rest!.replace(/^\s*\/\/.*$/gm, "")) }));
export const queue_weakened: Check = ({ files, paths, read, was }) => {
  const before = was(QUEUE), texts = paths.filter((path) => /^plugin\/test\/.*\.test\.ts$/.test(path)).map((path) => ({ path, text: read(path) }));
  const now = texts.flatMap(({ path, text }) => testsOf(text).filter((t) => t.as === "test" || path === QUEUE));
  const allowed = files.filter((f) => f.path.startsWith("plugin/test/")).flatMap((f) => f.text.split("\n").filter((line, i) => f.added.has(i + 1) && /review: allow \S/.test(line)));
  const how = (text: string) => /^const open = .*$/m.exec(text)?.[0].split(",")[0], after = texts.find((t) => t.path === QUEUE)?.text ?? "";
  return [...testsOf(before).filter((t) => t.as === "open" && !now.some((n) => n.name === t.name && n.body === t.body) && !allowed.some((line) => line.includes(t.name))).map((t) =>
    lead(QUEUE, 0, t.name, "This test of the queue is gone or no longer says what it did, so the fault may still be there. Keep its name and its words, or write why the new "
      + "ones hold as much, on a line of its own beside the new test: // review: allow <the test's old name>: <why>.")),
  ...(before && after && how(before)?.replace(/;$/, "") !== how(after)?.replace(/;$/, "") ? [lead(QUEUE, 0, how(after) ?? "", "What `open` does was changed, so a test of the queue may no longer run.")] : [])];
};
