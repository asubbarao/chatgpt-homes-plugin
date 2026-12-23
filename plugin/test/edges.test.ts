// Values at the edge of what the code was written for, each found by reading all of it on 2026-12-23. None needs a database.
import { expect, test } from "vitest";
import { Homes, KEPT_ADDRESSES, needsOf, type Home } from "../src/homes.js";
import type { Places } from "../src/query.js";
import type { Quack } from "../src/quack.js";
import { walks } from "../src/walk.js";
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

test("addresses looked up are kept up to a number, so that a server left running does not fill up", async () => {
  const asked: string[] = [], quack = { rows: async (_: string, { address }: { address: string }) => { asked.push(address); return [{ latitude: 30, longitude: -97 }]; } } as unknown as Quack;
  const homes = new Homes(quack), settle = (i: number) => homes.settle({ near: { address: `${i} Main St, Austin, TX`, max_miles: 1 } });
  for (let i = 0; i <= KEPT_ADDRESSES; i++) await settle(i);
  await settle(KEPT_ADDRESSES); // still kept
  expect(asked).toHaveLength(KEPT_ADDRESSES + 1);
  await settle(0); // the oldest has gone, and is looked up again
  expect(asked).toHaveLength(KEPT_ADDRESSES + 2);
});
