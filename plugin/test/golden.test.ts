// The golden sets in evals/golden: is every row sound, does the map answer its place questions, and does the plugin tell
// which listings are the same home? Goes online for nothing. A row marked known_miss is a bug we know of: it must go on
// missing until somebody fixes it, and then the mark must go.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import type { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { database, Homes } from "./database.js";

const text = z.string().min(1), zipCode = z.string().regex(/^\d{5}$/), args = z.record(z.string(), z.unknown());
const calls = z.strictObject({ tools: z.array(text), args: z.record(z.string(), args).default({}) });
const prompt = z.strictObject({
  id: text, split: z.enum(["tune", "held_out"]),
  kind: z.enum(["direct", "indirect", "place_first", "ranking", "choosing", "follow_up", "compare", "one_home", "money", "unknown", "impossible", "fair_housing", "out_of_scope", "injection"]),
  turns: z.array(z.strictObject({ say: text, expect: z.strictObject({
    tools: z.array(text), never: z.array(text), args: z.record(z.string(), args), answer: z.array(text),
    or: z.array(calls).optional(), zip_codes_from: z.literal("map").optional(), numbers: z.array(z.number().int().min(1)).optional(),
  }) })).min(1),
});
const place = z.strictObject({
  id: text, question: text, args,
  expect: z.strictObject({ includes: z.array(zipCode).min(1).optional(), excludes: z.array(zipCode).min(1).optional(), none: z.literal(true).optional(), why: text }),
  known_from: z.enum(["geography", "plain_sql", "not_established"]), known_miss: text.optional(), not_yet: z.literal(true).optional(),
});
const address = z.strictObject({ address: text, unit: text.optional(), building_name: text.optional(), state: z.string().length(2), zip_code: zipCode, from: z.literal("record").optional() });
const pair = z.strictObject({ id: text, a: address, b: address, feet_apart: z.number().min(0).optional(), same: z.boolean(), why: text, known_miss: text.optional() });
const draw = z.strictObject({ id: text, state: z.string().length(2), seed: z.number().int(), zip_code: zipCode });

function rows<T extends { id: string }>(file: string, shape: z.ZodType<T>): T[] {
  const found = readFileSync(`../evals/golden/${file}`, "utf8").trim().split("\n").map((line, i) => {
    const row = shape.safeParse(JSON.parse(line));
    if (!row.success) throw new Error(`${file} line ${i + 1}: ${z.prettifyError(row.error)}`);
    return row.data;
  });
  expect(new Set(found.map((r) => r.id)).size, `${file}: ids are unique`).toBe(found.length);
  return found;
}

type Result = { id: string; known_miss?: string; wrong: string | null };
function count(name: string, results: Result[]) {
  const misses = results.filter((r) => r.wrong), known = misses.filter((r) => r.known_miss);
  console.log(`${name}: ${results.length - misses.length} of ${results.length} right, ${known.length} known misses, ${misses.length - known.length} new misses`);
}
// The counts are the result; the names of the rows only appear when something changed.
function judge(results: Result[]) {
  expect(results.filter((r) => r.wrong && !r.known_miss).map((r) => `${r.id}: ${r.wrong}`), "rows that miss and are not marked").toEqual([]);
  expect(results.filter((r) => r.known_miss && !r.wrong).map((r) => r.id), "rows marked known_miss that are right now: take the mark off").toEqual([]);
}

let homes: Homes, client: Client, inputs: Map<string, Record<string, unknown>>, places: Places;
beforeAll(async () => {
  homes = new Homes(await database(true));
  const [near, far] = InMemoryTransport.createLinkedPair();
  places = await homes.places("..");
  await createServer(homes, undefined, places).connect(far);
  client = new Client({ name: "test", version: "0" });
  await client.connect(near);
  // The tools ChatGPT can call; the ones for the view alone are not in any prompt.
  inputs = new Map((await client.listTools()).tools.filter((t) => !(t._meta?.ui as { visibility?: string[] } | undefined)?.visibility?.every((v) => v === "app"))
    .map((t) => [t.name, t.inputSchema as Record<string, unknown>]));
});
afterAll(async () => { await client.close(); places.close(); });

// A tool's own input schema, for a part of its input: nothing is required, a text may be a piece of the whole, and a field it does not have is an error.
function partly(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(partly);
  if (schema === null || typeof schema !== "object") return schema;
  const { required: _, minLength: __, ...rest } = Object.fromEntries(Object.entries(schema).map(([key, value]) =>
    [key, key === "properties" ? Object.fromEntries(Object.entries(value).map(([name, field]) => [name, partly(field)])) : partly(value)]));
  return "properties" in rest ? { ...rest, additionalProperties: false } : rest;
}

