// What an area is like, for the map of areas in the view and the lines ChatGPT gets about it. From the map that ships with the
// plugin; no home is fetched. Everything is typical of the area, not measured at a home.
import type { Places } from "./query.js";

export type Part = { latitude: number; longitude: number; miles: number }; // a circle with as much land as one piece of the area
export type Near = { kind: string; name: string | null; miles: number; within_1_mile: number | null };
export type Area = Part & {
  id: string; kind: string; name: string; city: string | null; county: string | null; state: string; zip_code: string | null;
  rent: number | null; home_value: number | null; property_tax: number | null; commute_minutes: number | null;
  restaurants: number | null; coffee_shops: number | null; parks: number | null;
  tags: string[]; near: Near[]; parts: Part[];
};

const ZIP = /^\d{5}$/, KEY = /^[0-9A-Z]{5,12}US\d{2,15}$/, CITY = /^[\p{L} .'’-]{2,60}, [A-Z]{2}$/u;
const quoted = (list: string[]) => list.map((s) => `'${s.replaceAll("'", "''")}'`).join(", ");
const LAND = "sqrt(people / nullif(people_per_sq_mile, 0) / pi())"; // miles: the circle whose land is the area's

// In the order asked. One that is not on the map is absent.
export async function areasOf(places: Places, asked: string[]): Promise<Area[]> {
  const key = (a: string) => (ZIP.test(a) ? `860Z200US${a}` : a), keys = asked.map(key).filter((a) => KEY.test(a)), cities = asked.filter((a) => CITY.test(a));
  if (!keys.length && !cities.length) return [];
  const { rows } = await places.ask(`WITH chosen AS (
      SELECT *, NULL AS called FROM areas WHERE id IN (${quoted(keys.length ? keys : [""])})
      UNION ALL SELECT *, name || ', ' || state AS called FROM areas WHERE kind = 'city' AND called IN (${quoted(cities.length ? cities : [""])}) QUALIFY row_number() OVER (PARTITION BY called ORDER BY people DESC) = 1),
    around AS (SELECT zip_code, list({'kind': kind, 'name': nearest, 'miles': miles, 'within_1_mile': within_1_mile} ORDER BY miles, kind) AS near FROM nearby
      WHERE zip_code IN (SELECT zip_code FROM chosen WHERE kind = 'zip') AND miles <= 5 GROUP BY zip_code),
    pieces AS (SELECT zip_code, list({'latitude': latitude, 'longitude': longitude, 'miles': round(${LAND}, 2)}) FILTER (${LAND} > 0) AS parts FROM areas
      WHERE kind = 'neighborhood' AND zip_code IN (SELECT zip_code FROM chosen WHERE kind = 'zip') GROUP BY zip_code)
    SELECT c.id, called, c.kind, c.name, c.city, c.county, c.state, c.zip_code, c.latitude, c.longitude, round(coalesce(${LAND}, 1), 2) AS miles, rent, home_value, property_tax, commute_minutes,
      restaurants_within_mile AS restaurants, coffee_shops_within_mile AS coffee_shops, parks_within_mile AS parks, tags, near, parts
    FROM chosen c LEFT JOIN around ON around.zip_code = c.zip_code AND c.kind = 'zip' LEFT JOIN pieces ON pieces.zip_code = c.zip_code AND c.kind = 'zip'`);
  const found = rows as (Omit<Area, "near" | "parts" | "tags"> & { called: string | null; near: Near[] | null; parts: Part[] | null; tags: string[] | null })[];
  return [...new Set(asked.map(key))].flatMap((want) => {
    const row = found.find((r) => r.id === want) ?? found.find((r) => r.called === want);
    if (!row) return [];
    const { called: _, ...area } = row;
    return [{ ...area, tags: area.tags ?? [], near: area.near ?? [], parts: area.parts?.length ? area.parts : [{ latitude: area.latitude, longitude: area.longitude, miles: area.miles }] }];
  });
}
