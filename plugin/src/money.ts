// The sums a buyer asks for: what a home costs each month and to get into, the highest price a budget allows, what letting it out
// would leave, and whether renting is the better deal. Plain arithmetic on the map's typical figures; it fetches nothing.
// Where each rule and assumption comes from is in docs/research/who-is-looking.md.
import { z } from "zod";
import { sameArea, type Home } from "./homes.js";
import { BUYING, lenderInsurance, monthlyOf, TYPICAL_RATE } from "./loan.js";
import { count, list, name, usd } from "./words.js";

// What is typical where the home stands (zip_rents): tax as a share of the price a year, insurance dollars a year, power dollars a
// month, and the government's fair rent for a studio and one to four bedrooms. at_least: figures that are counted only up to a limit
// and are at it, so that the truth is that or more.
export type Local = { zips: number; tax_rate: number | null; insurance: number | null; power: number | null; fair: (number | null)[] | null;
  at_least?: ("tax" | "insurance" | "power")[] };

const VACANCY = 0.08, MANAGEMENT = 0.1, UPKEEP = 0.01, SELLING = 0.06, RENT_GROWTH = 0.03, RETURN = 0.045, GROWTHS = [0.02, 0.03, 0.04], YEARS = 30;

const LOANS = ["conventional", "fha", "va", "usda"] as const;
type LoanKind = (typeof LOANS)[number];
// The least a home to let takes down: Fannie Mae's limit for one unit, and for two to four.
const LET_LEAST = { one: 0.15, several: 0.25 };
// The least that must be paid down, the usual, what is added to the loan at the start and the insurance a year, by share paid down.
const RULES: Record<LoanKind, { least: number; usual: number; fee: (down: number) => number; insurance: (down: number, loan: number) => number }> = {
  conventional: { least: 0.03, usual: 0.2, fee: () => 0, insurance: lenderInsurance },
  fha: { least: 0.035, usual: 0.035, fee: () => 0.0175, insurance: (down, loan) => (down < 0.05 ? 0.0055 : 0.005) + (loan > 726_200 ? 0.002 : 0) },
  va: { least: 0, usual: 0, fee: (down) => (down < 0.05 ? 0.0215 : down < 0.1 ? 0.015 : 0.0125), insurance: () => 0 },
  usda: { least: 0, usual: 0, fee: () => 0.01, insurance: () => 0.0035 },
};

