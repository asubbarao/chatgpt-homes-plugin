// The tools ChatGPT sees. Search returns data only; show and compare draw it.
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { areaShape, coverageShape, home, versionOf, wantsShape, type Home, type Homes } from "./homes.js";

const WIDGET_URI = "ui://homes/v1.html";
const INSTRUCTIONS = `Finds US homes anywhere in the country: ones to rent or buy, and with looking_to any, every home on record whether or not it is on the market. Call search_homes, choose the homes that best fit, then call show_homes with their ids. When the person changes anything, call search_homes again with the full set of requirements, not only the change. Use nearby for schools, colleges, groceries, pharmacies, hospitals, libraries, parks, playgrounds, dog parks, train stations, bus stops, ferries and airports: it works for every home with a location, even when no listing mentions them. The first answer comes as soon as there are homes, while more are still loading: show those right away, passing search with the marker to show_homes, and the list on screen then fills itself in. Do not search again just to wait. Tell them what is not_known; never present it as met. Read coverage too: when partial is true and nothing is still loading, tell them in a sentence what is missing, and never call the list everything there is. Never search or rank by who lives in an area; offer measurable criteria instead. Ask at most one question before the first search.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const homeIds = (min: number, max: number) => z.array(z.string()).min(min).max(max).describe("home_id values from search_homes, best first.");

const loadingShape = {
  marker: z.number().describe("How far this answer has read. Pass it on in search."),
  still_loading: z.array(z.string()).describe("What is still on its way. The list drawn by show_homes adds it by itself."),
  could_not_read: z.array(z.string()).describe("Sources that failed. Their homes or facts are missing from this answer."),
  coverage: coverageShape.describe("What each site says it has against what was read."),
};
// What the view needs and the model does not: which version of each home it holds.
const versions = (homes: Home[]) => ({ versions: Object.fromEntries(homes.map((h) => [h.home_id, versionOf(h)])) });

function problem(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function shown(view: "list" | "compare", found: Home[], asked: number) {
  const missing = asked - found.length;
  return {
    structuredContent: { view, homes: found }, _meta: versions(found),
    content: [{ type: "text" as const, text: `Showing ${found.length} homes.${missing ? ` ${missing} ids were not on file.` : ""}` }],
  };
}

export function createServer(homes: Homes): McpServer {
  const server = new McpServer({ name: "homes", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  server.registerTool("search_homes", {
    title: "Search homes",
    description: "Use this when someone wants to find US homes, to rent, to buy or just to know what is there, or changes what they are looking for. Returns homes with each requirement marked met, missed or not_known. Shows nothing on screen: follow with show_homes.",
    inputSchema: { ...areaShape, ...wantsShape, limit: z.number().int().min(1).max(25).default(12) },
    outputSchema: {
      homes: z.array(home), total_matches: z.number(), homes_in_area: z.number(),
      if_you_drop: z.array(z.object({ ask: z.string(), homes: z.number() })),
      ...loadingShape,
    },
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { "openai/toolInvocation/invoking": "Searching homes…", "openai/toolInvocation/invoked": "Homes searched" },
  }, async ({ city, state, zip_code, looking_to, limit, ...asked }, extra) => {
    // Says what is still on its way each time something lands, to hosts that asked to be told.
    const progressToken = extra._meta?.progressToken;
    let progress = 0;
    const heard = progressToken === undefined ? undefined : ({ still_loading }: { still_loading: string[] }) => {
      const message = still_loading.length ? `Still loading ${still_loading.join(", ")}` : "Everything has been read";
      extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress: ++progress, message } }).catch(() => undefined);
    };
    const result = await homes.search({ city, state, zip_code, looking_to }, asked, limit, { signal: extra.signal, heard });
    const place = `${city}, ${state}${zip_code ? ` ${zip_code}` : ""}`;
    const asked_for = looking_to === "any" ? "on record" : `to ${looking_to}`;
    const found = result.homes_in_area === 0
      ? `No homes ${asked_for} found in ${place}${looking_to === "any" ? "" : ". Try looking_to any to see every home on record there"}.`
      : result.total_matches === 0
        ? `None of the ${result.homes_in_area} places read in ${place} fit everything${result.still_loading.length ? " so far" : ""}. if_you_drop lists how many of them fit without each requirement. The sites were asked only for homes that can fit, so there are more without it: search again to see them.`
        : `${result.total_matches} of the ${result.homes_in_area} places read in ${place} fit. Returned the best ${result.homes.length}. A home with a price range is a whole building: say the price depends on the unit. A not_listed home is not on the market as far as we know.`;
    const text = [found,
      result.still_loading.length ? `Still loading: ${result.still_loading.join("; ")}. Pass search with marker ${result.marker} to show_homes and the list adds them as they arrive.` : "",
      result.still_loading.length ? `So far ${result.coverage.summary}` : result.coverage.partial ? `This is not everything there is, so tell the person: ${result.coverage.summary}` : result.coverage.summary,
      result.could_not_read.length ? `Could not read: ${result.could_not_read.join("; ")}.` : "",
      "Home records: RealEstateDataset.com, CC BY-NC 4.0.",
      asked.nearby?.length ? "Nearby places: © OpenStreetMap contributors, Overture Maps Foundation, and US public data." : ""].filter(Boolean).join(" ");
    return { structuredContent: result, content: [{ type: "text", text }] };
  });

  server.registerTool("get_home", {
    title: "Get one home",
    description: "Use this when someone asks about one home from the results. Returns every fact on file, its source and the date it was read.",
    inputSchema: { home_id: z.string() },
    outputSchema: { home },
    annotations: readOnly,
  }, async ({ home_id }) => {
    const [found] = await homes.byIds([home_id]);
    if (!found) return problem(`No home with id ${home_id}. Use a home_id from search_homes.`);
    return { structuredContent: { home: found }, content: [{ type: "text", text: `${found.address ?? "Address not known"}, from ${found.source}, read ${found.as_of}.` }] };
  });

  registerAppTool(server, "show_homes", {
    title: "Show homes",
    description: "Use this after search_homes, once you have chosen which homes to show. Draws a list in the chat. Pass the same requirements as the search so each home shows how it did, and search if anything was still loading. The person can already see the list, so do not repeat it in text.",
    inputSchema: {
      ...wantsShape, home_ids: homeIds(1, 12),
      search: z.object({ ...areaShape, marker: z.number() }).optional().describe("The area and looking_to of the search, and the marker it returned. With it the list goes on adding homes while they load."),
    },
    outputSchema: { view: z.literal("list"), homes: z.array(home) },
    annotations: readOnly,
    _meta: { ui: { resourceUri: WIDGET_URI } },
  }, async ({ home_ids, search: _, ...asked }) => {
    const found = await homes.byIds(home_ids, asked);
    if (!found.length) return problem("Those homes are not on file. Use home_id values from search_homes.");
    return shown("list", found, home_ids.length);
  });

  registerAppTool(server, "compare_homes", {
    title: "Compare homes",
    description: "Use this when someone is choosing between 2 to 4 homes from the results. Draws them side by side on the person's own requirements. Pass the same requirements as the search.",
    inputSchema: { home_ids: homeIds(2, 4), ...wantsShape },
    outputSchema: { view: z.literal("compare"), homes: z.array(home) },
    annotations: readOnly,
    _meta: { ui: { resourceUri: WIDGET_URI } },
  }, async ({ home_ids, ...asked }) => {
    const found = await homes.byIds(home_ids, asked);
    if (found.length < 2) return problem("Those homes are not on file. Use home_id values from search_homes.");
    return shown("compare", found, home_ids.length);
  });

  // For the list on screen, not for the model. It is answered at the next landing, however long that takes, so the list
  // asks again as soon as it has an answer and never polls.
  registerAppTool(server, "homes_updates", {
    title: "Homes that arrived since",
    description: "Used by the list on screen to add homes as they load.",
    inputSchema: {
      ...wantsShape, search: z.object({ ...areaShape, marker: z.number() }),
      shown: z.record(z.string(), z.string()).describe("home_id to version, for every home on screen."), limit: z.number().int().min(1).max(25).default(12),
    },
    outputSchema: { homes: z.array(home), order: z.array(z.string()), total_matches: z.number(), done: z.boolean(), ...loadingShape },
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { ui: { resourceUri: WIDGET_URI, visibility: ["app"] } },
  }, async ({ search: { marker, ...where }, shown, limit, ...asked }, extra) => {
    const update = await homes.updates(where, asked, limit, marker, shown, extra.signal);
    return { structuredContent: update, _meta: versions(update.homes), content: [{ type: "text", text: `${update.homes.length} homes are new or changed.` }] };
  });

  registerAppResource(server, "Homes", WIDGET_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{
      uri: WIDGET_URI, mimeType: RESOURCE_MIME_TYPE,
      text: readFileSync(new URL("../dist/widget.html", import.meta.url), "utf8"),
      _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: PHOTO_DOMAINS } } },
    }],
  }));

  return server;
}

// Where each site in db/sources/ keeps its photos. ChatGPT blocks images from anywhere else.
const PHOTO_DOMAINS = ["https://cdn.apartmentlist.com", "https://images.rentable.co", "https://images-listings.coldwellbanker.com", "https://xomesearch.propertiescdn.com", "https://fsbo.com"];
