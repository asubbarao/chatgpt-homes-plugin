import { lead, type Check, type Scope } from "../lib.js";

// What alok chose to build with, and the job each piece was chosen for (docs/internal/stack.md has the words and the state of each).
// `call` is what a line that really uses it looks like: an INSTALL or LOAD is not a use, and neither is a comment.
type Piece = { name: string; job: string; call: RegExp };
export const STACK: Piece[] = [
  { name: "quackapi", job: "the routes the plugin reads its data through, and the map's refresh", call: /\bquackapi_\w+\s*\(|\bCREATE (OR REPLACE )?ROUTE\b/i },
  { name: "webbed", job: "reading web pages: links, fields and text out of HTML", call: /\b(html_extract\w*|html_to_duck_blocks|html_escape|xml_extract\w*|read_html\w*)\s*\(/i },
  { name: "sitemap", job: "finding a site's pages from its own sitemap", call: /\bsitemap_urls\s*\(/i },
  { name: "netquack", job: "taking web addresses apart", call: /\b(extract_(domain|host|path|query_string|schema|subdomain|tld)|normalize_url|parse_uri)\s*\(/i },
  { name: "official TypeScript MCP SDK", job: "the MCP server", call: /from "@modelcontextprotocol\/server"/ },
];
const PRODUCT = /^(db\/(?!crawl\/)|plugin\/src\/|deploy\/).*\.(sql|ts|py|sh)$/; // db/crawl only read OpenAI's documentation
const code = (text: string) => text.replace(/^\s*(--|\/\/|#).*$/gm, "").replace(/^.*\b(INSTALL|LOAD) .*$/gm, "");

// Asked of the whole project, not of the branch: a piece that was dropped long ago is still missing today.
export const chosen_stack: Check = ({ paths, read }: Scope) => {
  const product = paths.filter((path) => PRODUCT.test(path)).map((path) => code(read(path)));
  return STACK.filter(({ call }) => !product.some((text) => call.test(text))).map(({ name, job }) =>
    lead("docs/internal/stack.md", 0, `${name}: ${job}`, "alok chose this and nothing in the product uses it. Put it to its job, or quote where alok agreed to go without it. A session's own reason is not enough."));
};

// The moment a piece goes: lines this branch took out that used it.
export const stack_taken_out: Check = ({ files }) => STACK.flatMap(({ name, call }) => files.filter((f) => PRODUCT.test(f.path) && !call.test(code(f.text)))
  .flatMap((f) => f.removed.filter((row) => call.test(code(row))).slice(0, 1).map((row) => lead(f.path, 0, row, `This branch stops using ${name} here. Did alok say so, or does it carry on elsewhere?`))));

// alok, 2026-12-22: "You should never call DuckDB directly." Asked of the whole project: application code reaches DuckDB only
// through a route. What serves the routes is SQL in db/, started by plugin/src/quack.ts.
const APP = /^(plugin\/(src|evals|web)\/|deploy\/).*\.(ts|js|py)$/, DIRECT = /@duckdb\/|\bimport duckdb\b|\bduckdb\.connect\(|\bDuckDBInstance\b|\bnew Database\(/;
export const direct_duckdb: Check = ({ paths, read }) => paths.filter((path) => APP.test(path)).flatMap((path) => {
  const at = code(read(path)).split("\n").find((line) => DIRECT.test(line));
  return at ? [lead(path, 0, at, "This calls DuckDB directly. It must ask a route of Quack API instead (docs/architecture-quack.md): write the SQL as a CREATE ROUTE in db/routes and call it with Quack.rows.")] : [];
});