export const moneyShape = {
  home_ids: z.array(z.string()).min(1).max(12).optional().describe("Homes for sale from search_homes, each at its own price."),
  search: z.object(sameArea).optional().describe("The search the homes came from, as you passed it."),
  city: z.string().optional().describe("City or neighborhood."), state: z.string().length(2).optional(),
  zip_codes: z.array(z.string().regex(/^\d{5}$/)).max(12).optional().describe("Without home_ids: where. Or city and state."),
  price_usd: z.number().positive().max(1e9).optional()
    .describe("Without home_ids. Leave out to get the highest price that monthly_budget_usd and cash_usd allow."),
  monthly_budget_usd: z.number().positive().max(1e6).optional().describe("Most they will pay a month, tax, insurance and dues included."),
  cash_usd: z.number().positive().max(1e9).optional().describe("All they have for the down payment and buying costs."),
  rate_percent: z.number().min(0).max(25).optional()
    .describe(`Yearly loan rate. Give this week's 30-year average, and say so, only if you can look it up. Left ` +
    `out: ${TYPICAL_RATE.percent}, the average of ${TYPICAL_RATE.as_of}, is used and said.`),
  down_percent: z.number().min(0).max(100).optional()
    .describe("Left out: what cash_usd leaves, else 20, 25 for a home to let, or the least an FHA (3.5), VA or USDA (0) loan takes."),
  loan: z.enum(LOANS).default("conventional").describe("Not conventional only when they name another."), years: z.number().int().min(5).max(40).default(30)
    .describe("Loan term."),
  hoa_usd_month: z.number().min(0).max(20_000).optional(),
  let_out: z.boolean().optional().describe("True when they would rent the whole home out: adds yield, cap rate and cash flow."),
  rent_in_usd_month: z.number().positive().max(1e6).optional()
    .describe("Rent it brings in: of the whole home with let_out, else of the other units or rooms. Left out with let_out: the government's fair rent for " +
    "its bedrooms."),
  rent_paid_usd_month: z.number().positive().max(1e6).optional()
    .describe("Rent of a like home, or what they pay now: adds the year from which buying is ahead of renting."),
  bedrooms: z.number().int().min(0).max(20).optional().describe("Without home_ids, for the fair rent."),
};
const amount = z.number().nullable();
export const sumShape = z.object({
  home_id: z.string().optional(), name: z.string().optional(), price_usd: z.number(),
  cash_needed: z.object({ down_payment_usd: z.number(), buying_costs_usd: z.number(), total_usd: z.number(), enough: z.boolean().nullable() }),
  monthly: z.object({ loan_usd: z.number(), property_tax_usd: amount, home_insurance_usd: amount, mortgage_insurance_usd: z.number(), hoa_usd: amount,
    total_usd: z.number(), within_budget: z.boolean().nullable().describe("Null: a cost not known could take it over."), is_at_least: z.boolean()
    .describe("True: the real total is higher.") }),
  on_top: z.object({ electricity_usd: amount, upkeep_usd: z.number() }).describe("Not in the total."),
  after_rent_in_usd: z.number().optional().describe("Living there too: the monthly total less the rent that comes in."),
  let_out: z.object({
    rent_usd: z.number(), rent_is: z.enum(["given", "fair_rent"]), utilities_taken_off_usd: z.number().nullable(), gross_yield_percent: z.number(),
      rent_percent_of_price: z.number(), net_income_usd_year: z.number(), cap_rate_percent: z.number(),
    cash_flow_usd_month: z.number(), cash_on_cash_percent: z.number().nullable(), rent_to_break_even_usd: z.number(),
  }).optional(),
  buying_ahead_from_year: z.array(z.object({ if_prices_rise_percent: z.number(), year: z.number().nullable() })).optional()
    .describe(`Null: not within ${YEARS} years.`),
  not_known: z.array(z.string()),
});
export const moneyAnswer = z.object({ highest_price_usd: z.number().optional(), sums: z.array(sumShape), assumed: z.array(z.string()) });
export type MoneyAsk = z.infer<z.ZodObject<typeof moneyShape>>;
export type Sum = z.infer<typeof sumShape>;
export class NoSum extends Error {}

const dollars = Math.round, percent = (share: number) => Math.round(share * 1000) / 10;

// What a home at this price takes to buy and to keep, for these terms.
function terms(price: number, ask: MoneyAsk, local: Local, units = false) {
  const rule = RULES[ask.loan], least = ask.let_out ? units ? LET_LEAST.several : LET_LEAST.one : rule.least;
  if (ask.let_out && ask.loan !== "conventional") throw new NoSum(
    `${ask.loan.toUpperCase()} loans are for a home the buyer lives in. For one that is let out use conventional; for living in one unit and letting the ` +
    `others leave let_out out and give rent_in_usd_month.`);
  if (ask.down_percent !== undefined && ask.down_percent < least * 100) throw new NoSum(
    `Such a loan takes at least ${percent(least)}% down${ask.let_out ? " for a home that is let out" : ""}. Tell the person, and ask again with that or more.`);
  const down = ask.down_percent !== undefined ? ask.down_percent / 100 : ask.cash_usd !== undefined
    ? Math.min(1, Math.max(least, ask.cash_usd / price - BUYING)) : ask.let_out ? LET_LEAST.several : rule.usual;
  const base = price * (1 - down), loan = base * (1 + rule.fee(down)), rate = (ask.rate_percent ?? TYPICAL_RATE.percent) / 100;
  const parts = {
    loan: monthlyOf(loan, rate, ask.years), tax: local.tax_rate === null ? null : local.tax_rate * price / 12, insurance: local.insurance === null ? null
      : local.insurance / 12,
    mortgageInsurance: base * rule.insurance(down, base) / 12, hoa: ask.hoa_usd_month ?? null,
  };
  return { down, base, loan, rate, parts, cash: price * (down + BUYING), total: parts.loan + (parts.tax ?? 0) + (parts.insurance ?? 0)
    + parts.mortgageInsurance + (parts.hoa ?? 0) };
}