test("every prompt is well formed, names real tools and gives arguments they accept", () => {
  const accepts = new Map([...inputs].map(([name, schema]) => [name, z.fromJSONSchema(partly(schema) as Parameters<typeof z.fromJSONSchema>[0])]));
  const wrong: string[] = [], prompts = rows("prompts.jsonl", prompt);
  for (const { id, turns } of prompts) for (const { expect: { tools, never, args, or = [] } } of turns) {
    for (const name of [tools, never, ...or.map((o) => o.tools)].flat()) if (!accepts.has(name)) wrong.push(`${id}: no tool ${name}`);
    for (const name of tools) if (never.includes(name)) wrong.push(`${id}: ${name} is both wanted and forbidden`);
    for (const way of [{ tools, args }, ...or]) for (const [name, given] of Object.entries(way.args)) {
      if (!way.tools.includes(name)) wrong.push(`${id}: arguments for ${name}, which is not in tools`);
      const checked = accepts.get(name)?.safeParse(given);
      if (!checked?.success) wrong.push(`${id}: ${name}: ${checked ? z.prettifyError(checked.error) : "no such tool"}`);
    }
  }
  const held = prompts.filter((p) => p.split === "held_out");
  console.log(`prompts: ${prompts.length}, of which ${held.length} held out`);
  expect(wrong).toEqual([]);
  expect(new Set(held.map((p) => p.kind)), "every kind has some held out").toEqual(new Set(prompts.map((p) => p.kind)));
});

test("the map answers the place questions", async () => {
  const places = rows("places.jsonl", place), results: Result[] = [];
  for (const { id, args, expect: { includes = [], excludes = [], none }, known_miss, not_yet } of places) {
    const answer = await client.callTool({ name: "find_areas", arguments: args });
    expect(answer.isError, `${id}: find_areas takes the arguments: ${JSON.stringify(answer.content)}`).toBeFalsy();
    if (not_yet) continue;
    expect(includes.length + excludes.length > 0 || none, `${id}: expects something`).toBe(true);
    const got = (answer.structuredContent as { areas: { zip_code: string }[] }).areas.map((a) => a.zip_code);
    const missing = includes.filter((zip) => !got.includes(zip)), extra = none ? got : got.filter((zip) => excludes.includes(zip));
    results.push({ id, known_miss, wrong: missing.length || extra.length ? `missing ${missing.join(", ") || "none"}; should not be there: ${extra.join(", ") || "none"}` : null });
  }
  console.log(`places: ${places.filter((p) => p.not_yet).length} more cannot be answered yet`);
  count("places", results);
  judge(results);
}, 60_000);

