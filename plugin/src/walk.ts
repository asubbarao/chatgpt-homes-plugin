// What is outside a home's door: the nearest place of each everyday kind within a mile, from the map that ships with the plugin.
import type { Home } from "./homes.js";
import { log, reason } from "./log.js";
import type { Places } from "./query.js";

export type Step = { kind: string; name: string | null; miles: number; latitude: number; longitude: number };
const KINDS = ["restaurant", "coffee_shop", "park", "playground", "train_station", "grocery", "farmers_market", "library", "school", "museum", "movie_theater", "live_venue", "pharmacy"];
const DEGREE = 69, STEPS = 9; // miles in a degree of latitude; more steps than this do not fit on one line

// By home_id, nearest first. A home whose location is not known has none. This is an extra, so a failure leaves it out and is logged.
export async function walks(places: Places | undefined, homes: Home[]): Promise<Record<string, Step[]>> {
  const placed = homes.filter((h) => h.latitude !== null && h.longitude !== null).slice(0, 12), found: Record<string, Step[]> = {};
  if (!places || !placed.length) return found;
  try {
    const { rows } = await places.ask(`WITH h AS (FROM (VALUES ${placed.map((h, i) => `(${i}, ${Number(h.latitude)}::DOUBLE, ${Number(h.longitude)}::DOUBLE)`).join(", ")}) t(i, la, lo)),
      near AS (SELECT i, kind, name, p.latitude, p.longitude, static_miles(p.latitude, p.longitude, la, lo) AS miles FROM h JOIN places p
        ON p.latitude BETWEEN la - 1 / ${DEGREE} AND la + 1 / ${DEGREE} AND p.longitude BETWEEN lo - 1 / (${DEGREE} * cos(radians(la))) AND lo + 1 / (${DEGREE} * cos(radians(la)))
        WHERE kind IN (${KINDS.map((kind) => `'${kind}'`).join(", ")}) AND (kind IN ('park', 'playground') OR name IS NOT NULL) AND NOT regexp_matches(coalesce(name, ''), '\\.(com|net|org)$', 'i'))
      FROM near SELECT i, kind, name, round(miles, 2) AS miles, round(latitude, 5) AS latitude, round(longitude, 5) AS longitude WHERE miles <= 1
      QUALIFY row_number() OVER (PARTITION BY i, kind ORDER BY near.miles, name) = 1 ORDER BY i, near.miles, kind`);
    for (const { i, ...step } of rows as (Step & { i: number })[]) {
      const steps = (found[placed[i]!.home_id] ??= []);
      if (steps.length < STEPS) steps.push(step);
    }
  } catch (error) { log("places.walk", { outcome: "error", "error.type": reason(error) }, "WARN"); }
  return found;
}
