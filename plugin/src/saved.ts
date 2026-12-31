// Where the homes that were read are saved, so that they need not be fetched and cleaned up again after the server has slept.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { log } from "./log.js";

// Railway's volume has 500 MB, the map takes 198 of them, and until it is tidied an earlier map up to 120 more. A city asked for takes about 10 MB.
export const MOST_ON_VOLUME = 100_000_000;

// Tables keep what the SQL of their day made of a page, and CREATE TABLE IF NOT EXISTS leaves them as they were. So homes read by other SQL are not
// used: a better reader or a new column holds for every home at once. This names the SQL that reads and lands homes.
function version(root: string): string {
  const files = ["db", "db/sources", "db/routes"].flatMap((folder) => readdirSync(join(root, folder)).sort().map((file) => join(root, folder, file)));
  return files.filter((file) => file.endsWith(".sql")).reduce((all, file) => all.update(readFileSync(file)), createHash("sha256")).digest("hex").slice(0, 12);
}

// On Railway the container's own disk is new after a sleep and after a deploy. The volume stays, and the map is on it already. A file that has grown
// too large there goes at the next start, with those of other SQL and one that was put aside because it did not open (Quack.beginAnew): all of it can
// be read again.
export function savedIn(env: NodeJS.ProcessEnv = process.env, { most = MOST_ON_VOLUME, root = "." } = {}): string {
  const volume = env.RAILWAY_VOLUME_MOUNT_PATH;
  if (env.HOMES_DB || !volume) return env.HOMES_DB ?? "data/landed.duckdb";
  const name = `homes-${version(root)}.duckdb`, path = join(volume, name), files = [path, `${path}.wal`].filter((file) => existsSync(file));
  const others = readdirSync(volume).filter((file) => /^homes-[0-9a-f]+\.duckdb/.test(file) && !file.startsWith(name)).map((file) => join(volume, file));
  const held = files.reduce((sum, file) => sum + statSync(file).size, 0), full = held > most;
  for (const file of [...(full ? files : []), ...others, `${path}.broken`, `${path}.broken.wal`]) rmSync(file, { force: true, recursive: true });
  const outcome = full ? "too large, begun afresh" : files.length ? "kept" : others.length ? "read by other SQL, begun afresh" : "none yet";
  log("homes.saved", { outcome, mb: Math.round(held / 1e6) });
  return path;
}

// Where the server notes that it runs (keepNotes), under one name whatever the SQL: the first start after a deploy reads how the version before ended.
export const notesFor = (saved: string) => `${saved.replace(/homes-[0-9a-f]+\.duckdb$/, "homes.duckdb")}.running.json`;
