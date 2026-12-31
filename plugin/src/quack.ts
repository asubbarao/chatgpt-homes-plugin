// The data this plugin serves lives in DuckDB, and DuckDB is only ever spoken to over HTTP: Quack API (the quackapi extension)
// turns a database into a web server whose routes are written in SQL (db/routes). This file starts such a server, one process
// per file db/serve_*.sql, and calls its routes. What a route takes and returns is typed there, by the database.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { basename, dirname, resolve } from "node:path";
import { log, memoryByPart, PARTS, reason } from "./log.js";
import { asking, atHeight, endedForMemory, lastSeen, lastWords, memoryOf, addressesOf, routesUnderWay, Statements } from "./recorder.js";

// The route answered, and said no. The status is Quack API's: 422 for a value of the wrong type or SQL that cannot run, 504 for
// a question stopped for taking too long, 507 for an answer larger than the server sends.
export class RouteError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
// The server ended while it was being asked. The next call starts it again.
export class QuackEnded extends Error {}

const listening = (port: number, host: string) => new Promise<Server>((found, failed) => {
  const server = createServer((caller) => caller.destroy()).once("error", failed);
  server.listen(port, host, () => { server.unref(); found(server); });
});
// A port that is ours for as long as it is held. The Quack API we install lets several processes listen on one port and says nothing,
// so a port that is only looked for and let go can be given to two databases that start together, and a question then reaches the wrong
// one. So the port stays taken on an address beside the database's own, where every other start looks too.
const BESIDE = process.platform === "linux" ? "127.0.0.2" : "::1";
export async function heldPort(wanted = 0): Promise<{ port: number; release: () => void }> {
  for (let tries = 1; ; tries++) {
    const held = await listening(wanted, BESIDE), { port } = held.address() as AddressInfo;
    try {
      const probe = await listening(port, "127.0.0.1"); // nobody listens where the database will
      await new Promise((closed) => probe.close(closed));
      return { port, release: () => { held.close(); } };
    } catch (error) {
      held.close();
      if (wanted || tries === 20) throw error;
    }
  }
}
// A row of /server/monitor (db/routes/server.sql).
type Taken = { what: "use" | "statement" | "kept table"; name: string; mb: number | null; on_disk_mb: number | null; table_rows: number | null };
type Running = { process: ChildProcess; ended: Promise<unknown>; url: string; key: string };

// What a refusal says, without the wrapping: {"detail": [{"loc": …, "msg": …}]} or {"detail": "…"}.
export function detail(body: string): string {
  try {
    const { detail: said } = JSON.parse(body) as { detail: string | { msg: string }[] };
    return typeof said === "string" ? said : said.map((d) => d.msg).join("; ");
  } catch { return body.slice(0, 300); }
}

export class Quack {
  private running?: Promise<Running>;
  private child?: ChildProcess;
  private readonly closed = new WeakSet<ChildProcess>();
  private readonly faulty = new WeakSet<ChildProcess>(); // ended here after a fatal fault
  private asking = 0;
  private readonly busy = { any: 0, small: 0 }; // heavy questions under way, by the place they have
  private readonly waiting: { go: (place: "any" | "small") => void; small: boolean }[] = []; // and those whose turn it is not yet
  private quiet?: NodeJS.Timeout;
  private giving?: Promise<unknown>;
  private toldMemory = -Infinity;
  // `serve` is the file that sets the server up, `root` the repo folder it runs in, `env` what that file reads with getenv,
  // `database` the file it keeps its tables in (in memory if left out). `megabytes` is all the memory the
  // process may ever ask the system for. DuckDB's own limit does not cover every function
  // (len(range(100000000)) alone takes 7 GB); past this one the question fails and the server goes on. A Mac has no such limit.
  // `room` is how many more it may ask for once it answers: how much it stands at by then differs from machine to machine.
  // `heavy` are the routes of which only so many run at once; the rest wait, first come first served. Each holds tens of megabytes for as long as it runs,
  // and with more of them than processors each only takes longer. One more place is for those that say they are `small`: behind six big cities a search
  // of one ZIP code took 9 s, and takes 1.5 (docs/evaluation/speed.md). In the line for the others nobody is passed, so big ones get their turn.
  // `quiet` is a route asked once nothing has been under way for `after` milliseconds, to hand back memory that is only kept in case.
  constructor(private readonly serve: string, private readonly set: { root?: string; env?: Record<string, string>; database?: string;
    megabytes?: number; room?: number; heavy?: { routes: RegExp; at_once: number }; quiet?: { path: string; after: number } } = {}) {}

