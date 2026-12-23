// One area in the choice of areas: its figures, how it did on what was asked, what sets it apart, and the way to its homes.
import type { Area } from "../src/areas.js";
import * as words from "../src/words.js";
import { button, el, hidden } from "./dom.js";

type Row = {
  all: Area[]; asked: words.AreaAsk; leaveOut: string[]; on: boolean; door: HTMLElement | null;
  mark: (result: words.Check["result"]) => HTMLElement; keyed: <T extends HTMLElement>(key: string, node: T) => T;
  open: () => void; homes: (looking_to: "rent" | "buy") => void; ask: () => void;
};
// The one with the lowest rent or price of those shown, when they are of one kind and it is alone there.
const lowest = (all: Area[], of: (a: Area) => number | null) => { const known = all.map(of), low = Math.min(...known.map((n) => n ?? Infinity)); return all.length > 1 && known.filter((n) => n === low).length === 1 ? all[known.indexOf(low)] : undefined; };

export function areaRow(a: Area, { all, asked, leaveOut, on, door, mark, keyed, open, homes, ask }: Row) {
  const name = words.areaName(a), place = words.areaPlace(a), low = { rent: lowest(all, (o) => o.rent) === a, home: lowest(all, (o) => o.home_value) === a };
  const nice = words.nice(a, asked).filter((t) => !leaveOut.includes(t)).slice(0, 5), know = words.know(a, asked).filter((t) => !leaveOut.includes(t)).slice(0, 3), checks = words.areaChecks(a, asked);
  const go = (to: "rent" | "buy", first: boolean) => keyed(`homes ${to} ${a.id}`, button(first ? "pri" : "sec", () => homes(to), to === "rent" ? "See homes to rent" : "See homes for sale", hidden(` in ${name}`)));
  const searchable = a.zip_code !== null || a.kind === "city", ways = asked.looking_to ? [asked.looking_to] : ["rent", "buy"] as const;
  const row = el("li", `area${on ? " on" : ""}`,
    keyed(`area ${a.id}`, button("name", open, name, place && el("span", "s", ` ${place}`))),
    el("ul", "figures", ...words.figures(a, asked.looking_to).map(([figure, what]) => { const best = (what.includes("rent") && low.rent) || (what === "typical home" && low.home); return el("li", "", el("strong", "", figure), ` ${what}`, best && el("span", "low", ", the lowest here")); })),
    checks.length > 0 && el("div", "checks", ...checks.map((c) => el("span", "check", mark(c.result), el("span", "", hidden(`${words.SAID[c.result]}: `), c.text)))),
    nice.length > 0 && el("p", "tags", `${nice.map((t, i) => (i ? words.tag(t).replace(/^[A-Z](?=[a-z])/, (l) => l.toLowerCase()) : words.tag(t))).join(", ")}.`),
    know.length > 0 && el("p", "s", `Worth knowing: ${words.list(know.map((t) => words.tag(t).toLowerCase()))}.`),
    door,
    el("div", "acts", ...(searchable ? ways.map((to, i) => go(to, i === 0)) : [keyed(`ask ${a.id}`, button("sec", ask, "Ask for ZIP codes here", hidden(` in ${name}`)))])));
  row.dataset.area = a.id;
  return row;
}

// What ChatGPT should know is on screen.
export const areasSay = (areas: Area[], on: Area | null) => `On screen now, areas on a map in this order: ${areas.map((a) => [words.areaName(a), words.areaPlace(a)].filter(Boolean).join(", ")).join("; ")}.${on ? ` They are looking at ${words.areaName(on)}.` : ""}`;
