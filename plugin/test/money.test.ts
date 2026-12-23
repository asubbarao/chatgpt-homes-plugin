// The sums of src/money.ts, against figures worked out apart from it.
import { expect, test } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Home } from "../src/homes.js";
import { moneyShape, workOut, workOutHighest, type Local, type MoneyAsk } from "../src/money.js";
import { createServer } from "../src/server.js";
import { z } from "zod";
import { database, Homes } from "./database.js";

const local: Local = { zips: 1, tax_rate: 0.012, insurance: 1800, power: 150, fair: [1000, 1200, 1500, 2000, 2400] };
const ask = (more: Partial<MoneyAsk>): MoneyAsk => z.object(moneyShape).parse({ rate_percent: 6, ...more });
const one = (price: number, more: Partial<MoneyAsk>, bedrooms: number | null = 3, units = false, at = local) => workOut([{ price, bedrooms, units, local: at }], ask(more)).sums[0]!;

test("a payment is the loan, tax, insurance and dues; what nobody knows is named and not counted", () => {
  // $320,000 at 6% over 30 years is $1,918.56 a month, by any loan table
  const plain = one(400_000, {});
  expect(plain.monthly).toEqual({ loan_usd: 1919, property_tax_usd: 400, home_insurance_usd: 150, mortgage_insurance_usd: 0, hoa_usd: null, total_usd: 2469, within_budget: null, is_at_least: false });
  expect(plain.cash_needed).toEqual({ down_payment_usd: 80_000, buying_costs_usd: 12_000, total_usd: 92_000, enough: null });
  expect(plain.not_known).toEqual(["HOA or condo dues"]);
  const bare = one(400_000, { hoa_usd_month: 0 }, 3, false, { ...local, tax_rate: null, insurance: null });
  expect([bare.monthly.total_usd, bare.monthly.property_tax_usd, bare.not_known]).toEqual([1919, null, ["property tax", "home insurance"]]);
  expect(one(360_000, { rate_percent: 0, down_percent: 0, loan: "va" }).monthly.loan_usd).toBe(1022); // no interest: $367,740 over 360 months
});

test("the tax and the dues on a home's own page take the place of what is typical there", () => {
  const home = { home_id: "a", address: "1 Own St", sale: { tax_usd_year: 12_000, hoa_usd_month: 50 } } as unknown as Home, of = (more: Partial<MoneyAsk>) => workOut([{ home, price: 400_000, bedrooms: 3, local: { ...local, at_least: ["tax"] } }], ask(more)).sums[0]!;
  expect(of({}).monthly).toMatchObject({ property_tax_usd: 1000, hoa_usd: 50, total_usd: 3119, is_at_least: false });
  expect(of({ hoa_usd_month: 80 }).monthly.hoa_usd).toBe(80); // what the person says stands
});

test("each kind of loan has its own least payment down, its fee and its insurance", () => {
  const fha = one(400_000, { loan: "fha", rate_percent: 7.15 }); // HUD: 1.75% at the start, 0.55% a year at 3.5% down
  expect([fha.cash_needed.down_payment_usd, fha.monthly.loan_usd, fha.monthly.mortgage_insurance_usd]).toEqual([14_000, 2653, 177]);
  expect(one(400_000, { loan: "va" }).monthly).toMatchObject({ loan_usd: 2450, mortgage_insurance_usd: 0 }); // $408,600
  expect(one(400_000, { loan: "usda" }).monthly.mortgage_insurance_usd).toBe(117);
  expect(one(400_000, { down_percent: 10 }).monthly.mortgage_insurance_usd).toBe(300);
});

