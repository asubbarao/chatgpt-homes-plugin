import { all, lead, linesLike, type Check } from "../lib.js";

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
