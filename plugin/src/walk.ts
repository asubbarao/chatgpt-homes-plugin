// What is outside a home's door: the nearest place of each everyday kind within a mile, from the map that ships with the plugin.
import type { Home } from "./homes.js";
import { log, reason } from "./log.js";
import type { Places } from "./query.js";

export type Step = { kind: string; name: string | null; miles: number };
const KINDS = ["restaurant", "coffee_shop", "park", "playground", "train_station", "grocery", "farmers_market", "library", "school", "museum", "movie_theater", "live_venue", "pharmacy"];
const DEGREE = 69, STEPS = 9; // miles in a degree of latitude; more steps than this do not fit on one line

// By home_id, nearest first. A home whose location is not known has none. This is an extra, so a failure leaves it out and is logged.
export async function walks(places: Places | undefined, homes: Home[]): Promise<Record<string, Step[]>> {
  const placed = homes.filter((h) => h.latitude !== null && h.longitude !== null).slice(0, 12), found: Record<string, Step[]> = {};
  if (!places || !placed.length) return found;
  try {
    const { rows } = await places.ours(`WITH h AS (FROM (VALUES ${placed.map((h, i) => `(${i}, ${Number(h.latitude)}::DOUBLE, ${Number(h.longitude)}::DOUBLE)`).join(", ")}) t(i, la, lo)),
      near AS (SELECT i, kind, name, static_miles(p.latitude, p.longitude, la, lo) AS miles FROM h JOIN places p
        ON p.latitude BETWEEN la - 1 / ${DEGREE} AND la + 1 / ${DEGREE} AND p.longitude BETWEEN lo - 1 / (${DEGREE} * cos(radians(la))) AND lo + 1 / (${DEGREE} * cos(radians(la)))
        WHERE kind IN (${KINDS.map((kind) => `'${kind}'`).join(", ")}) AND (kind IN ('park', 'playground') OR name IS NOT NULL) AND NOT regexp_matches(coalesce(name, ''), '\\.(com|net|org)$', 'i'))
      SELECT i, kind, struct_extract(arg_min({'name': name}, miles), 'name') AS name, round(min(miles), 2) AS miles FROM near WHERE miles <= 1 GROUP BY i, kind ORDER BY i, min(miles), kind`);
    for (const row of rows as { i: number; kind: string; name: string | null; miles: number }[]) {
      const steps = (found[placed[row.i]!.home_id] ??= []);
      if (steps.length < STEPS) steps.push({ kind: row.kind, name: row.name, miles: row.miles });
    }
  } catch (error) { log("places.walk", { outcome: "error", "error.type": reason(error) }, "WARN"); }
  return found;
}