test("the highest price is the last that fits both the month and the cash, and a dollar less in either lowers it", () => {
  for (const more of [{ monthly_budget_usd: 2800 }, { monthly_budget_usd: 2900, cash_usd: 30_000 }, { cash_usd: 30_000, loan: "fha" as const }, { monthly_budget_usd: 1500, cash_usd: 500_000 }]) {
    const { highest_price_usd: most, sums } = workOutHighest(local, ask(more));
    expect(sums[0]!.monthly.within_budget ?? true).toBe(true);
    expect(sums[0]!.cash_needed.enough ?? true).toBe(true);
    const over = one(most! + 1001, more);
    expect(over.monthly.within_budget === false || over.cash_needed.enough === false, JSON.stringify(more)).toBe(true);
  }
  expect(() => workOutHighest(local, ask({ monthly_budget_usd: 100 }))).toThrow(/No price fits/);
  expect(() => workOutHighest(local, ask({}))).toThrow(/monthly_budget_usd/);
});

test("a home to let: yield, cap rate and cash flow, on the rent given or the fair rent for its bedrooms, and none for several units", () => {
  const { let_out: fair } = one(200_000, { let_out: true, down_percent: 25, hoa_usd_month: 0 });
  // rent 2000: 1,656 kept after empty months and a manager; tax 200, insurance 150, upkeep 166.67 and power 150 leave 989.33 a month; the loan takes 899.33
  expect(fair).toEqual({ rent_usd: 2000, rent_is: "fair_rent", utilities_taken_off_usd: 150, gross_yield_percent: 12, rent_percent_of_price: 1, net_income_usd_year: 11_872, cap_rate_percent: 5.9, cash_flow_usd_month: 90, cash_on_cash_percent: 1.9, rent_to_break_even_usd: 1891 });
  const even = one(200_000, { let_out: true, down_percent: 25, hoa_usd_month: 0, rent_in_usd_month: 1710 }).let_out!; // a tenant who pays the power: 1,416 kept, 516.67 of costs, 899.33 for the loan
  expect([even.rent_is, even.utilities_taken_off_usd, Math.abs(even.cash_flow_usd_month)]).toEqual(["given", null, 0]);
  const duplex = one(300_000, { let_out: true }, 4, true);
  expect([duplex.let_out, duplex.not_known.at(-1)]).toEqual([undefined, "what each unit would rent for"]);
  const hacked = one(300_000, { rent_in_usd_month: 1200 }, 4, true);
  expect(hacked.after_rent_in_usd).toBe(hacked.monthly.total_usd - 1200);
});

test("a cost that is not known is never taken for nothing", () => {
  const dark = { ...local, tax_rate: null }, all = { let_out: true, down_percent: 25, rent_paid_usd_month: 2000, monthly_budget_usd: 5000 };
  const unknown = one(300_000, all, 3, false, dark);
  expect([unknown.let_out, unknown.buying_ahead_from_year, unknown.monthly.within_budget, unknown.monthly.is_at_least]).toEqual([undefined, undefined, null, true]);
  expect(one(300_000, { ...all, monthly_budget_usd: 1000 }, 3, false, dark).monthly.within_budget).toBe(false); // over already
  expect(() => workOutHighest(dark, ask({ monthly_budget_usd: 5000 }))).toThrow(/too high/);
  expect(one(300_000, all, 3, false, { ...local, at_least: ["tax"] }).monthly.within_budget).toBeNull();
  const condo = (more: Partial<MoneyAsk>) => workOut([{ price: 300_000, bedrooms: 2, dues: true, local }], ask({ monthly_budget_usd: 5000, ...more })).sums[0]!.monthly.within_budget;
  expect([condo({}), condo({ hoa_usd_month: 300 })]).toEqual([null, true]);
});

test("a loan that nobody gives is refused, with the least it takes", () => {
  expect(() => one(400_000, { loan: "fha", down_percent: 0 })).toThrow(/at least 3.5% down/);
  expect(() => one(400_000, { let_out: true, down_percent: 10 })).toThrow(/at least 15% down/);
  expect(() => one(400_000, { let_out: true, loan: "va" })).toThrow(/lives in/);
  expect(one(400_000, { let_out: true, cash_usd: 20_000 }).cash_needed.enough).toBe(false);
});

