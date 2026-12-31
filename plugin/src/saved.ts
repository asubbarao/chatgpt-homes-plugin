// Where the homes that were read are saved, so that they need not be fetched and cleaned up again after the server has slept.
import { existsSync, rmSync, statSync } from "node:fs";
import { log } from "./log.js";

// Railway's volume has 500 MB, the map takes 198 of them, and until it is tidied an earlier map up to 120 more. A city asked for takes about 10 MB.
export const MOST_ON_VOLUME = 100_000_000;

// On Railway the container's own disk is new after a sleep and after a deploy. The volume stays, and the map is on it already. A file that has grown
// too large there goes at the next start, with one that was put aside because it did not open (Quack.beginAnew): all of it can be read again.
export function savedIn(env: NodeJS.ProcessEnv = process.env, most = MOST_ON_VOLUME): string {
  const volume = env.RAILWAY_VOLUME_MOUNT_PATH;
  if (env.HOMES_DB || !volume) return env.HOMES_DB ?? "data/landed.duckdb";
  const path = `${volume}/homes.duckdb`, files = [path, `${path}.wal`].filter((file) => existsSync(file));
  const held = files.reduce((sum, file) => sum + statSync(file).size, 0), full = held > most;
  for (const file of [...(full ? files : []), `${path}.broken`, `${path}.broken.wal`]) rmSync(file, { force: true });
  log("homes.saved", { outcome: full ? "too large, begun afresh" : files.length ? "kept" : "none yet", mb: Math.round(held / 1e6) });
  return path;
}