// The highest price, to the thousand, that both the monthly budget and the cash allow. Each only grows with the price, so it is found by halving.
function highest(ask: MoneyAsk, local: Local): number {
  const fits = (price: number) => { const t = terms(price, ask, local); return (ask.monthly_budget_usd === undefined || t.total <= ask.monthly_budget_usd)
    && (ask.cash_usd === undefined || t.cash <= ask.cash_usd + 0.5); };
  let low = 0, high = 1e8;
  while (high - low > 1) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle; }
  return Math.floor(low / 1000) * 1000;
}

// The first year in which an owner who sells has more than somebody who rented a like home and invested the difference, month by month.
function aheadFrom(price: number, ask: MoneyAsk, local: Local, growth: number): number | null {
  const t = terms(price, ask, local), n = ask.years * 12, k = t.rate / 12, invest = 1 + RETURN / 12, rent = ask.rent_paid_usd_month!;
  let owed = t.loan, owner = 0, renter = t.cash - rent;
  for (let year = 0; year < YEARS; year++) {
    const worth = price * (1 + growth) ** year, grown = (1 + growth) ** year;
    for (let month = 0; month < 12; month++) {
      const paying = year * 12 + month < n;
      // A lender drops its insurance once 22 percent is paid off; an FHA loan keeps it for good, or for 11 years with a tenth down.
      const insured = ask.loan === "fha" ? t.down < 0.1 || year < 11 : ask.loan === "usda" || owed > price * 0.78;
      const own = (paying ? t.parts.loan : 0) + (worth * ((local.tax_rate ?? 0) + UPKEEP) + (local.insurance ?? 0) * grown) / 12 + (ask.hoa_usd_month ?? 0)
        + (paying && insured ? t.parts.mortgageInsurance : 0);
      const pay = rent * (1 + RENT_GROWTH) ** year * 1.01; // a renter's own insurance
      if (paying) owed = Math.max(0, owed * (1 + k) - t.parts.loan);
      owner = owner * invest + Math.max(0, pay - own);
      renter = renter * invest + Math.max(0, own - pay);
    }
    if (price * (1 + growth) ** (year + 1) * (1 - SELLING) - owed + owner >= renter + rent) return year + 1;
  }
  return null;
}

