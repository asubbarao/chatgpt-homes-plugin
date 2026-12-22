// The map's own process (plugin/src/query.ts): holds the locked database, answers one question per message, and ends itself
// when it has grown past what it is allowed, which DuckDB's own memory limit cannot promise for every function.
import { BadQuery, Engine } from "./query.js";
import { message } from "./runner.js";

// process.exit waits for DuckDB, which may be minutes into a question: this does not.
const end = () => process.kill(process.pid, "SIGKILL");
const [ask, folder, root] = process.argv.slice(2), most = Number(process.env.PLACES_PROCESS_MB) * 1e6;
// DuckDB works on other threads, so this keeps running while a question does.
setInterval(() => { if (process.memoryUsage.rss() > most) end(); }, 25).unref();

try {
  const engine = await Engine.open(ask, folder, root);
  process.on("message", ({ id, sql }: { id: number; sql: string }) => {
    engine.ask(sql).then((answer) => process.send!({ id, answer }),
      (error: unknown) => process.send!(error instanceof BadQuery ? { id, bad: error.message } : { id, error: message(error) }));
  });
  process.on("disconnect", end); // the server has gone
  process.send!({ ready: engine.dictionary });
} catch (error) {
  process.send!({ failed: message(error) });
  process.exit(1);
}
