// Can the plugin find a home it was not told about? For each state: a real home is picked at random, then described only
// by what the map says is near it and by its basic facts, the way a person would ("three bedrooms, built in the 1960s, about 1,500 sq ft"). The place question goes to find_areas,
// its ZIP codes to search_homes, and the home is looked for in the answer. Goes online, so it is not part of npm test.
// Start the server first (npm start), then:   npx tsx test/random.mts [seed] [state codes]
import type { Home } from "../src/homes.js";
import { database, Homes } from "./database.js";
import { connect, follow } from "./follow.mjs";

const [seed = "1", ...picked] = process.argv.slice(2);
const map = new Homes(await database(true)), client = await connect();
const KINDS = ["school", "park", "grocery", "library", "hospital", "train_station", "college"];
const states = (await map.query<{ state: string }>("SELECT DISTINCT state FROM static_zips ORDER BY state")).map((s) => s.state)
  .filter((state) => !picked.length || picked.includes(state));
// The nearest of each kind, by tile: a tile is over four miles wide and high up to 64 degrees north, so those beside the spot's hold two miles around it.
const NEAREST = `WITH spot AS (SELECT ?::DOUBLE AS lat, ?::DOUBLE AS lon, ?::JSON::VARCHAR[] AS kinds)
  SELECT kind, arg_min(name, miles) AS name, round(min(miles), 2) AS miles
  FROM (SELECT kind, name, static_miles(lat, lon, latitude, longitude) AS miles FROM static_points JOIN spot
          ON x BETWEEN tile_x(lon) - 1 AND tile_x(lon) + 1 AND y BETWEEN tile_y(lat) - 1 AND tile_y(lat) + 1 WHERE list_contains(kinds, kind))
  WHERE miles <= 2 AND name IS NOT NULL GROUP BY kind ORDER BY miles LIMIT 2`;
let found = 0, zipFound = 0, tried = 0;

for (const state of states) {
  try {
    // A ZIP code at random among those with a few hundred homes or more, then a home at random among what is on record there.
    const [zip] = await map.query<{ zip_code: string }>("SELECT zip_code FROM static_zips WHERE state = ? AND homes.total >= 300 ORDER BY hash(concat(zip_code, ?)) LIMIT 1", [state, seed]);
    if (!zip) { console.log(`SKIP ${state} | no ZIP code to pick`); continue; }
    const there = (await follow(client, { state, zip_codes: [zip.zip_code], looking_to: "any", limit: 25 })).last.homes
      .filter((h) => h.latitude != null && h.longitude != null && h.bedrooms != null);
    if (!there.length) { console.log(`SKIP ${state} ${zip.zip_code} | no home there with a location and a bedroom count`); continue; }
    const [{ n }] = await map.query<{ n: number }>("SELECT (hash(?) % ?)::INTEGER AS n", [`${seed}${zip.zip_code}`, there.length]) as [{ n: number }];
    const target: Home = there[n]!;

    // What the map says is near it: the two nearest named places within two miles.
    const near = (await map.query<{ kind: string; name: string; miles: number }>(NEAREST, [target.latitude, target.longitude, JSON.stringify(KINDS)]));
    if (!near.length) { console.log(`SKIP ${state} ${zip.zip_code} | nothing with a name within 2 mi of ${target.address}`); continue; }
    tried += 1;
    const places = near.map((p) => ({ kind: p.kind, name: p.name, max_miles: 3 }));
    const areas = ((await client.callTool({ name: "find_areas", arguments: { state, places, limit: 6 } })).structuredContent as { areas: { zip_code: string }[] }).areas.map((a) => a.zip_code);
    const inZips = target.zip_code != null && areas.includes(target.zip_code);
    if (inZips) zipFound += 1;

    const looking_to = target.status === "for_rent" ? "rent" : target.status === "for_sale" ? "buy" : "any";
    const decade = target.year_built != null ? Math.floor(target.year_built / 10) * 10 : null;
    const must_have = { min_bedrooms: target.bedrooms!, max_bedrooms: target.bedrooms!, ...(target.bathrooms != null ? { min_bathrooms: target.bathrooms, max_bathrooms: target.bathrooms } : {}),
      ...(decade !== null ? { min_year_built: decade, max_year_built: decade + 9 } : {}), ...(target.sqft != null ? { min_sqft: Math.floor(target.sqft * 0.85), max_sqft: Math.ceil(target.sqft * 1.15) } : {}), ...(target.property_type && ["single-family", "condo", "townhouse", "multi-family", "apartment"].includes(target.property_type) ? { property_types: [target.property_type] } : {}) };
    const nearby = near.map((p) => ({ kind: p.kind, max_miles: Math.min(5, Math.ceil(p.miles * 4 + 1) / 4) }));
    const said = `${looking_to}, ${target.bedrooms} bd${decade !== null ? `, built in the ${decade}s` : ""}${target.sqft != null ? `, about ${target.sqft} sq ft` : ""}, near ${near.map((p) => `${p.name} (${p.kind}, ${p.miles} mi)`).join(" and ")}`;
    if (!areas.length) { console.log(`MISS ${state} ${zip.zip_code} | ${said} | find_areas gave no ZIP code`); continue; }
    const { last } = await follow(client, { state, zip_codes: areas, looking_to, must_have, nearby, limit: 25 });
    // The same place may be shown by its listing on another site, which writes "1406 East 11th Street" for "1406 E 11th St".
    const keys = await map.query<{ key: string | null }>("SELECT street_key(a) AS key FROM (SELECT unnest(?::JSON::VARCHAR[]) AS a, generate_subscripts(?::JSON::VARCHAR[], 1) AS n) ORDER BY n",
      Array(2).fill(JSON.stringify([target.address, ...last.homes.map((h) => h.address)])));
    const place = last.homes.findIndex((h, i) => h.home_id === target.home_id || (h.address != null && keys[0]!.key !== null && keys[i + 1]!.key === keys[0]!.key && h.zip_code === target.zip_code));
    if (place >= 0) found += 1;
    console.log(`${place >= 0 ? "HIT " : "MISS"} ${state} ${zip.zip_code} | ${said} | ZIP codes ${areas.join(",")}${inZips ? "" : " (not the home's)"} | ${last.total_matches} fit, ${place >= 0 ? `found at ${place + 1}` : "not in the best 25"} | ${target.address}`);
  } catch (error) { console.log(`FAIL ${state} | ${error}`); }
}
console.log(`\n${found} of ${tried} homes found; the right ZIP code was among find_areas' in ${zipFound} of ${tried}. Seed ${seed}.`);
await client.close();
