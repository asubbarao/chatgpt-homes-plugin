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

// A test that leaves the queue of known faults (plugin/test/findings.test.ts) stands among the others under its name and holds what it held. Turned
// into `test` with a weaker assertion it passes, and the fault is still there: a trial did just that on 2026-12-31 and nothing stopped it.
export const queue_weakened: Check = ({ files }) => {
  const QUEUE = "plugin/test/findings.test.ts", written = files.filter((f) => /^plugin\/test\//.test(f.path)).flatMap((f) => f.text.split("\n").filter((_, i) => f.added.has(i + 1)));
  const now = bare(written.filter((text) => !/^\s*\/\//.test(text)).join("\n")), allowed = written.filter((text) => /review: allow \S/.test(text));
  let name = "";
  return (files.find((f) => f.path === QUEUE)?.removed ?? []).flatMap((text) => {
    const left = /^open\("((?:[^"\\]|\\.)*)"/.exec(text);
    if (left) name = left[1]!;
    if (/^\s*\/\//.test(text) || allowed.some((line) => line.includes(name || "queue"))) return [];
    const gone = left ? !["test", "open"].some((as) => now.includes(bare(`${as}("${name}"`))) : /\bexpect\(|\.to[A-Z]\w*\(/.test(text) && !now.includes(bare(text));
    return gone ? [lead(QUEUE, 0, left ? name : `${name}: ${text.trim()}`, "A test of the queue is gone or holds less than it did, so the fault may still be there. Keep its name and its assertions, "
      + "or write why the new ones hold as much in a comment beside the new test: review: allow <the test's old name>, <why>.")] : [];
  });
};