test("rent or buy: a dearer rent and faster rising prices bring the year forward", () => {
  // Worked out apart from this code by the researcher, for prices that rise 3% a year: year 16 at $2,300 rent, year 5 at $3,000
  const at = (rent: number) => one(400_000, { rate_percent: 7.15, down_percent: 10, hoa_usd_month: 0, rent_paid_usd_month: rent }, 3, false, { ...local, tax_rate: 0.011, insurance: 2000 }).buying_ahead_from_year!;
  expect([at(2300)[1]!.year, at(3000)[1]!.year]).toEqual([16, 5]);
  const [slow, , fast] = at(2300).map((b) => b.year ?? 99);
  expect(fast!).toBeLessThan(slow!);
});

test("ChatGPT asks by home or by place, and hears what was assumed", async () => {
  const homes = new Homes(await database(true));
  await homes.query(`INSERT INTO listings BY NAME SELECT 'p' AS page, 'm:' || id AS home_id, 'xome' AS source, 'https://m/' || id AS source_url, now() AS fetched_at, status, 'unit' AS listing_level, id || ' Money St' AS address,
    'Columbus' AS city, 'OH' AS state, '43206' AS zip_code, price AS price_usd, kind AS price_kind, 3 AS bedrooms, type AS property_type
    FROM (VALUES (1, 'for_sale', 300000, 'list', 'single-family'), (2, 'for_sale', 350000, 'list', 'multi-family'), (3, 'for_rent', 1900, 'rent_monthly', 'single-family')) t(id, status, price, kind, type)`);
  const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "money", version: "0" });
  await createServer(homes).connect(far); await client.connect(near);
  const call = async (args: Record<string, unknown>) => { const { isError, structuredContent, content } = await client.callTool({ name: "work_out_costs", arguments: { rate_percent: 7.15, ...args } }); return { isError, answer: structuredContent as any, text: (content as { text: string }[])[0]!.text }; };
  const owned = await call({ home_ids: ["m:1", "m:2", "m:3"], let_out: true, down_percent: 25 });
  expect(owned.answer.sums.map((s: any) => [s.home_id, s.let_out?.rent_is])).toEqual([["m:1", "fair_rent"], ["m:2", undefined]]);
  expect(owned.text).toMatch(/1 home was left out/);
  expect(owned.answer.sums[0].monthly.property_tax_usd).toBeGreaterThan(100);
  // no rate given: it answers at a stated one instead of failing (seen on the live server, 2026-12-23)
  const unrated = await client.callTool({ name: "work_out_costs", arguments: { city: "Columbus", state: "OH", price_usd: 300_000 } });
  expect(unrated.isError).toBeFalsy();
  expect((unrated.structuredContent as any).sums[0].monthly.loan_usd).toBe(1621);
  expect(JSON.stringify(unrated.structuredContent)).toMatch(/at 7\.15%: no rate was given, so this is Freddie Mac's 30-year average of December 2026/);
  const reach = await call({ city: "Columbus", state: "OH", monthly_budget_usd: 2900, cash_usd: 30_000 });
  expect(reach.answer.highest_price_usd).toBeGreaterThan(200_000);
  expect(reach.answer.highest_price_usd).toBeLessThan(400_000);
  expect(reach.text).toContain(`max_price_usd ${reach.answer.highest_price_usd}`);
  expect((await call({ price_usd: 300_000 })).isError).toBe(true); // no place
  expect((await call({ city: "Nowhereville", state: "OH", price_usd: 300_000 })).isError).toBe(true);
  const dear = await call({ zip_codes: ["10583"], monthly_budget_usd: 8000, cash_usd: 400_000, rate_percent: 7 }); // Scarsdale: a tax bill past what is counted
  expect(dear.answer.highest_price_usd).toBeLessThan(1_450_000);
  expect(dear.text).toMatch(/is under \$/);
  expect((await call({ city: "Capitol Hill", state: "WA", monthly_budget_usd: 5000 })).isError).toBeFalsy(); // a neighborhood of Seattle
  await client.close();
});
