// The server's flight recorder: what each question to a database took, what was under way and how much memory was held, so that after a
// process has died its last lines say why. DuckDB's own logger and Quack API's statement log (QUERY_LOGGING.md there) tell of the
// statements; the system tells of the memory. Routes and shapes of statements only, never a value: docs/evaluation/telemetry.md.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { log, memoryByPart, memoryHeld, PARTS, reason, VERSION, type Event } from "./log.js";

const SLOW_MS = 250, GREW_MB = 20, SUM_EVERY_MS = 10_000, LOOK_EVERY_MS = 250, STEP_MB = 50, NOTE_EVERY_MS = 1000;

// The memory of one process that cannot be given back, in MB. Nothing where the system does not say, as on a Mac.
export function memoryOf(pid: number | undefined, status = (of: number) => readFileSync(`/proc/${of}/status`, "utf8")): number | undefined {
  try { return Math.round(Number(/^RssAnon:\s+(\d+) kB$/m.exec(status(pid!))![1]) * 1024 / 1e6); } catch { return undefined; }
}
// How many addresses it has, used or not, in MB: what `ulimit -v` counts.
export function addressesOf(pid: number | undefined): number | undefined {
  try { return Math.round(Number(/^VmSize:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid!}/status`, "utf8"))![1]) * 1024 / 1e6); } catch { return undefined; }
}
// How many processes the system has ended in this container because memory ran out.
export function endedForMemory(file = "/sys/fs/cgroup/memory.events"): number | undefined {
  try { return Number(/^oom_kill (\d+)$/m.exec(readFileSync(file, "utf8"))![1]); } catch { return undefined; }
}

// A statement without anything that could be a value, a name somebody chose or a comment. What is left is SQL of ours.
export const shape = (sql: string) =>
  sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\b\d[\w.]*/g,
  (part) => (/^(--|\/\*)/.test(part) ? " " : "?")).replace(/\s+/g, " ").trim().slice(0, 160);

// The kinds of trouble a process can name in its last words on standard error. Nothing else of them is told: they can quote a value.
const LAST_WORDS = /\b[A-Z][A-Za-z ]{1,40} Error(?=:)|std::bad_alloc|terminate called|[Ss]egmentation fault|Out of Memory|stack smashing|double free/g;
export const lastWords = (said: string) => [...new Set(said.match(LAST_WORDS) ?? [])];

type Asked = { part: string; path: string; began: number; pid?: number; most: number };
const underWay = new Set<Asked>();
// The routes that are being answered, the longest first, each with how long so far.
export const routesUnderWay = () => [...underWay].toSorted((a, b) => a.began - b.began).slice(0, 20)
  .map((a) => `${a.part} ${a.path} ${Math.round(performance.now() - a.began)} ms`);

// Quick questions are many (a city's search asks hundreds), so they are told together: how many of each route, and how long they took.
const quick = new Map<string, { times: number; ms: number; most: number }>();
let summing: NodeJS.Timeout | undefined;
export function tellQuick() {
  clearTimeout(summing);
  summing = undefined;
  if (!quick.size) return;
  const routes = [...quick].toSorted(([, a], [, b]) => b.ms - a.ms)
    .map(([route, q]) => `${route}: ${q.times} in ${Math.round(q.ms)} ms, longest ${Math.round(q.most)}`);
  quick.clear();
  log("data.questions", { routes, memory_mb: memoryHeld(), ...memoryByPart() });
}

// Call when a question to a database begins, and what it returns when it ends: with the error, if there was one. `waited_ms` is how long it waited for
// its turn before that.
export function asking(part: string, path: string, pid: () => number | undefined, waited_ms?: number) {
  const before = memoryOf(pid()), asked: Asked = { part, path, began: performance.now(), pid: pid(), most: before ?? 0 };
  // How many others the same process was answering when this one began, and how many of those were of the same route.
  const others = [...underWay].filter((a) => a.part === part), beside = others.length, same_beside = others.filter((a) => a.path === path).length;
  underWay.add(asked);
  watchMemory();
  return (error?: unknown, status?: number) => {
    underWay.delete(asked);
    const ms = performance.now() - asked.began, after = memoryOf(pid()), grew = after !== undefined && before !== undefined ? after - before : undefined;
    if (error === undefined && ms + (waited_ms ?? 0) < SLOW_MS && (grew ?? 0) < GREW_MB) {
      const name = `${part} ${path}`, q = quick.get(name) ?? { times: 0, ms: 0, most: 0 };
      quick.set(name, { times: q.times + 1, ms: q.ms + ms, most: Math.max(q.most, ms) });
      summing ??= setTimeout(tellQuick, SUM_EVERY_MS).unref();
      return;
    }
    log("data.question", { part, route: path, outcome: error === undefined ? "ok" : "error", status, "error.type": error === undefined ? undefined
      : error instanceof Error && error.message.includes("Out of Memory") ? "Out of Memory Error" : reason(error),
      duration_ms: Math.round(ms), waited_ms, memory_before_mb: before, memory_after_mb: after,
      memory_most_mb: before === undefined ? undefined : Math.max(asked.most, after ?? 0), beside, same_beside }, error === undefined ? "INFO" : "WARN");
  };
}

// Called at each new height: each database then tells what it uses its memory for.
export const atHeight = new Set<() => void>();
// While anything is under way the memory is looked at four times a second, and told at each new height. The highest since the last quiet
// moment stays in `highest`, so a climb is told once.
const seenLast = new Map<number, { memory_last_mb: number; memory_most_mb: number }>();
// What a process held when it was last looked at, and the most it ever did. Asked once, when it has ended.
export function lastSeen(pid: number | undefined) {
  const seen = seenLast.get(pid!);
  seenLast.delete(pid!);
  return seen;
}
let looking: NodeJS.Timeout | undefined, highest = 0;
function watchMemory() {
  looking ??= setInterval(() => {
    if (!underWay.size) {
      clearInterval(looking);
      looking = undefined;
      highest = 0;
      note({ memory_mb: memoryHeld(), ...memoryByPart() }); // from here on it is idle, and an end is nobody's search
      return;
    }
    for (const pid of PARTS.keys()) {
      const mb = memoryOf(pid);
      for (const asked of underWay) if (asked.pid === pid) asked.most = Math.max(asked.most, mb ?? 0);
      if (mb !== undefined) seenLast.set(pid, { memory_last_mb: mb, memory_most_mb: Math.max(mb, seenLast.get(pid)?.memory_most_mb ?? 0) });
    }
    const parts = memoryByPart(), held = memoryHeld() ?? Object.values(parts).reduce((sum, mb) => sum + mb, 0);
    if (performance.now() - noted >= NOTE_EVERY_MS) note({ memory_mb: held, ...parts, under_way: routesUnderWay() });
    if (held < highest + STEP_MB) return;
    highest = held;
    // each database process by itself: there are two, and one number for both does not say which of them grew
    const processes = [...PARTS].map(([pid, part]) => `${part} ${pid}: ${memoryOf(pid) ?? "?"} MB`);
    const seen = { memory_mb: held, ...parts, processes, under_way: routesUnderWay() };
    log("memory.high", seen);
    note(seen);
    for (const tell of atHeight) tell();
  }, LOOK_EVERY_MS).unref();
}

// A server the system ends cannot say so. It keeps a note of when it was last seen and with what, takes it away when it ends in order,
// and the next start finds the note of one that did not.
let notes: string | undefined, noted = -Infinity;
const started = new Date().toISOString();
function note(seen: Event = {}) {
  if (!notes) return;
  noted = performance.now();
  try { writeFileSync(notes, JSON.stringify({ version: VERSION, pid: process.pid, started, last_seen: new Date().toISOString(), ...seen })); } catch {
    /* a full disk must not end a search */ }
}
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export function keepNotes(file: string) {
  let left: string | undefined;
  try { left = readFileSync(file, "utf8"); } catch { /* the usual case: the last one ended in order */ }
  if (left !== undefined) {
    let seen: Event = {};
    try { seen = JSON.parse(left) as Event; } catch { /* it ended while it wrote */ }
    const { version, pid, ...rest } = seen;
    if (typeof pid === "number" && pid !== process.pid && runs(pid)) return; // another server's, on the same homes, and it is well
    log("server.vanished", { ...rest, died_version: version }, "under_way" in rest ? "ERROR" : "WARN");
  }
  notes = file;
  try { mkdirSync(dirname(file), { recursive: true }); } catch { /* note() says nothing either */ }
  note();
}
export function endNotes() {
  if (notes) rmSync(notes, { force: true });
  notes = undefined;
}

// What DuckDB says on standard output once db/log.sql has run: tab separated lines, a message with quotes or line breaks in it quoted.
// A line when a statement begins (QueryLog), and some when it has ended (Metrics, from Quack API). So those that had begun and not ended
// when the process died are known. `tellShape` is off where the SQL is not ours.
const RECORD = /^\d+\t[A-Z_]+\t(\d*)\t\d*\t(\d*)\t\d*\t[^\t\n]*\t(\w+)\t[A-Z]+\t/;
const MOST_KEPT = 4_000_000;
type Statement = { shape: string; began: number; ms?: number; failed?: boolean };
export class Statements {
  private rest = "";
  private readonly open = new Map<string, Statement>();
  constructor(private readonly part: string, private readonly tellShape: boolean, private readonly outOfMemory: () => void) {}

  read(text: string) {
    this.rest += text;
    let at = 0;
    for (;;) {
      const line = this.rest.indexOf("\n", at);
      if (line < 0) break;
      const head = RECORD.exec(this.rest.slice(at, at + 200));
      if (!head) { at = line + 1; continue; } // the shell's own words
      const from = at + head[0].length;
      let end = line, message: string;
      if (this.rest[from] === "\"") {
        let quote = from + 1;
        for (;;) {
          quote = this.rest.indexOf("\"", quote);
          if (quote < 0 || quote + 1 >= this.rest.length) { quote = -1; break; }
          if (this.rest[quote + 1] !== "\"") break;
          quote += 2;
        }
        if (quote < 0) break; // the rest of it is on its way
        end = this.rest.indexOf("\n", quote);
        if (end < 0) break;
        message = this.rest.slice(from + 1, quote).replaceAll("\"\"", "\"");
      } else message = this.rest.slice(from, line);
      at = end + 1;
      this.take(`${head[1]}/${head[2]}`, head[3]!, message);
    }
    this.rest = this.rest.slice(at);
    if (this.rest.length > MOST_KEPT) this.rest = "";
  }

  private take(id: string, type: string, message: string) {
    if (type === "QueryLog") { this.open.set(id, { shape: this.tellShape ? shape(message) : "not ours to tell", began: performance.now() }); return; }
    const metric = /^\{'metric': statement\.(\w+), 'value': ([\s\S]*)$/.exec(message), statement = this.open.get(id);
    if (!metric || !statement) return;
    const [, what, value] = metric;
    if (what === "total_time") statement.ms = Math.round(Number.parseFloat(value!) * 1000);
    if (what === "success") {
      if (value!.startsWith("false")) { statement.failed = true; return; } // why comes next
      this.open.delete(id);
      if ((statement.ms ?? 0) >= SLOW_MS) this.tell(statement);
    }
    if (what === "error") {
      this.open.delete(id);
      const why = /^'?([A-Z][A-Za-z ]{1,40} Error)(?=:)/.exec(value!)?.[1] ?? "_OTHER";
      this.tell(statement, why);
      if (/Out of Memory/.test(value!)) this.outOfMemory();
    }
  }
  private tell({ shape: statement, ms }: Statement, why?: string) {
    log("data.statement", { part: this.part, statement, duration_ms: ms, outcome: why ? "error" : "ok", "error.type": why }, why ? "WARN" : "INFO");
  }
  // The shape of the newest statement of each connection that has not ended, by the connection's number.
  byConnection = () => new Map([...this.open].map(([id, s]) => [Number(id.split("/")[0]), s.shape]));
  // Those that have begun and not ended, the longest first.
  underWay = () => [...this.open.values()].toSorted((a, b) => a.began - b.began).slice(0, 10)
    .map((s) => `${Math.round(performance.now() - s.began)} ms: ${s.shape}`);
}
