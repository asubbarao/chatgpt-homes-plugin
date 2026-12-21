import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { Home } from "../src/homes.js";

type Shown = { view: "list" | "compare"; homes: Home[] };
const FIRST = 5;
const MARK = { met: "✓", missed: "✕", not_known: "?" } as const;
const SAID = { met: "Meets", missed: "Misses", not_known: "Not known" } as const;

const view = document.getElementById("view")!;
const app = new App({ name: "homes", version: "0.1.0" });

// Listing text comes from other sites, so it only ever goes in as text, never as HTML.
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const price = (h: Home) => h.price_usd === null ? "Price not known"
  : `$${h.price_usd.toLocaleString("en-US")}${h.price_kind === "rent_monthly" ? " a month" : ""}`;
const beds = (n: number) => n === 0 ? "Studio" : `${n} bed`;
const facts = (h: Home) => [
  h.bedrooms === null ? "" : beds(h.bedrooms), h.bathrooms === null ? "" : `${h.bathrooms} bath`,
  h.sqft === null ? "" : `${h.sqft.toLocaleString("en-US")} sq ft`, h.miles_away === null ? "" : `${h.miles_away} mi away`,
].filter(Boolean).join(" · ");
const place = (h: Home) => h.address ?? [h.city, h.state].filter(Boolean).join(", ");

function check(c: Home["criteria"][number]) {
  const mark = el("span", "", `${MARK[c.result]} `);
  mark.setAttribute("aria-hidden", "true");
  return el("span", c.result, mark, `${SAID[c.result]}: ${c.ask}`);
}

function listing(h: Home) {
  if (!h.source_url?.startsWith("https://")) return el("span", "", `From ${h.source}`);
  const link = el("a", "", `See it on ${h.source}`);
  link.href = h.source_url;
  link.addEventListener("click", (event) => { event.preventDefault(); void app.openLink({ url: h.source_url! }); });
  return link;
}

function row(h: Home) {
  const about = el("div", "", el("p", "price", price(h)), el("p", "", place(h)), el("p", "soft", facts(h)),
    el("div", "checks", ...h.criteria.map(check)), el("p", "soft", listing(h), `, read ${h.as_of}`));
  if (!h.photo_url?.startsWith("https://")) return el("li", "bare", about);
  const photo = el("img", "photo");
  photo.alt = `Photo of ${place(h)}`;
  const item = el("li", "", photo, about);
  photo.addEventListener("error", () => { photo.remove(); item.className = "bare"; });
  photo.src = h.photo_url;
  return item;
}

function list(homes: Home[]) {
  const items = el("ol", "homes", ...homes.slice(0, FIRST).map(row));
  const rest = homes.slice(FIRST);
  if (!rest.length) return [items];
  const more = el("button", "", `Show ${rest.length} more`);
  more.addEventListener("click", () => { items.append(...rest.map(row)); more.remove(); });
  return [items, more];
}

function compare(homes: Home[]) {
  const line = (name: string, cells: (Node | string)[]) => {
    const head = el("th", "", name);
    head.scope = "row";
    return el("tr", "", head, ...cells.map((cell) => el("td", "", cell)));
  };
  const known = (value: number | null, say = (n: number) => n.toLocaleString("en-US")) => value === null ? "Not known" : say(value);
  const heads = homes.map((h) => { const th = el("th", "", place(h)); th.scope = "col"; return th; });
  return el("div", "wide", el("table", "",
    el("thead", "", el("tr", "", el("td"), ...heads)),
    el("tbody", "",
      line("Price", homes.map(price)),
      line("Bedrooms", homes.map((h) => known(h.bedrooms, beds))),
      line("Bathrooms", homes.map((h) => known(h.bathrooms))),
      line("Square feet", homes.map((h) => known(h.sqft))),
      line("Year built", homes.map((h) => known(h.year_built, String))),
      ...(homes[0]?.criteria ?? []).map((c, i) => line(c.ask, homes.map((h) => {
        const result = h.criteria[i]!.result;
        return el("span", result, `${MARK[result]} ${SAID[result]}`);
      }))),
      line("Listing", homes.map(listing)))));
}

function follow(host: McpUiHostContext | undefined) {
  if (host?.theme) applyDocumentTheme(host.theme);
  if (host?.styles?.variables) applyHostStyleVariables(host.styles.variables);
  if (host?.styles?.css?.fonts) applyHostFonts(host.styles.css.fonts);
}

app.ontoolresult = (result) => {
  const shown = result.structuredContent as Shown | undefined;
  if (result.isError || !shown?.homes?.length) view.replaceChildren(el("p", "soft", "No homes to show. Ask ChatGPT to search again."));
  else if (shown.view === "compare") view.replaceChildren(compare(shown.homes));
  else view.replaceChildren(...list(shown.homes));
};
app.onhostcontextchanged = follow;
await app.connect();
follow(app.getHostContext());