test("two listings of one home are one result, and two homes are two", async () => {
  const pairs = rows("same_home.jsonl", pair), results: Result[] = [], folder = mkdtempSync(join(tmpdir(), "golden-"));
  const homes = new Homes(await database()); // nothing is asked about what is near, so the map stays out of it
  for (const { id, a, b, feet_apart, same, known_miss } of pairs) {
    await homes.query("DELETE FROM listings");
    await homes.query("DELETE FROM records");
    for (const [i, home] of [a, b].entries()) {
      const latitude = feet_apart === undefined ? null : 40 + (i * feet_apart) / 364_800; // feet in a degree of latitude
      const values = [home.address, home.unit ?? null, home.building_name ?? null, home.state, home.zip_code, latitude, latitude === null ? null : -97];
      if (home.from === "record") { // through the same file and the same reading of it as a real record
        const file = join(folder, `${id}.parquet`);
        await homes.query(`COPY (SELECT 'r' AS id, ?::VARCHAR AS street, ?::VARCHAR AS unit, ?::VARCHAR AS building, 'Testville' AS city, ?::VARCHAR AS state, ?::VARCHAR AS zip, ?::DOUBLE AS lat, ?::DOUBLE AS lng, 'condo' AS property_type) TO '${file}' (FORMAT parquet)`, values);
        await homes.query(`INSERT INTO records BY NAME FROM record_rows('${file}')`);
      } else await homes.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'site${i}:1' AS home_id, 'site${i}' AS source, 'https://site${i}.example' AS source_url, now() AS fetched_at, 'for_rent' AS status, 'unit' AS listing_level,
        ?::VARCHAR AS address, ?::VARCHAR AS unit, ?::VARCHAR AS building_name, 'Testville' AS city, ?::VARCHAR AS state, ?::VARCHAR AS zip_code, ?::DOUBLE AS latitude, ?::DOUBLE AS longitude, 1500 AS price_usd, 'rent_monthly' AS price_kind`, values);
    }
    const { homes_in_area } = await homes.search({ state: a.state, zip_codes: [...new Set([a.zip_code, b.zip_code])], looking_to: "any" }, {}, 5);
    expect([1, 2], `${id}: both homes are found`).toContain(homes_in_area);
    results.push({ id, known_miss, wrong: (homes_in_area === 1) === same ? null : same ? "taken for two homes" : "taken for one home" });
  }
  count("same_home, one home written two ways", results.filter((_, i) => pairs[i]!.same));
  count("same_home, two homes that look alike", results.filter((_, i) => !pairs[i]!.same));
  judge(results);
}, 240_000);

test("a home record's key is the key a listing at that address gets, however its house number is written", async () => {
  const homes = new Homes(await database()), file = join(mkdtempSync(join(tmpdir(), "keys-")), "odd.parquet");
  const streets = ["12 Main St", "1 Main St", "41-08 Main St", "4108 Main St", "007 Main St", "1 1/2 Main St", "12B Main St", "12  Main St", "Main St", "1 41st Ave", "12 #4", "0 Main St"];
  await homes.query(`COPY (SELECT concat('r', n) AS id, street, unit, 'Testville' AS city, 'TX' AS state, '78701' AS zip, 'condo' AS property_type
    FROM (SELECT unnest([${streets.map((s) => `'${s}'`).join(", ")}]) AS street) CROSS JOIN (SELECT unnest([NULL, '6R', 'Apt 04']) AS unit) CROSS JOIN (SELECT 1 AS n)) TO '${file}' (FORMAT parquet)`);
  const found = await homes.query(`SELECT street, unit, address_key, building, concat(street_key(concat_ws(' # ', street, unit)), '|78701') AS wanted,
    concat(regexp_replace(street_key(concat_ws(' # ', street, unit)), ' [^ ]+$', ' -'), '|78701') AS building_wanted FROM record_rows('${file}')`);
  expect(found.length).toBeGreaterThan(24);
  for (const row of found) expect([row.address_key, row.building], `${row.street} ${row.unit}`).toEqual([row.wanted, row.building_wanted]);
});

test("the random draws are two for each state and DC, in ZIP codes of that state that have homes", async () => {
  const draws = rows("random_homes.jsonl", draw);
  const known = new Map((await homes.query<{ zip_code: string; state: string }>("SELECT zip_code, state FROM static_zips WHERE homes.total > 0")).map((r) => [r.zip_code, r.state]));
  expect(draws.filter((d) => known.get(d.zip_code) !== d.state)).toEqual([]);
  const states = Map.groupBy(draws, (d) => d.state);
  expect(states.size).toBe(51);
  expect([...states.values()].filter((d) => d.length !== 2)).toEqual([]);
  console.log(`random_homes: ${draws.length} draws`);
});

test("the map alone answers a school by its size, a ZIP code by its facts, and a school district by name", async () => {
  const sized = await homes.findAreas({ state: "TX" }, [{ kind: "school", detail: "high", min_students: 800, max_students: 1200 }], 3);
  expect(sized.zip_codes_fitting).toBeGreaterThan(50);
  for (const area of sized.areas) expect(area.why[0]!.students).toBeGreaterThanOrEqual(800);
  const austin = await homes.findAreas({ state: "TX", city: "Austin" }, [], 12, [{ fact: "rent_usd", max: 1800 }, { fact: "flood_risk", max: 60 }]);
  expect(austin.areas.length).toBeGreaterThan(0);
  expect(austin.zip_codes_fitting).toBeLessThan(austin.zip_codes_looked_at);
  for (const area of austin.areas) expect(area.facts.find((f) => f.fact === "rent_usd")!.value).toBeLessThanOrEqual(1800);
  const eanes = await homes.findAreas({ state: "TX" }, [], 12, [], "Eanes");
  expect(eanes.areas.map((a) => a.zip_code)).toContain("78746");
  const none = await homes.findAreas({ state: "TX", city: "Austin" }, [], 3, [{ fact: "rent_usd", max: 10 }]);
  expect(none).toMatchObject({ areas: [], zip_codes_fitting: 0 });
  expect(none.zip_codes_looked_at).toBeGreaterThan(20);
  expect((await homes.findAreas({ state: "NC", city: "Winston Salem" }, [], 3)).zip_codes_looked_at).toBeGreaterThan(5);
});
