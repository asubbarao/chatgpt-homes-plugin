import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { Home, Update, Wants } from "../src/homes.js";

type Shown = { view: "list" | "compare"; homes: Home[] };
const FIRST = 5;
const MARK = { met: "✓", missed: "✕", not_known: "?" } as const;
const SAID = { met: "Meets", missed: "Misses", not_known: "Not known" } as const;

const view = document.getElementById("view")!;
const status = document.getElementById("status")!;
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
const SITES: Record<string, string> = { apartmentlist: "Apartment List", rentable: "Rentable", xome: "Xome", coldwellbanker: "Coldwell Banker", fsbo: "FSBO.com" };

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

// The list on screen. A home that has not changed keeps its element, so photos do not reload and nothing jumps.
const held = new Map<string, { home: Home; item: HTMLElement; version: string }>();
let order: string[] = [], all = false;
const items = el("ol", "homes"), more = el("button");
more.addEventListener("click", () => { all = true; draw(); });

function hold(homes: Home[], versions: Record<string, string> = {}) {
  for (const h of homes) held.set(h.home_id, { home: h, item: row(h), version: versions[h.home_id] ?? "" });
}
function draw() {
  const now = order.flatMap((id) => held.get(id)?.item ?? []), visible = all ? now : now.slice(0, FIRST);
  for (const item of [...items.children]) if (!visible.includes(item as HTMLElement)) item.remove();
  visible.forEach((item, i) => { if (items.children[i] !== item) items.insertBefore(item, items.children[i] ?? null); });
  more.textContent = `Show ${now.length - visible.length} more`;
  view.replaceChildren(items, ...(now.length > visible.length ? [more] : []));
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

type Input = Partial<Wants> & { search?: { city?: string; state?: string; marker?: number } };
let input: Input = {};
let open = true;

// What they asked for, while ChatGPT is still writing it down.
function asking({ must_have: must, near, nearby, search }: Input) {
  const asks = [
    must?.min_bedrooms ? `${must.min_bedrooms}+ bedrooms` : "", must?.min_bathrooms ? `${must.min_bathrooms}+ bathrooms` : "",
    must?.max_price_usd ? `up to $${number(must.max_price_usd)}` : "", ...(must?.property_types ?? []), ...(must?.features ?? []).map((f) => f.replaceAll("_", " ")),
    near?.label ? `near ${near.label}` : "", ...(nearby ?? []).map((n) => (n?.kind ? `near a ${n.kind.replaceAll("_", " ")}` : "")),
  ].filter(Boolean);
  status.textContent = `Loading homes${search?.city ? ` in ${search.city}` : ""}${asks.length ? `: ${asks.join(", ")}` : ""}…`;
}

// Each call is answered when something new has landed, so calling again at once is not polling.
async function fillIn() {
  const { home_ids: _, search, ...asked } = input as Input & { home_ids?: string[] };
  let marker = search?.marker ?? 0, changed = false;
  const limit = Math.max(12, order.length);
  try {
    for (let done = false; open && !done;) {
      const result = await app.callServerTool({ name: "homes_updates", arguments: {
        ...asked, limit, search: { ...search, marker }, shown: Object.fromEntries([...held].map(([id, { version }]) => [id, version])) } });
      const update = result.structuredContent as Update | undefined;
      if (result.isError || !update) throw new Error("no update");
      if (!open) return;
      ({ marker, done } = update);
      changed ||= update.homes.length > 0;
      hold(update.homes, result._meta?.versions as Record<string, string> | undefined);
      order = update.order;
      draw();
      status.textContent = done
        ? `${number(update.total_matches)} homes fit.${update.could_not_read.length ? ` Could not read ${update.could_not_read.join(", ")}.` : ""}${update.coverage.partial ? ` Not everything: ${update.coverage.summary}` : ""}`
        : `${number(update.total_matches)} homes fit so far. Still loading ${update.still_loading.join(", ")}…`;
      if (done && changed) await app.updateModelContext({ content: [{ type: "text", text: [
        `The list on screen has finished loading: ${update.total_matches} homes fit. ${update.coverage.partial ? `This is not everything there is, so tell the person: ${update.coverage.summary}` : update.coverage.summary} On screen now, best first:`,
        ...order.flatMap((id) => held.get(id) ?? []).map(({ home: h }) => `${h.home_id}: ${street(h)}, ${price(h)}`)].join("\n") }] });
    }
  } catch { if (open) status.textContent = "The rest could not be loaded here. Ask ChatGPT to search again for more."; }
}

app.ontoolinputpartial = ({ arguments: so_far }) => asking((so_far ?? {}) as Input);
app.ontoolinput = ({ arguments: whole }) => { input = (whole ?? {}) as Input; asking(input); };
app.ontoolresult = (result) => {
  const shown = result.structuredContent as Shown | undefined;
  status.textContent = "";
  if (result.isError || !shown?.homes?.length) status.textContent = "No homes to show. Ask ChatGPT to search again.";
  else if (shown.view === "compare") view.replaceChildren(compare(shown.homes));
  else {
    hold(shown.homes, result._meta?.versions as Record<string, string> | undefined);
    order = shown.homes.map((h) => h.home_id);
    draw();
    if (input.search) void fillIn();
  }
};
app.onteardown = () => { open = false; return {}; };
app.onhostcontextchanged = follow;
await app.connect();
follow(app.getHostContext());
