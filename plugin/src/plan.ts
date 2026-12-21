// What a question needs fetched, as a list of small tasks. Only looks things up in the local lists; fetches nothing.
import type { Landed, Rows, Task } from "./runner.js";

export type Area = { city: string; state: string; zip_code?: string; looking_to: "rent" | "buy" | "any" };
export type Question = Area & { map: boolean }; // map: it asks about what is nearby
export type Plan = { tasks: Task[]; mine: (task: Pick<Landed, "task" | "area">) => boolean; areas: string[] };

const areaKey = (city: string, state: string, kind: string) => `${city.trim().toLowerCase()}|${state.toUpperCase()}|${kind}`;

// One page of one city from every site that has that kind of listing, or from just one site.
export async function pageTasks(rows: Rows, city: string, state: string, kind: string, page: number, only?: string): Promise<Task[]> {
  const sites = await rows<{ source: string; name: string; url: string }>("FROM site_pages(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::INTEGER)", [city, state, kind, page]);
  return sites.filter(({ source }) => !only || source === only).map(({ source, name, url }) => ({
    task: `page|${url}`, source, area: areaKey(city, state, kind), label: name, detail: { url, city, state: state.toUpperCase(), kind, page }, place: page,
  }));
}

// The home records of the area, and every listing site's first page; each site's first page then says how many more there are.
export async function plan(rows: Rows, q: Question): Promise<Plan> {
  const zips = q.zip_code ? [q.zip_code] : (await rows<{ zip_code: string }>("FROM zips_of(?::VARCHAR, ?::VARCHAR)", [q.city, q.state])).map((row) => row.zip_code);
  const kinds = q.looking_to === "any" ? ["rent", "sale"] : [q.looking_to === "buy" ? "sale" : "rent"];
  const tasks = [
    ...(await Promise.all(kinds.map((kind) => pageTasks(rows, q.city, q.state, kind, 1)))).flat(),
    ...zips.map((zip_code, i): Task => ({ task: `zip|${zip_code}`, source: "realestatedataset", area: null, label: "home records", detail: { zip_code }, place: i })),
  ];
  const areas = kinds.map((kind) => areaKey(q.city, q.state, kind)), named = new Set(tasks.map((t) => t.task));
  return { tasks, areas, mine: ({ task, area }) => named.has(task) || (area !== null && areas.includes(area)) || (q.map && task.startsWith("tile|")) };
}

// The map around the homes that have landed so far.
export async function tileTasks(rows: Rows, q: Question): Promise<Task[]> {
  const tiles = await rows<{ x: number; y: number }>("FROM tiles_wanted(?::VARCHAR, ?::VARCHAR, ?::VARCHAR, ?::BOOLEAN)", [q.city, q.state, q.zip_code ?? null, q.looking_to === "any"]);
  return tiles.map(({ x, y }, place) => ({ task: `tile|${x}|${y}`, source: "overture", area: null, label: "schools, stations, parks and groceries nearby", detail: { x, y }, place }));
}
