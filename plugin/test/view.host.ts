// Does what ChatGPT does around the view: calls the tool, frames the page with the page's own content rules, and passes messages.
import { AppBridge, PostMessageTransport, type McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/client";

const query = new URLSearchParams(location.search), scene = query.get("scene") ?? "list", theme = query.get("theme") === "dark" ? "dark" : "light", seen: Record<string, unknown[]> = { messages: [], context: [], links: [], unanswered: [] };
Object.assign(window, { seen });
document.body.classList.toggle("dark", theme === "dark");
const client = new Client({ name: "stand-in", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`/mcp/${scene}`, location.href)));

const wants = { must_have: { min_bedrooms: 2, max_price_usd: 2400, features: ["pets_allowed"] }, nice_to_have: { features: ["in_unit_laundry"] }, near: query.has("inside") ? { label: "Boggy Creek", latitude: 30.2650, longitude: -97.7170, max_miles: 4 } : query.has("minutes") ? { label: "work", latitude: 30.2672, longitude: -97.7431, max_minutes: 25, by: "bike" } : query.has("address") ? { address: "600 Congress Ave, Austin, TX", max_miles: 4 } : { label: "Downtown", latitude: 30.2672, longitude: -97.7431, max_miles: 4 }, nearby: [{ kind: "train_station", max_miles: 2 }], other_wishes: ["quiet street"] };
const search = { city: "Austin", state: "TX", looking_to: "rent", marker: 0 };
const areas = { areas: ["78702", "78704", "78751", "78722", "78741"], tags: ["walkable", "near_lake"], ...wants };
const [name, args] = scene === "areas" ? ["show_areas", query.has("rent") ? { ...areas, looking_to: "rent" } : areas] : scene === "compare" ? ["compare_homes", { ...wants, home_ids: ["x:1", "x:4"] }]
  : scene === "nothing" ? ["show_homes", { must_have: { min_bedrooms: 2, max_price_usd: 500, min_year_built: 2025 }, home_ids: [], search }]
  : scene === "none" ? ["show_homes", { must_have: { min_bedrooms: 2, max_price_usd: 1500, min_year_built: 2000 }, home_ids: [], search }]
  : scene === "yield" ? ["show_homes", { sort: "highest_yield", home_ids: ["x:9"], search: { ...search, looking_to: "buy" } }]
  : scene === "crowd" ? ["show_homes", { must_have: { min_bedrooms: 3, max_price_usd: 450_000, property_types: ["single-family"] }, nearby: [{ kind: "school", detail: "public elementary", max_miles: 1 }, { kind: "park", max_miles: 1 }], home_ids: ["c:0", "c:1", "c:2"], search: { city: "Manor", state: "TX", looking_to: "buy", marker: 0 } }]
  : scene === "many" ? ["show_homes", { must_have: { max_price_usd: 900_000 }, home_ids: ["m:0", "m:1", "m:2"], search: { city: "Pflugerville", state: "TX", looking_to: "buy", marker: 0 } }]
  : scene === "fit" ? ["show_homes", { must_have: { max_price_usd: 2400, features: ["gym"] }, home_ids: ["x:2", "x:3", "x:1"], search }]
  : scene === "error" ? ["show_homes", { home_ids: ["nope"], search }] : ["show_homes", { ...wants, home_ids: ["x:1", "x:2", "x:3"], search }];
const { tools } = await client.listTools(), address = (tools.find((t) => t.name === name)!._meta as { ui: { resourceUri: string } }).ui.resourceUri;
const { contents: [page] } = await client.readResource({ uri: address });
const csp = (page!._meta as { ui: { csp: { connectDomains: string[]; resourceDomains: string[] } } }).ui.csp, from = csp.resourceDomains.join(" ");
const rules = `default-src 'none'; script-src 'unsafe-inline' blob: ${from}; worker-src blob:; style-src 'unsafe-inline' ${from}; img-src data: blob: ${from}; font-src data: ${from}; connect-src ${csp.connectDomains.join(" ")}`;
const frame = document.createElement("iframe");
frame.title = "Homes";
frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
document.getElementById("chat")!.append(frame);

