// The tools ChatGPT sees. Search returns data only; show and compare draw it.
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { areaShape, home, wantsShape, type Homes } from "./homes.js";

const WIDGET_URI = "ui://homes/v1.html";
const INSTRUCTIONS = `Finds US homes anywhere in the country: ones to rent or buy, and with looking_to any, every home on record whether or not it is on the market. Call search_homes, choose the homes that best fit, then call show_homes with their ids. When the person changes anything, call search_homes again with the full set of requirements, not only the change. Use nearby for schools, stations, parks, groceries and hospitals: it works even when no listing mentions them. If still_loading is not empty, show what you have, say which sources are still loading, and search again with the same arguments when they ask or follow up. Tell them what is not_known; never present it as met. Never search or rank by who lives in an area; offer measurable criteria instead. Ask at most one question before the first search.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const homeIds = (min: number, max: number) => z.array(z.string()).min(min).max(max).describe("home_id values from search_homes, best first.");

function problem(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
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
      still_loading: z.array(z.string()).describe("Sources that had not answered yet. Searching again in a few seconds includes them."),
      could_not_read: z.array(z.string()).describe("Sources that failed this time. Their homes or facts are missing from this answer."),
    },
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { "openai/toolInvocation/invoking": "Searching homes…", "openai/toolInvocation/invoked": "Homes searched" },
  }, async ({ city, state, zip_code, looking_to, limit, ...asked }) => {
    const result = await homes.search({ city, state, zip_code, looking_to }, asked, limit);
    const place = `${city}, ${state}${zip_code ? ` ${zip_code}` : ""}`;
    const asked_for = looking_to === "any" ? "on record" : `to ${looking_to}`;
    const found = result.homes_in_area === 0
      ? `No homes ${asked_for} found in ${place}${looking_to === "any" ? "" : ". Try looking_to any to see every home on record there"}.`
      : result.total_matches === 0
        ? `None of the ${result.homes_in_area} places in ${place} fit everything. if_you_drop lists how many fit without each requirement.`
        : `${result.total_matches} of ${result.homes_in_area} places in ${place} fit. Returned the best ${result.homes.length}. A home with a price range is a whole building: say the price depends on the unit. A not_listed home is not on the market as far as we know.`;
    const text = [found,
      result.still_loading.length ? `Still loading: ${result.still_loading.join("; ")}. Search again with the same arguments for the rest.` : "",
      result.could_not_read.length ? `Could not read: ${result.could_not_read.join("; ")}.` : "",
      "Home records: RealEstateDataset.com, CC BY-NC 4.0."].filter(Boolean).join(" ");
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

  for (const [name, view, min, max, title, description] of [
    ["show_homes", "list", 1, 12, "Show homes", "Use this after search_homes, once you have chosen which homes to show. Draws a list in the chat. Pass the same requirements as the search so each home shows how it did. The person can already see the list, so do not repeat it in text."],
    ["compare_homes", "compare", 2, 4, "Compare homes", "Use this when someone is choosing between 2 to 4 homes from the results. Draws them side by side on the person's own requirements. Pass the same requirements as the search."],
  ] as const) {
    registerAppTool(server, name, {
      title, description,
      inputSchema: { home_ids: homeIds(min, max), ...wantsShape },
      outputSchema: { view: z.enum(["list", "compare"]), homes: z.array(home) },
      annotations: readOnly,
      _meta: { ui: { resourceUri: WIDGET_URI } },
    }, async ({ home_ids, ...asked }) => {
      const found = await homes.byIds(home_ids, asked);
      if (found.length < min) return problem("Those homes are not on file. Use home_id values from search_homes.");
      const missing = home_ids.length - found.length;
      return {
        structuredContent: { view, homes: found },
        content: [{ type: "text", text: `Showing ${found.length} homes.${missing ? ` ${missing} ids were not on file.` : ""}` }],
      };
    });
  }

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
const PHOTO_DOMAINS = ["https://img.zumpercdn.com", "https://cdn.apartmentlist.com"];
