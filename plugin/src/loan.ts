// What a loan costs, for the tool that works out the money and for the view's own sum: both must give the same figure.

// The rate a sum is worked out at when none is given, so that it answers and says what it took instead of failing.
// Freddie Mac's weekly survey of 30-year fixed loans: 7.15% in the middle of December 2026. Out of date by the week; the answer says so.
export const TYPICAL_RATE = { percent: 7.15, as_of: "December 2026" };
export const BUYING = 0.03; // what buying costs beside the price, as a share of it
// Insurance a year on an ordinary loan with little paid down, as a share of the loan.
export const lenderInsurance = (down: number) => (down < 0.2 ? 0.01 : 0);
export const monthlyOf = (loan: number, rate: number, years: number) => { const k = rate / 12, n = years * 12; return k === 0 ? loan / n
  : loan * k / (1 - (1 + k) ** -n); };

// An ordinary 30-year loan on a home at this price: what goes out each month for the loan alone, and what is paid at the start.
export function loanOn(price: number, down: number, percent: number) {
  const loan = price * (1 - down);
  return { loan: monthlyOf(loan, percent / 100, 30), insurance: loan * lenderInsurance(down) / 12, cash: price * (down + BUYING) };
}
