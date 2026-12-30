// What is outside a home's door: the nearest place of each everyday kind within a mile, from the map that ships with the plugin.
import type { Home } from "./homes.js";
import { log, reason } from "./log.js";
import type { Places } from "./query.js";
import { WALK_KINDS } from "./words.js";

export type Step = { kind: string; name: string | null; miles: number; latitude: number; longitude: number };
const STEPS = 9; // more than this do not fit on one line
const DOORS = 12; // that one question answers for (db/routes/map.sql)
export const KEPT_DOORS = 2000; // about 3 MB; the oldest go first
// By place, for as long as the server runs: neither a door nor the map moves. A conversation asks about the same homes five times or more, when
// they are found, listed, opened and compared, and each time cost 60 to 70 ms of the map.
const KEPT = new WeakMap<Places, Map<string, Promise<Step[]>>>();
const at = ({ latitude, longitude }: Pick<Home, "latitude" | "longitude">) => `${latitude},${longitude}`;

// Asks for the doors nobody has asked about yet. One that failed is forgotten, so that the next question asks again.
function ask(places: Places, homes: Home[]): Map<string, Promise<Step[]>> {
  const kept = KEPT.get(places) ?? new Map<string, Promise<Step[]>>(), found = new Map<string, Promise<Step[]>>();
  KEPT.set(places, kept);
  const fresh = [...new Map(homes.filter((h) => !kept.has(at(h))).map((h) => [at(h), h])).values()];
  for (let i = 0; i < fresh.length; i += DOORS) {
    const part = fresh.slice(i, i + DOORS), doors = part.map(({ latitude, longitude }) => ({ latitude, longitude }));
    const answer = places.rows<Step & { door: number }>("/walks", { doors, kinds: WALK_KINDS });
    for (const [n, home] of part.entries()) {
      const steps = answer.then((all) => all.filter(({ door }) => door === n).slice(0, STEPS).map(({ door: _, ...step }) => step));
      kept.set(at(home), steps);
      steps.catch(() => { if (kept.get(at(home)) === steps) kept.delete(at(home)); });
    }
  }
  for (const home of homes) found.set(at(home), kept.get(at(home))!);
  for (const old of [...kept.keys()].slice(0, -KEPT_DOORS)) kept.delete(old);
  return found;
}

// By home_id, nearest first. A home whose location is not known has none. This is an extra, so a failure leaves it out and is logged.
export async function walks(places: Places | undefined, homes: Home[]): Promise<Record<string, Step[]>> {
  const placed = homes.filter((h) => h.latitude !== null && h.longitude !== null), found: Record<string, Step[]> = {};
  if (!places || !placed.length) return found;
  try {
    const kept = ask(places, placed);
    await Promise.all(placed.map(async (home) => { const steps = await kept.get(at(home))!; if (steps.length) found[home.home_id] = steps; }));
  } catch (error) { log("places.walk", { outcome: "error", "error.type": reason(error) }, "WARN"); }
  return found;
}
