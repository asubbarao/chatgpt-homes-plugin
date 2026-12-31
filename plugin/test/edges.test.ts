// Values at the edge of what the code was written for, each found by reading all of it on 2026-12-23. None needs a database.
import { expect, test } from "vitest";
import { Homes, KEPT_ADDRESSES, KEPT_FACTS, needsOf, type Home } from "../src/homes.js";
import type { Places } from "../src/query.js";
import type { Quack } from "../src/quack.js";
import { KEPT_DOORS, walks } from "../src/walk.js";
import * as words from "../src/words.js";

test("a price on the map is the home's own, in the millions too", () => {
  const pin = (price_usd: number, price_max_usd: number | null = null) => words.pinPrice({ status: "for_sale", price_usd, price_max_usd } as Home);
  expect([2250, 450_000, 999_400, 999_600, 1_000_000, 1_250_000, 2_500_000, 9_999_999].map((n) => pin(n))).toEqual(["$2,250", "$450k", "$999k", "$1M", "$1M", "$1.25M", "$2.5M", "$10M"]);
  expect([10_000_000, 20_000_000, 34_600_000, 100_000_000].map((n) => pin(n))).toEqual(["$10M", "$20M", "$35M", "$100M"]);
  expect(pin(10_000_000, 12_000_000)).toBe("$10M+");
});

test("one acre is not acres", () => { expect([21_779, 43_560, 87_120].map(words.land)).toEqual(["21,779 sq ft", "1 acre", "2 acres"]); });

test("a minute on foot is a short way, not none", () => {
  const [near] = needsOf({ near: { label: "the station", latitude: 30, longitude: -97, max_minutes: 1, by: "foot" } });
  expect(near!.ask).toBe("about 1 min on foot from the station (0.1 mi in a straight line)");
});

test("what is outside the door is told for every home of a long list", async () => {
  // The route answers for twelve doors at a time (db/routes/map.sql).
  const map = { rows: async (_: string, { doors }: { doors: { latitude: number }[] }) => doors.slice(0, 12).map(({ latitude }, door) => ({ door, kind: "park", name: `Park ${latitude}`, miles: 0.2, latitude, longitude: -97 })) } as unknown as Places;
  const homes = Array.from({ length: 25 }, (_, i) => ({ home_id: `h${i}`, latitude: i, longitude: -97 }) as Home);
  const found = await walks(map, homes);
  expect(homes.map((h) => found[h.home_id]?.[0]?.name)).toEqual(homes.map((h) => `Park ${h.latitude}`));
});

test("the map is asked once what is outside a door, however often its home is shown", async () => {
  let fails = false;
  const asked: number[] = [], map = { rows: async (_: string, { doors }: { doors: { latitude: number }[] }) => {
    if (fails) throw new Error("the map is busy");
    asked.push(...doors.map((d) => d.latitude));
    return doors.flatMap(({ latitude }, door) => (latitude < 0 ? [] : [{ door, kind: "park", name: `Park ${latitude}`, miles: 0.2, latitude, longitude: -97 }]));
  } } as unknown as Places;
  const at = (latitude: number, home_id = `h${latitude}`) => ({ home_id, latitude, longitude: -97 }) as Home, park = (latitude: number) => [expect.objectContaining({ name: `Park ${latitude}` })];
  // two asking at the same moment share one question, and so do two homes of one building; nothing outside a door is an answer too
  const [one, two] = await Promise.all([walks(map, [at(1), at(2), at(2, "flat"), at(-3)]), walks(map, [at(1), at(-3)])]);
  expect(one).toEqual({ h1: park(1), h2: park(2), flat: park(2) });
  expect(two).toEqual({ h1: park(1) });
  expect(await walks(map, [at(2), at(4)])).toEqual({ h2: park(2), h4: park(4) });
  expect(asked).toEqual([1, 2, -3, 4]);
  // a failure is not kept, and takes with it only the answer it was in
  fails = true;
  expect(await walks(map, [at(1)])).toEqual({ h1: park(1) });
  expect(await walks(map, [at(5)])).toEqual({});
  fails = false;
  expect(await walks(map, [at(5)])).toEqual({ h5: park(5) });
  // up to a number, so that a server left running does not fill up
  await walks(map, Array.from({ length: KEPT_DOORS }, (_, i) => at(100 + i)));
  asked.length = 0;
  await walks(map, [at(100), at(1)]);
  expect(asked).toEqual([1]);
});

test("addresses looked up are kept up to a number, so that a server left running does not fill up", async () => {
  const asked: string[] = [], quack = { rows: async (_: string, { address }: { address: string }) => { asked.push(address); return [{ latitude: 30, longitude: -97 }]; } } as unknown as Quack;
  const homes = new Homes(quack), settle = (i: number) => homes.settle({ near: { address: `${i} Main St, Austin, TX`, max_miles: 1 } });
  for (let i = 0; i <= KEPT_ADDRESSES; i++) await settle(i);
  await settle(KEPT_ADDRESSES); // still kept
  expect(asked).toHaveLength(KEPT_ADDRESSES + 1);
  await settle(0); // the oldest has gone, and is looked up again
  expect(asked).toHaveLength(KEPT_ADDRESSES + 2);
});

test("what the map says of a place is asked once, a failure is asked again, and only so many answers are kept", async () => {
  let asked: string[] = [], fails = true;
  const quack = { answering: {}, rows: async (route: string, { name }: { name: string }) => {
    asked.push(`${route} ${name}`);
    if (fails) throw new Error("the database is starting");
    return [{ city: name !== "Hill", county: name === "Hill", neighborhoods: [], most_like: null }];
  } };
  const homes = new Homes(quack as unknown as Quack);
  await expect(homes.placeNamed("Austin", "TX")).rejects.toThrow("starting");
  fails = false;
  expect(await Promise.all([homes.placeNamed("Austin", "TX"), homes.placeNamed("Austin", "TX"), homes.placeNamed("Hill", "TX")]))
    .toEqual([{ kind: "city" }, { kind: "city" }, { kind: "county" }]);
  expect(asked).toEqual(["/places/named Austin", "/places/named Austin", "/places/named Hill"]);
  for (let i = 0; i < KEPT_FACTS; i++) await homes.placeNamed(`Town ${i}`, "TX");
  asked = [];
  await homes.placeNamed("Town 0", "TX");
  await homes.placeNamed("Austin", "TX");
  expect(asked).toEqual(["/places/named Austin"]);
  quack.answering = {}; // a new process may have a new map
  await homes.placeNamed("Austin", "TX");
  expect(asked).toHaveLength(2);
});