// units: several homes in one building. dues: a kind of home that nearly always has them.
type Subject = { home?: Home; price: number; bedrooms: number | null; units?: boolean; dues?: boolean; local: Local };
function sum({ home, price, bedrooms, units, dues, local: typical }: Subject, given: MoneyAsk): Sum {
  // The tax and the dues that a home's own page gives take the place of what is typical there, as they do in the view.
  const own = home?.sale, taxed = own?.tax_usd_year, ask = { ...given, hoa_usd_month: given.hoa_usd_month ?? own?.hoa_usd_month ?? undefined };
  const local = taxed ? { ...typical, tax_rate: taxed / price, at_least: typical.at_least?.filter((figure) => figure !== "tax") } : typical;
  const t = terms(price, ask, local, units), { parts } = t, upkeep = price * UPKEEP / 12, fair = local.fair && bedrooms !== null
    && !units ? local.fair[Math.min(4, Math.floor(bedrooms))] ?? null : null;
  const rent = ask.let_out ? ask.rent_in_usd_month ?? fair : null;
  // Without tax or insurance the rest of the sum would flatter the home, most of all where taxes are high: then no yield, cash flow or year is given.
  const whole = parts.tax !== null && parts.insurance !== null, short = !whole || Boolean(local.at_least?.some((figure) => figure !== "power"))
    || (dues === true && parts.hoa === null);
  const over = ask.monthly_budget_usd !== undefined && t.total > ask.monthly_budget_usd;
  const not_known = [parts.tax === null && "property tax", parts.insurance === null && "home insurance", parts.hoa === null && "HOA or condo dues", ask.let_out
    && rent === null && (units ? "what each unit would rent for" : "what it would rent for")].filter((s): s is string => Boolean(s));
  let letting: Sum["let_out"];
  if (rent !== null && whole) {
    // The fair rent has the utilities in it, so what is known of them, the power, is a cost.
    const utilities = ask.rent_in_usd_month ? null : local.power, kept = rent * (1 - VACANCY) * (1 - MANAGEMENT), costs = parts.tax! + parts.insurance!
      + (parts.hoa ?? 0) + upkeep + (utilities ?? 0), lending = parts.loan + parts.mortgageInsurance, flow = kept - costs - lending;
    letting = {
      rent_usd: dollars(rent), rent_is: ask.rent_in_usd_month ? "given" : "fair_rent", utilities_taken_off_usd: utilities === null ? null : dollars(utilities),
        gross_yield_percent: percent(rent * 12 / price), rent_percent_of_price: Math.round(rent / price * 10_000) / 100,
      net_income_usd_year: dollars((kept - costs) * 12), cap_rate_percent: percent((kept - costs) * 12 / price), cash_flow_usd_month: dollars(flow),
        cash_on_cash_percent: t.cash > 0 ? percent(flow * 12 / t.cash) : null,
      rent_to_break_even_usd: dollars((costs + lending) / (1 - VACANCY) / (1 - MANAGEMENT)),
    };
  }
  const or = (n: number | null) => (n === null ? null : dollars(n));
  return {
    ...(home ? { home_id: home.home_id, name: name(home) } : {}), price_usd: price,
    cash_needed: { down_payment_usd: dollars(price * t.down), buying_costs_usd: dollars(price * BUYING), total_usd: dollars(t.cash),
      enough: ask.cash_usd === undefined ? null : t.cash <= ask.cash_usd + 0.5 },
    monthly: { loan_usd: dollars(parts.loan), property_tax_usd: or(parts.tax), home_insurance_usd: or(parts.insurance),
      mortgage_insurance_usd: dollars(parts.mortgageInsurance), hoa_usd: or(parts.hoa), total_usd: dollars(t.total),
      within_budget: ask.monthly_budget_usd === undefined ? null : over ? false : short ? null : true, is_at_least: short },
    on_top: { electricity_usd: or(local.power), upkeep_usd: dollars(upkeep) },
    ...(ask.rent_in_usd_month && !ask.let_out ? { after_rent_in_usd: dollars(t.total - ask.rent_in_usd_month) } : {}),
    ...(letting ? { let_out: letting } : {}),
    ...(ask.rent_paid_usd_month
      && whole ? { buying_ahead_from_year: GROWTHS.map(
      (growth) => ({ if_prices_rise_percent: growth * 100, year: aheadFrom(price, ask, local, growth) })) } : {}),
    not_known,
  };
}

// Everything that was not given and not measured, so that ChatGPT can say it and the person can change it.
function assumed(ask: MoneyAsk, sums: Sum[]): string[] {
  const taxed = sums.some((s) => s.monthly.property_tax_usd !== null || s.monthly.home_insurance_usd !== null), letting = sums.find((s) => s.let_out)?.let_out,
    years = sums.some((s) => s.buying_ahead_from_year), insured = sums.some((s) => s.monthly.mortgage_insurance_usd > 0);
  return [
    `A ${ask.years}-year fixed loan at ${ask.rate_percent ?? TYPICAL_RATE.percent}%${ask.rate_percent === undefined
      ? `: no rate was given, so this is Freddie Mac's 30-year average of ${TYPICAL_RATE.as_of}, not this week's and not a lender's offer` : ""}${ask.let_out
      ? "; loans for homes to let usually cost more" : ""}.`,
    taxed && "Property tax and insurance are what owners who live there typically pay in the ZIP code, not a quote for this home; a tax or HOA fee that the " +
      "home's own page gives is used instead. A new owner's tax bill can be higher than the seller's, and higher again for a home that is let out.",
    `Costs of buying are taken as ${BUYING * 100}% of the price; they differ by state and lender.`,
    ask.loan === "conventional" ? insured && "Mortgage insurance is taken as 1% of the loan a year with under 20% down; with good credit it is often less."
      : ask.loan === "fha" ? "FHA: 1.75% of the loan added at the start. The county's loan limit and the home's condition were not checked."
      : ask.loan === "va" ? "VA: the first-use funding fee, added to the loan. Some veterans pay none, and a second use with under 5% down costs 3.3%."
      : "USDA: 1% added at the start and 0.35% a year. Only for eligible areas and incomes, which were not checked.",
    letting && `Of the rent, ${VACANCY * 100}% is lost to empty months and ${MANAGEMENT * 100}% goes to a manager; upkeep is 1% of the price a year.`,
    letting?.rent_is === "fair_rent"
      && "The rent is the government's fair rent for that many bedrooms in the ZIP code (four, for a larger home). It counts utilities in: the power bill " +
      "is taken off, gas and water are not. It is an estimate for the area, never this home's rent.",
    years && `Rent or buy: rents rise ${RENT_GROWTH * 100}% a year, savings earn ${RETURN * 100}%, upkeep is 1% of the home's worth and selling ` +
      `costs ${SELLING * 100}%. Income tax is left out. Give the range of years, not one verdict.`,
  ].filter((s): s is string => Boolean(s));
}

