// What every review check is made of. A check reads a Scope and gives leads: lines worth a look, each with the question to
// ask of it. A lead is not a finding. The reviewer reads the code and proves it, or drops it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Lead = { file: string; line: number; text: string; ask: string };
// `text` is the file as it is now; `added` the numbers of the lines this branch wrote; `removed` the lines it took out.
export type File = { path: string; text: string; added: Set<number>; removed: string[] };
// `files` is what the branch changed, `paths` every file there is, `was` a file as it stood where the branch began ('' if it did not).
export type Scope = { files: File[]; paths: string[]; read: (path: string) => string; was: (path: string) => string };
export type Check = (scope: Scope) => Lead[] | Promise<Lead[]>;

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const git = (...args: string[]) => execFileSync("git", ["-C", ROOT, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
// Not code: notes, data, and what tools write.
const SKIP = /^docs\/|\.(md|parquet|lock|svg|png)$|package-lock\.json$/;

// Everything since the branch left `base`, committed or not.
export function branch(base: string): Scope {
  const from = git("merge-base", base, "HEAD").trim(), files = new Map<string, File>();
  const file = (path: string) => {
    const at = `${ROOT}/${path}`, made = files.get(path) ?? { path, text: existsSync(at) ? readFileSync(at, "utf8") : "", added: new Set<number>(), removed: [] };
    files.set(path, made);
    return made;
  };
  for (const path of git("diff", "--no-renames", "--name-only", "-z", from).split("\0").filter((p) => p && !SKIP.test(p))) {
    let line = 0;
    const one = file(path);
    for (const row of git("diff", "--no-renames", "--no-ext-diff", "--unified=0", from, "--", path).split(/^(?=@@ )/m).slice(1).join("").split("\n")) {
      const hunk = /^@@ -\S+ \+(\d+)/.exec(row);
      if (hunk) line = Number(hunk[1]);
      else if (row.startsWith("+")) one.added.add(line++);
      else if (row.startsWith("-")) one.removed.push(row.slice(1));
    }
  }
  const listed = (...which: string[]) => git("ls-files", ...which, "--exclude-standard", "-z").split("\0").filter((p) => p && !SKIP.test(p));
  for (const path of listed("--others")) {
    const one = file(path);
    one.text.split("\n").forEach((_, i) => one.added.add(i + 1));
  }
  return { files: [...files.values()], paths: listed("--cached", "--others").filter((p) => existsSync(`${ROOT}/${p}`)), read: (path) => readFileSync(`${ROOT}/${path}`, "utf8"),
    was: (path) => (git("ls-tree", "--name-only", "--full-tree", from, "--", path) ? git("show", `${from}:${path}`) : "") };
}

// Files made up on the spot, all of it new: how the checks are tested.
export function madeUp(texts: Record<string, string>, removed: Record<string, string[]> = {}, was: Record<string, string> = {}): Scope {
  return {
    files: Object.entries(texts).map(([path, text]) => ({ path, text, added: new Set(text.split("\n").map((_, i) => i + 1)), removed: removed[path] ?? [] })),
    paths: Object.keys(texts),
    read: (path) => { if (!(path in texts)) throw new Error(`no ${path}`); return texts[path]!; },
    was: (path) => was[path] ?? "",
  };
}

export const lead = (file: string, line: number, text: string, ask: string): Lead => ({ file, line, text: text.trim().slice(0, 300), ask });
// The check most checks are: new lines of some files that match a pattern.
export const linesLike = (paths: RegExp, pattern: RegExp, ask: string, except?: RegExp): Check => ({ files }) => files.filter((f) => paths.test(f.path)).flatMap((f) =>
  f.text.split("\n").flatMap((text, i) => f.added.has(i + 1) && pattern.test(text) && !except?.test(text) ? [lead(f.path, i + 1, text, ask)] : []));
// Several checks as one.
export const all = (...checks: Check[]): Check => async (scope) => (await Promise.all(checks.map(async (check) => check(scope)))).flat();
export const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

// A line without its spaces. Where a text was parted with a + between (review/format_ts.ts does that), the parts are one text again.
export const bare = (text: string) => text.replace(/\s/g, "").replace(/(["'`])\+\1/g, "");
// Was this line among those taken out, or is it a part of a longer one that was broken, with the other parts beside it? Then the branch
// moved it and did not write it. `lines` is the file as it is now and `at` the line's number in it.
export function onlyMoved(text: string, removed: string[], lines: string[] = [], at = 0): boolean {
  if (removed.some((was) => was.trim() === text.trim())) return true;
  const whole = removed.map(bare);
  for (let first = Math.max(at - 12, 1); first <= at; first++) for (let last = at; last <= Math.min(at + 12, lines.length); last++) {
    if (whole.includes(bare(lines.slice(first - 1, last).map((line) => line.trim()).join("")))) return true;
  }
  return false;
}

// The leads that may stop a merge. A line that was only moved, indented again or broken in two was not written by this branch, and one that says
// `review: allow` with its reason was looked at. A limit that is measured takes neither excuse: a line indented further is wider, whoever wrote it.
const MEASURED = ["wide_lines", "sql_over_limit"];
export function fresh(name: string, leads: Lead[], scope: Scope): Lead[] {
  if (MEASURED.includes(name)) return leads;
  const moved = (l: Lead) => { const f = scope.files.find((f) => f.path === l.file); return onlyMoved(l.text, f?.removed ?? [], f?.text.split("\n") ?? [], l.line); };
  return leads.filter((l) => !/review: allow \S/.test(l.text) && !moved(l));
}
