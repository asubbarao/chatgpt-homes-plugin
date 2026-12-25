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

// In the order asked: ZIP codes, ids of the areas table, or cities as 'Austin, TX'. One that is not on the map is absent.
export async function areasOf(places: Places, asked: string[]): Promise<Area[]> {
  const found = await places.rows<Omit<Area, "near" | "parts" | "tags"> & { ask: string; near: Near[] | null; parts: Part[] | null; tags: string[] | null }>(
    "/areas", { areas: asked });
  const areas = asked.flatMap((want) => {
    const row = found.find((r) => r.ask === want);
    if (!row) return [];
    const { ask: _, ...area } = row;
    return [{ ...area, tags: area.tags ?? [], near: area.near ?? [], parts: area.parts?.length ? area.parts
      : [{ latitude: area.latitude, longitude: area.longitude, miles: area.miles }] }];
  });
  return [...new Map(areas.map((area) => [area.id, area])).values()]; // asked twice, or as a ZIP code and by its id
}