export function workOut(subjects: Subject[], ask: MoneyAsk): z.infer<typeof moneyAnswer> {
  const sums = subjects.map((s) => sum(s, ask));
  return { sums, assumed: assumed(ask, sums) };
}
// Without a home or a price: the most they could pay there.
export function workOutHighest(local: Local, ask: MoneyAsk): z.infer<typeof moneyAnswer> {
  if (ask.monthly_budget_usd === undefined && ask.cash_usd === undefined) throw new NoSum(
    "Give home_ids or price_usd, or a monthly_budget_usd or cash_usd to find the highest price for.");
  // A small share down makes cash alone reach far: without a budget a month, the price it gives is only what the cash can open.
  if (local.tax_rate === null || local.insurance === null) throw new NoSum(
    "The map has no typical property tax or insurance there, so a highest price would come out too high. Try the city or a ZIP code beside it, or give a " +
    "price_usd.");
  const price = highest(ask, local);
  if (price <= 0) throw new NoSum("No price fits: insurance and dues alone are more than that monthly budget.");
  return { highest_price_usd: price, ...workOut([{ price, bedrooms: ask.bedrooms ?? null, local }], ask) };
}

export function said({ highest_price_usd: most, sums }: z.infer<typeof moneyAnswer>, ask: MoneyAsk): string {
  const one = (s: Sum) => {
    const l = s.let_out, years = s.buying_ahead_from_year?.map((b) => (b.year === null ? `not within ${YEARS} years` : `from year ${b.year}`)
      + ` if prices rise ${b.if_prices_rise_percent}%`);
    return [`${s.name ?? "A home"} at ${usd(s.price_usd)}: ${s.monthly.is_at_least ? "at least" : "about"} ${usd(s.monthly.total_usd)} a month and ${usd(
      s.cash_needed.total_usd)} in cash to buy.`,
      s.after_rent_in_usd !== undefined && `After the rent that comes in: ${usd(s.after_rent_in_usd)}.`,
      l && `Let out at ${usd(l.rent_usd)}, it ${l.cash_flow_usd_month < 0 ? `loses ${usd(-l.cash_flow_usd_month)}`
        : `leaves ${usd(l.cash_flow_usd_month)}`} a month, a cap rate of ${l.cap_rate_percent}%.`,
      years && `Buying is ahead of renting ${list(years)}.`, s.not_known.length > 0 && `Not known, and not counted: ${list(s.not_known)}.`]
        .filter(Boolean).join(" ");
  };
  const enough = most && `The most they could pay is ${sums[0]!.monthly.is_at_least ? "under" : "about"} ${usd(most)}${sums[0]!.monthly.is_at_least
    ? ", as tax or insurance there is higher than the Census Bureau counts" : ""}${ask.monthly_budget_usd === undefined
    ? ", by their cash alone: ask what they can pay a month" : ""}. For homes, call search_homes with max_price_usd ${most}.`;
  return [enough, ...sums.map(one),
    `Estimates for ${sums.length === 1 ? "this price" : count(sums.length, "home")}: say what was assumed, and that a lender decides.`]
    .filter(Boolean).join(" ");
}
