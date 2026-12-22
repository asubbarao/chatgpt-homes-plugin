// Runs the control table (db/0_control.sql). A task starts the moment it is asked for, next to all the others; the only
// limit is how many requests one source may have open at once. Nothing here waits, sleeps or looks at a clock.
import { EventEmitter } from "node:events";
import type { DuckDBConnection, DuckDBInstance, DuckDBValue } from "@duckdb/node-api";
import { log, reason } from "./log.js";

export type Rows = <T = Record<string, any>>(sql: string, values?: DuckDBValue[]) => Promise<T[]>;
export const reader = (db: DuckDBConnection): Rows => async <T>(sql: string, values: DuckDBValue[] = []) =>
  (await db.runAndReadAll(sql, values)).getRowObjectsJson() as T[];
// Each question gets a connection of its own, so none waits for another.
export async function withConnection<T>(instance: DuckDBInstance, doing: (db: DuckDBConnection) => Promise<T>): Promise<T> {
  const db = await instance.connect();
  try { return await doing(db); } finally { db.closeSync(); }
}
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

export async function taskRunner(instance: DuckDBInstance, work: Work) {
  // Bookkeeping only: each step below is one short local statement, so they need no turns or locks of their own.
  const rows = reader(await instance.connect());
  const events = new EventEmitter().setMaxListeners(0);
  const tell = (ended: Landed[]) => { for (const task of ended) events.emit("landed", { ...task, landed: Number(task.landed) }); };
  const ENDED = "RETURNING task, source, area, label, state, landed";

  // Adds what is not there yet and starts it. A task that is running, or done and still fresh, is left alone.
  const ask = async (tasks: Task[]): Promise<void> => {
    const wanted = [...new Map(tasks.map((t) => [t.task, t])).values()];
    if (!wanted.length) return;
    await rows(`INSERT INTO fetch_tasks (task, source, area, label, detail, place, state, asked_at, error, due_again)
      SELECT t.task, t.source, t.area, t.label, t.detail::JSON, t.place, CASE WHEN closed_until > now() THEN 'failed' ELSE 'due' END, now(),
        CASE WHEN closed_until > now() THEN closed_because END, CASE WHEN closed_until > now() THEN closed_until END
      FROM (VALUES ${wanted.map(() => "(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::INTEGER)").join(", ")}) t(task, source, area, label, detail, place) JOIN fetch_sources USING (source)
      ON CONFLICT (task) DO UPDATE SET state = excluded.state, detail = excluded.detail, place = excluded.place, asked_at = excluded.asked_at, started_at = NULL,
        error = excluded.error, due_again = excluded.due_again
      WHERE fetch_tasks.state IN ('done', 'failed') AND fetch_tasks.due_again <= now()`,
      wanted.flatMap((t) => [t.task, t.source, t.area, t.label, JSON.stringify(t.detail), t.place]));
    start();
  };

  const broke = (error: unknown) => log("control_table", { error: reason(error) }, "ERROR");

  const end = async (task: string, source: string, error?: unknown) => {
    const state = error === undefined ? "done" : "failed";
    // A task must never stay 'running' once its work has ended, or every search that asked for it waits for good. If the
    // bookkeeping itself fails, the task is put down as failed in the plainest way there is, and may be asked for again at once.
    const ended = await rows<Landed>(`UPDATE fetch_tasks SET state = ?, finished_at = now(), landed = nextval('landings'), error = ?,
        due_again = now() + (SELECT CASE WHEN ? = 'failed' THEN retry_after_failure ELSE fresh_for END FROM fetch_sources WHERE source = ?)
      WHERE task = ? ${ENDED}`, [state, error === undefined ? null : message(error), state, source, task]).catch(async (failure: unknown) => {
      broke(failure);
      return rows<Landed>(`UPDATE fetch_tasks SET state = 'failed', finished_at = now(), landed = (SELECT coalesce(max(landed), 0) + 1 FROM fetch_tasks), error = ?, due_again = now() WHERE task = ? ${ENDED}`,
        [`its ending could not be written: ${message(failure)}`, task]);
    });
    if (error instanceof Refused) {
      const until = error.until.toISOString(), why = `not asked: ${error.message}, closed to us until ${until}`;
      await rows("UPDATE fetch_sources SET closed_until = ?::TIMESTAMPTZ, closed_because = ? WHERE source = ?", [until, why, source]);
      ended.push(...await rows<Landed>(`UPDATE fetch_tasks SET state = 'failed', finished_at = now(), landed = nextval('landings'), error = ?, due_again = ?::TIMESTAMPTZ
        WHERE source = ? AND state = 'due' ${ENDED}`, [why, until, source]));
    }
    tell(ended);
    start();
    // Written after everyone waiting has been told. The task's name holds what was asked for, so the line leaves it out; fetch_tasks has it, with the whole error.
    const [took] = await rows<{ waited_ms: number; duration_ms: number }>("SELECT date_diff('millisecond', asked_at, started_at)::INTEGER AS waited_ms, date_diff('millisecond', started_at, finished_at)::INTEGER AS duration_ms FROM fetch_tasks WHERE task = ?", [task]);
    log("fetch.task", { source, kind: task.split("|")[0], state, ...took, refused: error instanceof Refused, ...(error === undefined ? {} : { error: reason(error) }) }, error === undefined ? "INFO" : "WARN");
  };


  // One statement both picks and claims, so nothing is ever started twice.
  const start = () => {
    void rows<{ task: string; source: string; area: string | null; detail: string }>(
      "UPDATE fetch_tasks SET state = 'running', started_at = now() WHERE task IN (FROM tasks_to_start) RETURNING task, source, area, detail::VARCHAR AS detail",
    ).then((claimed) => {
      for (const { detail, ...task } of claimed) {
        void work({ ...task, detail: JSON.parse(detail) }, ask).then(() => end(task.task, task.source), (error) => end(task.task, task.source, error ?? "failed"))
          .catch(broke);
      }
    }).catch(broke);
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
  return { ask, start, next, rows };
}
export type Runner = Awaited<ReturnType<typeof taskRunner>>;