  // The folder the files it is given are named from.
  get root() { return resolve(this.set.root ?? "."); }

  // Which part of the server it is, as the log names it.
  private get part() { return (this.set.database ?? ":memory:") === ":memory:" ? "sql" as const : "homes" as const; }

  // The process that answers now. What is kept in its memory goes with it: another one knows nothing of it.
  get answering(): object | undefined { return this.child; }

  start(): Promise<unknown> {
    return this.running ??= this.begin().catch((error: unknown) => this.beginAnew(error)).catch((error: unknown) => { this.running = undefined; throw error; });
  }

  // The file holds only what can be read again. One that cannot be opened, as after the machine stopped in the middle of writing it, is put
  // aside and an empty one takes its place; or the server would never start again. Not one that another server is using.
  private async beginAnew(error: unknown): Promise<Running> {
    const { database = ":memory:" } = this.set, file = resolve(this.root, database), said = String(error);
    if (database === ":memory:" || !existsSync(file) || !said.includes("did not start") || /could not set lock|conflicting lock/i.test(said)) throw error;
    const move = (from: string, to: string) => {
      for (const end of ["", ".wal"]) {
        rmSync(file + to + end, { force: true });
        if (existsSync(file + from + end)) renameSync(file + from + end, file + to + end);
      }
    };
    move("", ".broken");
    const begun = await this.begin().catch(() => { move(".broken", ""); throw error; }); // it was not the file's fault
    log("data.set_aside", { serve: basename(this.serve), "error.type": reason(error) }, "ERROR");
    return begun;
  }

