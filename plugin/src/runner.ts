// Runs the control table (db/0_control.sql) through its routes (db/routes/fetch.sql). A task
// starts the moment it is asked for, next to all the others; the only
// limit is how many requests one source may have open at once. Nothing here waits, sleeps or looks at a clock.
import { EventEmitter } from "node:events";
import { log, reason } from "./log.js";
import type { Quack } from "./quack.js";

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// One row of fetch_tasks, as a question asks for it.
export type Task = { task: string; source: string; area: string | null; label: string; detail: Record<string, unknown>; place: number };
export type Landed = { task: string; source: string; area: string | null; label: string; state: "done" | "failed"; landed: number };
// Does one task: fetches it and writes its own rows. It may ask for more tasks, such as the later pages of a site.
export type Work = (task: Pick<Task, "task" | "source" | "area" | "detail">, ask: (tasks: Task[]) => Promise<void>) => Promise<void>;

// The site said no (401, 403, 429, or a page asking for proof of a browser). It is asked for nothing more until `until`.
export class Refused extends Error {
  constructor(readonly status: number | string, readonly until: Date) { super(`the site refused (${status})`); }
}

type Ended = Landed & { waited_ms: number; duration_ms: number };

export function taskRunner(quack: Quack, work: Work) {
  const events = new EventEmitter().setMaxListeners(0);
  const tell = (ended: Landed[]) => { for (const { task, source, area, label, state, landed } of ended) events.emit(
    "landed", { task, source, area, label, state, landed } satisfies Landed); };
  // Whoever writes to the control table takes a turn, so that no two statements ever want the same row. Bookkeeping only: each
  // is one short local statement, and the fetches themselves run side by side.
  let turn: Promise<unknown> = Promise.resolve();
  const write = <Row>(path: string, body: unknown = {}) => {
    const mine = turn.then(() => quack.rows<Row>(`/fetch${path}`, body));
    turn = mine.catch(() => undefined);
    return mine;
  };

  // Adds what is not there yet and starts it. A task that is running, or done and still fresh, is left alone.
  const ask = async (tasks: Task[]): Promise<void> => {
    const wanted = [...new Map(tasks.map((t) => [t.task, t])).values()];
    if (!wanted.length) return;
    await write("/ask", { tasks: wanted.map(({ task, source, area, label, detail, place }) => ({ task, source, area, label, detail, place })) });
    start();
  };

  const broke = (error: unknown) => log("control_table", { error: reason(error) }, "ERROR");

  const unwritten = (failure: unknown) => { broke(failure); return []; };

  const end = async (task: string, source: string, error?: unknown) => {
    // A task must never stay 'running' once its work has ended, or every search that asked for it waits for good. If the
    // bookkeeping itself fails, the task is put down as failed in the plainest way there is, and may be asked for again at once.
    const ended: (Landed & Partial<Ended>)[] = await write<Ended>("/end", { task, source, error: error === undefined ? null : message(error) })
      .catch(async (failure: unknown) => {
      broke(failure);
      return write<Landed>("/give_up", { task, error: `its ending could not be written: ${message(failure)}` }).catch(unwritten);
    });
    const { state, waited_ms, duration_ms } = ended[0] ?? { state: "failed" };
    if (error instanceof Refused) {
      const until = error.until.toISOString(), refusal = { source, until, why: `not asked: ${error.message}, closed to us until ${until}` };
      // Not written down, the site is asked once more and says no again: whoever waits for this task hears of it all the same.
      ended.push(...await write("/close", refusal).then(() => write<Landed>("/refuse", refusal)).catch(unwritten));
    }
    // Every page asks for the places of its homes, and one lookup takes the addresses of all of them. Once none is left, the lookups
    // still in line have nothing to do: they end here together, and not one by one with a search made again after each.
    if (task.startsWith("locate|")) ended.push(...await write<Landed>("/none_lost").catch(unwritten));
    tell(ended);
    start();
    // Written after everyone waiting has been told. The task's name holds what was asked for,
    // so the line leaves it out; fetch_tasks has it, with the whole error.
    log("fetch.task", { source, kind: task.split("|")[0], state, waited_ms, duration_ms, refused: error instanceof Refused,
      ...(error === undefined ? {} : { error: reason(error) }) }, error === undefined ? "INFO" : "WARN");
  };

  // One statement both picks and claims, so nothing is ever started twice. One still in line will see all that was asked for or ended
  // before its turn, so nobody needs to line up another behind it.
  // A look that fails, as when the database ended under it, is made again: with nothing running, no ending would bring the next one.
  let inLine = false;
  const start = (tries = 3) => {
    if (inLine) return;
    inLine = true;
    void turn.then(() => { inLine = false; });
    void write<{ task: string; source: string; area: string | null; detail: string }>("/claim").then((claimed) => {
      for (const { detail, ...task } of claimed) {
        void work({ ...task, detail: JSON.parse(detail) }, ask)
          .then(() => end(task.task, task.source), (error) => end(task.task, task.source, error ?? "failed"))
          .catch(broke);
      }
    }).catch((error: unknown) => { broke(error); if (tries > 1) start(tries - 1); });
  };

  // Listens, from the moment it is called, for the next task to land that `mine` wants to hear about.
  const next = (mine: (task: Landed) => boolean, signal?: AbortSignal) => {
    let stop!: () => void;
    const heard = new Promise<void>((resolve, reject) => {
      const listen = (task: Landed) => { if (mine(task)) resolve(); };
      const abort = () => reject(signal!.reason);
      stop = () => { events.off("landed", listen); signal?.removeEventListener("abort", abort); };
      events.on("landed", listen);
      if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
    });
    heard.catch(() => undefined); // the one who called may have stopped listening
    return { heard, stop };
  };
  return { ask, start: () => start(), next };
}
export type Runner = ReturnType<typeof taskRunner>;
