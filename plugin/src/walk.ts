// What is outside a home's door: the nearest place of each everyday kind within a mile, from the map that ships with the plugin.
import type { Home } from "./homes.js";
import { log, reason } from "./log.js";
import type { Places } from "./query.js";
import { WALK_KINDS } from "./words.js";

export type Step = { kind: string; name: string | null; miles: number; latitude: number; longitude: number };
const STEPS = 9; // more than this do not fit on one line
const DOORS = 12; // that one question answers for (db/routes/map.sql)

// By home_id, nearest first. A home whose location is not known has none. This is an extra, so a failure leaves it out and is logged.
export async function walks(places: Places | undefined, homes: Home[]): Promise<Record<string, Step[]>> {
  const placed = homes.filter((h) => h.latitude !== null && h.longitude !== null), found: Record<string, Step[]> = {};
  if (!places || !placed.length) return found;
  try {
    const parts = Array.from({ length: Math.ceil(placed.length / DOORS) }, (_, i) => placed.slice(i * DOORS, (i + 1) * DOORS));
    await Promise.all(parts.map(async (part) => {
      const doors = part.map(({ latitude, longitude }) => ({ latitude, longitude }));
      for (const { door, ...step } of await places.rows<Step & { door: number }>("/walks", { doors, kinds: WALK_KINDS })) {
        const steps = (found[part[door]!.home_id] ??= []);
        if (steps.length < STEPS) steps.push(step);
      }
    }));
  } catch (error) { log("places.walk", { outcome: "error", "error.type": reason(error) }, "WARN"); }
  return found;
}