  private async begin(): Promise<Running> {
    const { env = {}, database = ":memory:", megabytes } = this.set;
    if (database !== ":memory:") mkdirSync(dirname(resolve(this.root, database)), { recursive: true });
    const { port, release } = await heldPort(), key = randomUUID(), folder = this.root, began = performance.now(), endedBefore = endedForMemory() ?? 0;
    const limits = megabytes ? `ulimit -v ${megabytes * 1000} 2>/dev/null; echo 1000 2>/dev/null >/proc/$$/oom_score_adj; ` : "";
    // DuckDB's allocator keeps memory it was given back, and the limit counts addresses, used or not: after heavy questions at once the
    // process stood at 2,800 MB of the 3,000 it then had, with 250 MB in use, and refused what a new one answers. Zero decay gives memory back the moment
    // it is free, and retain:false its addresses too: it then stays under 800 MB.
    // The C library's allocator now and then kept 50 MB after a burst, and maybe 500 once; with both its thresholds held low it did not in
    // 144 bursts.
    const allocator: Record<string, string> = megabytes ? { DUCKDB_JE_MALLOC_CONF: "retain:false,dirty_decay_ms:0,muzzy_decay_ms:0",
      MALLOC_TRIM_THRESHOLD_: "131072", MALLOC_MMAP_THRESHOLD_: "131072" } : {};
    // Its input stays open for as long as this process lives, and it ends when that closes: none is ever left behind.
    const DUCKDB_JE_MALLOC_CONF = allocator.DUCKDB_JE_MALLOC_CONF ?? process.env.DUCKDB_JE_MALLOC_CONF;
    const child = spawn("/bin/sh", ["-c", `${limits}exec "$0" -no-agent -batch -noheader -list "$1"`, process.env.DUCKDB ?? "duckdb", database],
      { cwd: folder, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...allocator, ...env, QUACK_PORT: String(port), QUACK_KEY: key,
        QUACK_FOLDER: folder, MALLOC_ARENA_MAX: "2" } });
    let said = "", ended = false, answered = false, running: Running | undefined;
    child.stderr!.on("data", (text: Buffer) => { said = (said + text.toString()).slice(-2000); });
    // What DuckDB logs of its statements (db/log.sql). The process "sql" runs what ChatGPT wrote, so of that not even the shape is told.
    const statements = new Statements(this.part, this.part === "homes", () => { if (running) void this.tellMemory(running, statements, true); });
    const tellHeight = () => { if (running) void this.tellMemory(running, statements, false); };
    child.stdout!.setEncoding("utf8").on("data", (text: string) => { statements.read(text); });
    child.stdin!.on("error", () => {}); // it ended first
    if (child.pid) PARTS.set(child.pid, this.part);
    child.once("error", (error) => { said = error.message; ended = true; release(); });
    const gone = new Promise((end) => child.once("exit", (code, signal) => {
      ended = true;
      release();
      PARTS.delete(child.pid!);
      atHeight.delete(tellHeight);
      // One that ends by itself while in use is started again at the next question, so nobody would ever hear of it. SIGKILL means the system took its memory,
      // unless it was ended here for a fault of DuckDB's own.
      const killed = (endedForMemory() ?? 0) - endedBefore;
      const why = this.faulty.has(child) ? { why: "fatal fault" } : signal === "SIGKILL" && killed > 0 ? { why: "out of memory: the system ended it" } : {};
      if (answered && !this.closed.has(child)) log("data.ended", { serve: basename(this.serve), exit_code: code, signal, ...why, last_words: lastWords(said),
        ...lastSeen(child.pid), under_way: routesUnderWay(), statements: statements.underWay(), up_ms: Math.round(performance.now() - began) }, "ERROR");
      if (this.child === child) {
        this.child = undefined;
        if (answered) this.running = undefined; // one that never answered is still being started, and start() says how that ends
      }
      end(null);
    }));
    this.child = child;
    child.stdin!.write(`.read ${this.serve}\n`);
    const begun: Running = { process: child, ended: gone, url: `http://127.0.0.1:${port}`, key };
    for (let waited = 0; waited < 60_000; waited += 25) {
      if (this.closed.has(child)) throw new Error(`${this.serve} was closed while it started`);
      if (ended) throw new Error(`${this.serve} did not start: ${said.trim().split("\n").slice(-4).join(" ")}`);
      if (await fetch(`${begun.url}/health`).then((answer) => answer.ok, () => false)) {
        answered = true;
        running = begun;
        const addresses_mb = await this.leaveRoom(child);
        if (ended) throw new QuackEnded(`${this.serve} ended as soon as it had started`);
        atHeight.add(tellHeight);
        void this.tellStart(begun, { duration_ms: Math.round(performance.now() - began), allocator: DUCKDB_JE_MALLOC_CONF, addresses_mb });
        return begun;
      }
      await new Promise((go) => setTimeout(go, 25));
    }
    child.kill("SIGKILL");
    throw new Error(`${this.serve} did not answer within a minute`);
  }

  // A process may lower the limit of one it started, but the shell's ulimit is set before anybody knows what a start takes. Where that cannot be done (a Mac),
  // the first limit stays, if there is one. Answers the addresses it stands at.
  private async leaveRoom(child: ChildProcess): Promise<number | undefined> {
    const { room } = this.set;
    if (!room) return undefined;
    const at = addressesOf(child.pid), most = ((at ?? 0) + room) * 1e6;
    const error = at ? await new Promise((done) => execFile("prlimit", ["--pid", String(child.pid), `--as=${most}:${most}`], done))
      : new Error("how much it stands at cannot be read");
    if (error) log("data.no_ceiling", { serve: basename(this.serve), "error.type": reason(error) }, "WARN");
    return at;
  }

  // The rows of a route. With a body it is a POST.
  async rows<Row>(path: string, body?: unknown, { small = false } = {}): Promise<Row[]> {
    this.asking++;
    clearTimeout(this.quiet);
    try {
      await this.giving; // for its few milliseconds a question would have too little memory
      return await this.inTurn(path, small, (waited_ms) => this.answer<Row>(path, body, waited_ms));
    } finally { if (--this.asking === 0) this.whenQuiet(); }
  }
  // One that waited goes to the process it was asked of or to none, as one under way does: a table it names, or is to make, means something else in the next.
  private async inTurn<T>(path: string, small: boolean, ask: (waited_ms?: number) => Promise<T>): Promise<T> {
    const { heavy } = this.set, { running } = this, began = performance.now();
    if (!heavy?.routes.test(path)) return ask();
    let place: "any" | "small" | undefined = small && !this.busy.small ? "small" : this.busy.any < heavy.at_once ? "any" : undefined;
    const waited = !place;
    if (place) this.busy[place]++;
    else place = await new Promise<"any" | "small">((go) => this.waiting.push({ go, small })); // the one that ends hands its place on
    try {
      if (waited && this.running !== running) throw new QuackEnded(`${this.serve} ended before ${path} had its turn`);
      return await ask(waited ? Math.round(performance.now() - began) : undefined);
    } finally {
      const next = this.waiting.findIndex((one) => place === "any" || one.small);
      if (next < 0) this.busy[place]--; else this.waiting.splice(next, 1)[0]!.go(place);
    }
  }
  private whenQuiet() {
    const { quiet } = this.set;
    if (!quiet) return;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      if (this.asking || !this.child) return; // one that ended has nothing to hand back, and is not started for this
      this.giving = this.answer(quiet.path, {}).catch((error: unknown) => log("data.give_back", { serve: basename(this.serve), "error.type": reason(error) },
        "WARN")).finally(() => { this.giving = undefined; });
    }, quiet.after).unref();
  }

  private async answer<Row>(path: string, body?: unknown, waited_ms?: number): Promise<Row[]> {
    await this.start();
    const running = await this.running!, told = asking(this.part, path, () => running.process.pid, waited_ms);
    try {
      const rows = await this.put<Row>(running, path, body);
      told();
      return rows;
    } catch (error) { told(error, error instanceof RouteError ? error.status : undefined); throw error; }
  }

  private async put<Row>({ url, key, ended, process: child }: Running, path: string, body?: unknown): Promise<Row[]> {
    const ask = () => fetch(url + path, { method: body === undefined ? "GET" : "POST", headers: { "X-API-Key": key, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    let answer: Response, text: string;
    try {
      // A connection kept open may be closed by the server in the same moment it is used again: then once more, on a new one.
      answer = await ask().catch((error: unknown) => { if (this.child !== child) throw error; return ask(); });
      text = await answer.text();
    } catch {
      await Promise.race([ended, new Promise((go) => setTimeout(go, 1000))]); // so that the next call finds it gone
      throw new QuackEnded(`${this.serve} ended while answering ${path}`);
    }
    if (answer.ok) return JSON.parse(text) as Row[];
    // After a fatal fault, such as running out of memory while it writes, DuckDB refuses every question until it is started again.
    if (text.includes("database has been invalidated")) {
      this.faulty.add(child);
      child.kill("SIGKILL");
      await ended;
      throw new QuackEnded(`${this.serve} had a fatal fault before ${path}`);
    }
    throw new RouteError(answer.status, detail(text));
  }

  // Which DuckDB and which Quack API answer, and how they are set. A question of the log's own is not one of the plugin's, so it is not counted.
  private async tellStart(running: Running, how: { duration_ms: number; allocator?: string; addresses_mb?: number }) {
    const set = await this.put<{ name: string; value: string | null }>(running, "/server/settings").catch(() => []);
    const { duckdb, quackapi, ...settings } = Object.fromEntries(set.map((s) => [s.name, s.value]));
    log("data.start", { serve: basename(this.serve), pid: running.process.pid, ...how, duckdb, quackapi,
      settings: Object.entries(settings).map(([name, value]) => `${name} ${value ?? "as it comes"}`) });
  }
  // What the memory is used for, in DuckDB's own words, and which statement took it. A DuckDB that refused a question for want of memory still
  // answers this one. After such a refusal once in five seconds is enough.
  private async tellMemory(running: Running, statements: Statements, short: boolean) {
    if (short && performance.now() - this.toldMemory < 5000) return;
    if (short) this.toldMemory = performance.now();
    const seen = { part: this.part, pid: running.process.pid, ...memoryByPart(), under_way: routesUnderWay() }, open = statements.byConnection();
    const taken = await this.put<Taken>(running, "/server/monitor").catch(() => undefined), of = (what: Taken["what"]) => taken?.filter((t) => t.what === what);
    // What the process holds beyond what DuckDB counts: its memory_limit cannot keep that down.
    const held_mb = memoryOf(running.process.pid), counted_mb = of("use")?.reduce((sum, u) => sum + (u.mb ?? 0), 0);
    const size = (t: Taken) => `${t.mb ?? 0} MB${t.on_disk_mb ? `, ${t.on_disk_mb} on disk` : ""}`;
    log(short ? "data.out_of_memory" : "data.memory", { ...seen, held_mb, counted_mb,
      uncounted_mb: held_mb !== undefined && counted_mb !== undefined ? held_mb - counted_mb : undefined,
        used_for: of("use")?.map((u) => `${u.name} ${size(u)}`),
      statements: of("statement")?.flatMap((s) => (open.has(Number(s.name)) ? [`${size(s)}: ${open.get(Number(s.name))}`] : [])),
      kept_tables: of("kept table")?.length, kept_rows: of("kept table")?.reduce((sum, t) => sum + (t.table_rows ?? 0), 0) }, short ? "ERROR" : "INFO");
  }

  close() {
    clearTimeout(this.quiet);
    if (!this.child) return;
    this.closed.add(this.child);
    this.child.kill("SIGKILL");
  }
}