const hostContext: McpUiHostContext = { theme, displayMode: "inline", availableDisplayModes: query.get("only") ? ["inline"] : ["inline", "fullscreen"] };
const keeps = query.has("keep"), full = query.has("full"); // ?keep: remembers what the view saves, as an app that offers it does. ?full: starts in full screen
// The width of words is another on each device. Two fonts for a test, each with a second name of the same widths, so that nearly every machine has it.
const FONTS: Record<string, string> = { usual: 'Arial, "Liberation Sans"', wide: 'Verdana, "DejaVu Sans"' }, font = FONTS[query.get("font") ?? ""];
const drawnIn = (face: string) => ({ variables: { "--font-sans": face } as NonNullable<NonNullable<McpUiHostContext["styles"]>["variables"]> });
if (font) hostContext.styles = drawnIn(font);
if (keeps) hostContext.viewState = JSON.parse(sessionStorage.getItem("kept") ?? "null");
if (full) { hostContext.displayMode = "fullscreen"; document.body.classList.add("full"); hostContext["openai/occludingRects"] = [{ x: innerWidth / 2 - 320, y: innerHeight - 90, width: 640, height: 74 }]; }
const bridge = new AppBridge(client, { name: "stand-in", version: "0" }, { openLinks: {}, serverTools: {}, updateModelContext: { text: {} }, message: { text: {} }, ...(keeps ? { viewState: { maxBytes: 16_000 } } : {}) }, { hostContext });
if (keeps) bridge.onsetviewstate = async ({ state }) => { sessionStorage.setItem("kept", JSON.stringify(state)); return {}; };
bridge.onsizechange = ({ height }) => { if (height) frame.style.height = `${height}px`; };
bridge.onrequestdisplaymode = async ({ mode }) => {
  const now = mode === "fullscreen" && !query.get("only") ? "fullscreen" as const : "inline" as const;
  document.body.classList.toggle("full", now === "fullscreen");
  await bridge.sendHostContextChange({ displayMode: now });
  return { mode: now };
};
// ChatGPT's own button above the view, which makes it larger.
Object.assign(window, { enlarge: () => { document.body.classList.add("full"); return bridge.sendHostContextChange({ displayMode: "fullscreen" }); } });
// Another font while the view is open.
Object.assign(window, { letters: (face: string) => bridge.sendHostContextChange({ styles: drawnIn(face) }) });
bridge.onmessage = async (message) => { seen.messages!.push(message); return {}; };
bridge.onupdatemodelcontext = async (update) => { seen.context!.push(update); return {}; };
bridge.onopenlink = async (link) => { seen.links!.push(link); return {}; };
bridge.oninitialized = async () => {
  await bridge.sendToolInput({ arguments: args as Record<string, unknown> });
  if (scene === "waiting") return;
  const result = await client.callTool({ name: name as string, arguments: args as Record<string, unknown> }) as CallToolResult;
  Object.assign(window, { result });
  if (scene === "bare") delete result._meta;
  if (query.has("sale")) for (const [i, h] of (result._meta as { homes: Record<string, unknown>[] }).homes.entries()) { // ?sale: the same homes, for sale
    Object.assign(h, { status: "for_sale", price_usd: 400_000 + i * 60_000, price_max_usd: null, price_kind: "asking", lot_sqft: 9583 + i * 20_000, monthly_costs: { property_tax_usd: 500, home_insurance_usd: 150, electricity_usd: i ? null : 140 },
      as_rental: { fair_rent_usd: 1840, yield_percent: 5.5 - i }, sale: { stories: 1, garage_spaces: 2, hoa_usd_month: 40, tax_usd_year: null, days_on_market: 12 + i * 85, listed_on: null, sale_status: i ? "pending" : "active" } });
  }
  await bridge.sendToolResult(result);
};
await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
if (query.has("deaf")) bridge.oncalltool = ({ name: tool }) => { seen.unanswered!.push(tool); return new Promise(() => undefined); }; // ?deaf: never answers what the view asks. Set after connect, which passes calls on by itself
const text = (page as { text: string }).text.replace("<head>", () => `<head><meta http-equiv="Content-Security-Policy" content="${rules}">`);
frame.srcdoc = text;
