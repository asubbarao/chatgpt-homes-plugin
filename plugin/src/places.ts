// What the map in the view draws besides homes, from the static layer that ships with the plugin. Fetches nothing.
import { z } from "zod";
import type { Homes, PlaceAsk } from "./homes.js";
import type { Where } from "./plan.js";

export const box = z.object({ south: z.number().min(-90).max(90), west: z.number().min(-180).max(180), north: z.number().min(-90).max(90), east: z.number().min(-180).max(180) });
export type Box = z.infer<typeof box>;
export const mapPlace = z.object({ kind: z.string(), name: z.string().nullable(), latitude: z.number(), longitude: z.number() });
export type MapPlace = z.infer<typeof mapPlace>;

const WIDEST = 0.6; // degrees. Wider than a metro area there are too many places to tell apart, so none are drawn.
const EACH = 30;    // of each kind, those nearest the middle

export async function placesIn(homes: Homes, { south, west, north, east }: Box, kinds: string[], asked: PlaceAsk[] = []): Promise<MapPlace[]> {
  if (north <= south || east <= west || north - south > WIDEST || east - west > WIDEST * 1.6) return [];
  // Asked for a high school, only high schools are marked, not every school.
  const asks = kinds.flatMap((kind) => { const own: PlaceAsk[] = asked.filter((a) => a.kind === kind); return own.length ? own : [{ kind: kind as PlaceAsk["kind"] }]; })
    .map(({ kind, detail, name, min_students, max_students }) => ({ kind, detail: detail ?? null, name: name ?? null, min_students: min_students ?? null, max_students: max_students ?? null }));
  return homes.query<MapPlace>(`
    WITH asks AS MATERIALIZED (SELECT a.kind, lower(a.detail) AS detail, lower(a.name) AS name, a.min_students, a.max_students
      FROM (SELECT unnest(?::JSON::STRUCT(kind VARCHAR, detail VARCHAR, name VARCHAR, min_students INTEGER, max_students INTEGER)[]) AS a))
    SELECT kind, name, latitude::DOUBLE AS latitude, longitude::DOUBLE AS longitude FROM static_points t
    WHERE x BETWEEN tile_x(?::DOUBLE) AND tile_x(?::DOUBLE) AND y BETWEEN tile_y(?::DOUBLE) AND tile_y(?::DOUBLE)
      AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? AND NOT outline
      AND EXISTS (FROM asks a WHERE a.kind = t.kind AND contains(lower(coalesce(t.detail, '')), coalesce(a.detail, '')) AND contains(lower(coalesce(t.name, '')), coalesce(a.name, ''))
        AND coalesce(t.students, 0) BETWEEN coalesce(a.min_students, 0) AND coalesce(a.max_students, 1000000))
    QUALIFY row_number() OVER (PARTITION BY kind ORDER BY miles_between(latitude, longitude, ?::DOUBLE, ?::DOUBLE), name) <= ${EACH}`,
    [JSON.stringify(asks), west, east, south, north, south, north, west, east, (south + north) / 2, (west + east) / 2]);
}

// Where to point the map before any home has landed: around the middles of the search's ZIP codes.
export async function boxOf(homes: Homes, { city, state, zip_code, zip_codes }: Partial<Where>): Promise<Box | null> {
  const zips = zip_codes?.length ? zip_codes : zip_code ? [zip_code] : null;
  const [found] = await homes.query<{ [K in keyof Box]: number | null }>(`
    SELECT min(latitude) - 0.02 AS south, min(longitude) - 0.02 AS west, max(latitude) + 0.02 AS north, max(longitude) + 0.02 AS east FROM static_zips
    WHERE CASE WHEN ?::VARCHAR IS NOT NULL THEN list_contains(?::JSON::VARCHAR[], zip_code) ELSE zip_code IN (SELECT zip_code FROM zips_of(?::VARCHAR, ?::VARCHAR)) END`,
    [zips && "zips", JSON.stringify(zips ?? []), city ?? "", state ?? ""]);
  return found && found.south !== null ? found as Box : null;
}
