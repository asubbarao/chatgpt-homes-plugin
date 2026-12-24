// What the map in the view draws besides homes, from the static layer that ships with the plugin. Fetches nothing.
import { z } from "zod";
import type { Homes, PlaceAsk } from "./homes.js";
import type { Where } from "./plan.js";
import type { Places } from "./query.js";

export const box = z.object({ south: z.number().min(-90).max(90), west: z.number().min(-180).max(180), north: z.number().min(-90).max(90),
  east: z.number().min(-180).max(180) });
export type Box = z.infer<typeof box>;
export const mapPlace = z.object({ kind: z.string(), name: z.string().nullable(), latitude: z.number(), longitude: z.number() });
export type MapPlace = z.infer<typeof mapPlace>;

const WIDEST = 0.6; // degrees. Wider than a metro area there are too many places to tell apart, so none are drawn.

export async function placesIn(map: Places, { south, west, north, east }: Box, kinds: string[], asked: PlaceAsk[] = []): Promise<MapPlace[]> {
  if (north <= south || east <= west || north - south > WIDEST || east - west > WIDEST * 1.6) return [];
  // Asked for a high school, only high schools are marked, not every school.
  const asks = kinds.flatMap(
    (kind) => { const own: PlaceAsk[] = asked.filter((a) => a.kind === kind); return own.length ? own : [{ kind: kind as PlaceAsk["kind"] }]; })
    .map(({ kind, detail, name, min_students, max_students }) =>
      ({ kind, detail: detail ?? null, name: name ?? null, min_students: min_students ?? null, max_students: max_students ?? null }));
  return map.rows<MapPlace>("/places", { south, west, north, east, asks });
}

// Places of a name, around the middle of what the map shows: as wide as a metro area, however close the map is.
export const placesCalled = (map: Places, { south, west, north, east }: Box, words: string) => {
  const latitude = (south + north) / 2, longitude = (west + east) / 2;
  return map.rows<MapPlace>("/called", { south: latitude - WIDEST / 2, north: latitude + WIDEST / 2, west: longitude - WIDEST * 0.8,
    east: longitude + WIDEST * 0.8, words });
};

// Where to point the map before any home has landed: around the middles of the search's ZIP codes.
export async function boxOf(homes: Homes, { city, state, zip_code, zip_codes }: Partial<Where>): Promise<Box | null> {
  const { addresses: _, ...found } = await homes.extent(zip_codes?.length ? zip_codes : zip_code ? [zip_code] : null, city, state);
  return found.south !== null ? found as Box : null;
}
