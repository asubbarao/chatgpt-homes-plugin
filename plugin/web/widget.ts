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

const number = (n: number) => n.toLocaleString("en-US");
const range = (low: number, high: number | null, say = number) => high !== null && high !== low ? `${say(low)} to ${say(high)}` : say(low);
const sold = (h: Home) => h.last_sold_usd === null ? "" : `, last sold for $${number(h.last_sold_usd)}${h.last_sold_date ? ` in ${h.last_sold_date.slice(0, 4)}` : ""}`;
const price = (h: Home) => h.status === "not_listed" ? `Not on the market${sold(h)}` : h.price_usd === null ? "Price not known"
  : `${range(h.price_usd, h.price_max_usd, (n) => `$${number(n)}`)}${h.price_kind === "rent_monthly" ? " a month" : ""}`;
const beds = (h: Home) => h.bedrooms === null ? null
  : h.bedrooms_max !== null && h.bedrooms_max !== h.bedrooms ? `${h.bedrooms === 0 ? "studio" : h.bedrooms} to ${h.bedrooms_max} bed`
  : h.bedrooms === 0 ? "Studio" : `${h.bedrooms} bed`;
const facts = (h: Home) => [
  beds(h), h.bathrooms === null ? null : `${range(h.bathrooms, h.bathrooms_max)} bath`,
  h.sqft === null ? null : `${range(h.sqft, h.sqft_max)} sq ft`, h.miles_away === null ? null : `${h.miles_away} mi away`,
].filter(Boolean).join(" · ");
const street = (h: Home) => [h.address, h.unit].filter(Boolean).join(", ") || [h.city, h.state].filter(Boolean).join(", ");
const place = (h: Home) => h.building_name ?? street(h);
const SITES: Record<string, string> = { zumper: "Zumper", apartmentlist: "Apartment List" };

function check(c: Home["criteria"][number]) {
  const mark = el("span", "", `${MARK[c.result]} `);
  mark.setAttribute("aria-hidden", "true");
  return el("span", c.result, mark, `${SAID[c.result]}: ${c.ask}${c.detail ? ` (${c.detail})` : ""}`);
}

function listing(h: Home) {
  if (!h.listed_on.length) return el("span", "", "From public home records (RealEstateDataset.com)");
  const links = h.listed_on.map(({ source, url }) => {
    const name = SITES[source] ?? source;
    if (!url.startsWith("https://")) return el("span", "", name);
    const link = el("a", "", name);
    link.href = url;
    link.addEventListener("click", (event) => { event.preventDefault(); void app.openLink({ url }); });
    return link;
  });
  return el("span", "", "See it on ", ...links.flatMap((link, i) => (i ? [" and ", link] : [link])));
}

function row(h: Home) {
  const about = el("div", "", el("p", "price", price(h)), el("p", "", place(h)), ...(h.building_name ? [el("p", "soft", street(h))] : []), el("p", "soft", facts(h)),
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
  const known = (low: number | null, high: number | null = null, say = number) => low === null ? "Not known" : range(low, high, say);
  const heads = homes.map((h) => { const th = el("th", "", place(h)); th.scope = "col"; return th; });
  return el("div", "wide", el("table", "",
    el("thead", "", el("tr", "", el("td"), ...heads)),
    el("tbody", "",
      line("Price", homes.map(price)),
      line("Bedrooms", homes.map((h) => beds(h) ?? "Not known")),
      line("Bathrooms", homes.map((h) => known(h.bathrooms, h.bathrooms_max))),
      line("Square feet", homes.map((h) => known(h.sqft, h.sqft_max))),
      line("Year built", homes.map((h) => known(h.year_built, null, String))),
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
