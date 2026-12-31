// The tools ChatGPT sees. Search returns data only; show and compare draw it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { areasOf, type Area } from "./areas.js";
import { NoSum, moneyAnswer, moneyShape, said as sumsSaid, workOut, workOutHighest } from "./money.js";
import { boxOf, box, placesCalled, placesIn } from "./places.js";
import { noteThrows } from "./log.js";
import { ICON } from "./pages.js";
import * as words from "./words.js";
import { NoPlace, areaFound, areaShape, coverageShape, factAsk, home, homeKnown, needsOf, onlyKnown, placeAsk, sameArea, sameWants, versionOf, wantsShape,
  without, type Home, type Homes, type Wants } from "./homes.js";
import { onRecord } from "./plan.js";
import { BadQuery, HOMES_COLUMNS, HomesGone, MOST_ROWS, type Places } from "./query.js";
import { walks, type Step } from "./walk.js";

// ChatGPT keeps a page by its address, so the address is made from the page: a changed page is always a new address.
let built: { uri: string; html: string } | undefined;
function widget() {
  if (!built) {
    const html = readFileSync(new URL("../dist/widget.html", import.meta.url), "utf8");
    built = { html, uri: `ui://homes/${createHash("sha256").update(html).digest("hex").slice(0, 12)}.html` };
  }
  return built;
}
const INSTRUCTIONS = `Finds US homes to buy or rent, or that are off the market. Only a city or ZIP code named: search_homes. A place described by what is ` +
  `there or what it is like, or a whole state: find_areas, then search_homes with its zip_codes. Still choosing where to live: show_areas. After a search, ` +
  `show_homes with the ids that fit best and the same search; the person sees the list, so do not repeat it. Never present not_known as met, nor the list ` +
  `as all there is. When they change anything, search again with all of it.
To compare: compare_homes with their ids and that search, never the web. A monthly budget, cash to buy, a loan, letting out, or rent against buying: ` +
  `work_out_costs.
find_areas answers from a map of the country and fetches no home, so only homes that can fit are fetched. places: what is close by, such as a public high ` +
  `school of a certain size, several parks, a grocery and a station. facts: the ZIP code as a whole, such as typical rent or home value, property tax, ` +
  `commute, walkability, reported crime, flood and other risks, climate. school_district: a district by name. Say that a fact is typical of the ZIP code, ` +
  `not measured at a home: a low flood figure never makes a home safe, and crime is one figure per police force, so it cannot tell parts of a city apart. ` +
  `Repeat the same places in search_homes as nearby, so that each home's own distance is measured; nearby works for every home with a location, even when ` +
  `no listing mentions the place.
query_places asks the same map in SQL, for what find_areas cannot put: the most or the least, comparing or counting places, somewhere like one place but ` +
  `cheaper, or cities, counties and neighborhoods in place of ZIP codes. Call describe_places first. When homes are wanted next, have it return zip_code ` +
  `and pass those to search_homes; when the choice of place is the question, pass the best few to show_areas. If find_areas can answer, use find_areas. In ` +
  `its SQL, several wishes at once are list_has_all(tags, [...]) and one or the other is list_has_any(tags, [...]), never OR. Areas also come by metro. ` +
  `With homes_table from search_homes it asks about all the homes of that search too. Drive times are without traffic. School ranks are from 2018-19 and ` +
    `compare schools within one state only.
The first answer comes while more homes are loading: show it right away, passing search with the marker to show_homes, and the list fills itself in. Do not ` +
  `search again just to wait. When coverage says partial and nothing is still loading, say in a sentence what is missing.
For a named neighborhood, such as Capitol Hill in Seattle, pass its name as city with its state: the answer says which ZIP codes were searched, so say that ` +
  `too. If the name is in several cities, or not on the map, pass zip_codes.
Never search or rank by who lives in an area; offer measurable criteria instead. Ask at most one question before the first search, and none about what a ` +
  `price means: $900 is a month's rent and $900,000 a purchase. When a price looks too low to find anything, search all the same: the answer says what to ` +
  `give up.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const homeIds = (min: number, max: number) => z.array(z.string()).min(min).max(max).describe("home_id values from search_homes, best first.");

// For a tool that names homes by id: the search they came from, should the server have forgotten them since.
const from = z.object(sameArea).optional()
  .describe("The area and looking_to of the search these homes came from, as you passed them to search_homes. Always pass it: if the server has slept " +
  "since, it finds the homes again with it.");
const MOST_LISTED = 200; // a person can have the list go on, twelve homes at a time
const NOT_ON_FILE = "If the ids came from search_homes, they are no longer listed, or this call was made without its search: pass search and the same " +
  "requirements, or search again.";

const loadingShape = {
  next_round: z.number().nullable()
    .describe("The sites have more pages than were read, or, for any and off_market, there are more ZIP codes to look through. To look through more homes " +
    "for the same question, search again with round set to this. Null: there is no more, or it is still loading."),
  marker: z.number().describe("How far this answer has read. Pass it on in search."),
  still_loading: z.array(z.string()).describe("What is still on its way. The list drawn by show_homes adds it by itself."),
  could_not_read: z.array(z.string()).describe("Sources that failed. Their homes or facts are missing from this answer."),
  coverage: coverageShape.describe("What each site says it has against what was read."),
};
// What the view needs and the model does not: which version of each home it holds.
const versions = (homes: Home[]) => ({ versions: Object.fromEntries(homes.map((h) => [h.home_id, versionOf(h)])) });

// The same with what is outside each door, for the line drawn under a home.
const beside = async (places: Places | undefined, homes: Home[]) => ({ ...versions(homes), walks: await walks(places, homes) });

// Where the place to be near is, when ChatGPT gave only its address: the view draws it and passes it on.
const spotOf = ({ near }: Wants) => (near ? { latitude: near.latitude, longitude: near.longitude } : null);

// What the view needs to search again without one requirement.
const drops = (found: { ask: string; homes: number }[], asked: Wants) => found.map((d) => ({ ...d, wants: without(asked, d.ask) }));

// ChatGPT's own questions to the map (plugin/src/query.ts): the dictionary of its tables, and one SELECT at a time.
function registerPlaces(server: McpServer, places: Places, homes: Homes) {
  const dictionary = [...places.dictionary, ...HOMES_COLUMNS], tables = Map.groupBy(dictionary, (c) => c.table_name);
  const about = [...tables]
    .map(([table, columns]) => `${table}: ${columns.find((c) => c.column_name === "*")?.meaning ?? `${columns.length} columns`}`).join(" ");
  // The same, a sentence each: ChatGPT reads both descriptions before anybody asks anything.
  const brief = [...tables]
    .map(([table, columns]) => `${table}: ${/^.*?[.:](?= |$)/.exec(columns.find((c) => c.column_name === "*")?.meaning ?? "")?.[0]
    ?? `${columns.length} columns.`}`)
    .join(" ");
  server.registerTool("describe_places", {
    title: "Describe the map's tables",
    description: `Use this before the first query_places on a table: it returns that table's columns, what each means and its unit. Tables: ${about}`,
    inputSchema: z.object({ tables: z.array(z.string()).min(1).max(8).describe("Table names, as listed in this tool's description.") }),
    outputSchema: z.object({ columns: z.array(
      z.object({ table_name: z.string(), column_name: z.string(), meaning: z.string().nullable(), unit: z.string().nullable() })) }),
    annotations: readOnly,
    _meta: { "openai/toolInvocation/invoking": "Reading the map's dictionary…", "openai/toolInvocation/invoked": "Dictionary read" },
  }, async ({ tables: wanted }) => {
    const columns = dictionary.filter((c) => wanted.includes(c.table_name)), missing = wanted.filter((t) => !tables.has(t));
    if (!columns.length) return problem("no_such_table", `No such table. Tables: ${[...tables.keys()].join(", ")}.`);
    return { structuredContent: { columns },
      content: [{ type: "text",
      text: `${columns.length} columns of ${wanted.filter((t) => tables.has(t)).join(", ")}.${missing.length
      ? ` No such table: ${missing.join(", ")}. Tables: ${[...tables.keys()].join(", ")}.` : ""}` }] };
  });
  server.registerTool("query_places", {
    title: "Query the map",
    description: `Use this for any question about places that find_areas cannot put: rankings, comparisons, counts, "the ten ZIP codes in Ohio with the ` +
      `lowest property tax and a hospital within 5 miles", "how does 78704 compare with the rest of Texas". Runs one read-only DuckDB SELECT over the map ` +
      `of the country that ships with the plugin; it fetches nothing. Call describe_places for a table before the first query on it, and ` +
      `never guess a column. Returns at most ${MOST_ROWS} rows, so aggregate or filter (a state, a ZIP code). Labels such as walkable or near_beach are in ` +
      `the array areas.tags: every one of several is list_has_all(tags, ['walkable', 'by_the_train']), any one of them is list_has_any(tags, [...]), and ` +
      `one of several values is IN (...). Never write OR. Select zip_code when homes are wanted next, and pass those to search_homes as zip_codes. The ` +
      `numbers are typical of an area, not measured at a home: say so. Do not rank or choose areas by who lives there. For a question about a search's ` +
      `homes together (middle price, dollars per square foot, how many by ZIP code, priced under what is typical there) pass its homes_table: homes then ` +
      `has every home read so far that meets the must-haves, not only those shown. Say it is of the homes read, not of the market. Tables: ${brief}`,
    inputSchema: z.object({
      sql: z.string().min(8).max(4000).describe("One SELECT in DuckDB's SQL. No semicolon-separated statements."),
      homes_table: z.string().regex(/^[0-9a-f]{12}$/).optional().describe("From search_homes: adds that search's homes as the table homes."),
    }),
    outputSchema: z.object({ columns: z.array(z.object({ name: z.string(), type: z.string() })), rows: z.array(z.record(z.string(), z.unknown())),
      more: z.boolean().describe("There were more rows than returned."), homes_asked: z.number().optional().describe("How many homes the table homes has.") }),
    annotations: readOnly,
    _meta: { "openai/toolInvocation/invoking": "Asking the map…", "openai/toolInvocation/invoked": "Map answered" },
  }, async ({ sql, homes_table }) => {
    // The homes are worked out and saved by one process and asked by the other (Homes.saved).
    let saved = homes_table ? await homes.saved(homes_table) : undefined;
    if (homes_table && !saved) return problem("no_such_search",
      "The server has slept since that search. Call search_homes again and pass the new homes_table.");
    try {
      const answer = await places.ask(sql, saved?.name).catch(async (error: unknown) => {
        if (!(error instanceof HomesGone)) throw error;
        saved = await homes.saved(homes_table!); // the homes' process was started again meanwhile, and starts with no file
        return places.ask(sql, saved!.name);
      });
      return { structuredContent: { ...answer, ...(saved ? { homes_asked: saved.homes } : {}) },
        content: [{ type: "text",
        text: `${answer.rows.length} row${answer.rows.length === 1 ? "" : "s"}${answer.more
        ? `, the first ${MOST_ROWS} of more: narrow it or aggregate` : ""}.${saved
        ? ` Asked over the ${words.count(saved.homes, "home")} read so far that fit.` : ""}` }] };
    } catch (error) {
      if (error instanceof BadQuery) return problem(error.why, error.message);
      throw error;
    }
  });
}

// A choice of areas, drawn on a map: the answer to "where should I live", before any home is looked for.
const areaLine = z.object({
  id: z.string(), name: z.string(), figures: z.array(z.string()), good: z.array(z.string()), worth_knowing: z.array(z.string()),
  outside: z.array(z.string())
    .describe("The nearest places to where people live there, in a straight line. Name one or two to say what the area is like, and invent nothing."),
  met: z.array(z.string()), not_met: z.array(z.string()).describe("Asked for, and either not so or not known for the area."),
});
function registerAreas(server: McpServer, places: Places, uri: string) {
  registerAppTool(server, "show_areas", {
    title: "Show areas",
    description: "Use this after find_areas or query_places when someone is choosing where to live, or asked about places and not yet about homes. Draws " +
      "the areas on a map in the chat, with typical figures, what is good and what is worth knowing about each, and a button that lists the homes there. " +
      "Pass what they said they need in a home too, so that button keeps it. Not needed when they only want homes: go on to search_homes. The person can " +
      "already see it, so do not repeat it: say which you would pick and why.",
    inputSchema: z.object({
      areas: z.array(z.string().min(2).max(70)).min(1).max(12).describe("Best first. ZIP codes, ids from the areas table, or a city as 'Austin, TX'."),
      looking_to: z.enum(["rent", "buy"]).optional().describe("Leave out when they have not said."),
      tags: z.array(z.string()).max(8).optional()
        .describe("Labels from the tags table that they asked for, e.g. walkable. Each area says whether it has them."),
      ...sameWants,
    }),
    outputSchema: z.object({ view: z.literal("areas"), areas: z.array(areaLine) }),
    annotations: readOnly,
    _meta: { ui: { resourceUri: uri }, "openai/toolInvocation/invoking": "Drawing the areas…", "openai/toolInvocation/invoked": "Areas shown" },
  }, async ({ areas: wanted, ...asked }) => {
    const known = new Set((await places.rows<{ tag: string }>("/tags")).map((r) => r.tag)), unknown = (asked.tags ?? []).filter((t) => !known.has(t)),
      found = await areasOf(places, wanted);
    asked.tags = asked.tags?.filter((t) => known.has(t));
    if (!found.length) return problem("unknown_area",
      "None of those areas is on the map. Pass ZIP codes from find_areas, ids from the areas table, or a city as 'Austin, TX'.");
    const line = (a: Area) => {
      const checks = words.areaChecks(a, asked);
      return { id: a.zip_code && a.kind === "zip" ? a.zip_code : a.id, name: [words.areaName(a), words.areaPlace(a)].filter(Boolean).join(", "),
        figures: words.figures(a, asked.looking_to).map((f) => f.join(" ")), good: words.nice(a, asked).map(words.tag),
        worth_knowing: words.know(a, asked).map(words.tag),
        outside: words.areaSteps(a).map((s) => `${words.place(s)} ${s.miles} mi`), met: checks.filter((c) => c.result === "met").map((c) => c.text),
          not_met: checks.filter((c) => c.result !== "met").map((c) => c.text) };
    };
    return {
      structuredContent: { view: "areas" as const, areas: found.map(line) }, _meta: { areas: found, tags: asked.tags ?? [] },
      content: [{ type: "text" as const,
        text: `Showing ${words.count(found.length, "area")} on a map. The figures are typical of an area, not measured at a home.${found.length < wanted.length
        ? " Some were not on the map." : ""}${unknown.length ? ` No such label: ${unknown.join(", ")}.` : ""}` }],
    };
  });
}

// `why` is one of a few fixed words, for the log: the text can quote what was asked.
function problem(why: string, text: string) {
  return { isError: true, content: [{ type: "text" as const, text }], _meta: { why } };
}
// A search that names nowhere to look is turned down in words ChatGPT can act on.
const somewhere = <In, Ctx, Out>(answer: (input: In, ctx: Ctx) => Promise<Out>) => async (input: In, ctx: Ctx) => {
  try { return await answer(input, ctx); } catch (error) {
    if (error instanceof NoPlace) return { ...problem(error.why, error.message), _meta: { why: error.why, said: error.said } }; throw error; }
};

// ChatGPT gets one short line per home, with the number the person sees beside it. The homes in full go to the view alone.
const line = z.object({
  number: z.number().describe("The number beside this home on screen."), home_id: z.string(), name: z.string(), price: z.string(), facts: z.string(),
  outside: z.array(z.string())
    .describe("The nearest place of each kind within a mile of the door, in a straight line. Say what makes the place nice with these, and invent nothing. " +
    "Empty when the location is not known."),
  met: z.array(z.string()), missed: z.array(z.string()), not_known: z.array(z.string()),
});
// A comparison gives no numbers: a home keeps the one it has in the list.
const compared = line.omit({ number: true }).extend({
  on_file: z.array(z.string()).describe("What else there is to weigh, from the listing. A fee, a tax or a status that is not here is not known: say so, " +
    "never take it for none."),
});
const lines = (homes: Home[], outside: Record<string, Step[]>) => homes.map((h, i) => {
  const asks = (result: string) => h.criteria.filter((c) => c.result === result).map((c) => (c.detail ? `${c.ask} (${c.detail})` : c.ask));
  return { number: i + 1, home_id: h.home_id, name: words.name(h), price: [words.price(h), h.price_note, words.smallest(h).toLowerCase()].filter(Boolean)
    .join(", "), facts: words.facts(h), outside: (outside[h.home_id] ?? []).map((s) => `${words.place(s)} ${s.miles} mi`), met: asks("met"),
    missed: asks("missed"), not_known: asks("not_known") };
});

export function createServer(homes: Homes, threw?: Parameters<typeof noteThrows>[1], places?: Places): McpServer {
  const server = new McpServer(
    { name: "homes", title: "Doorstep Homes", version: "0.2.0",
    icons: [{ src: `data:image/png;base64,${ICON.toString("base64")}`, mimeType: "image/png", sizes: ["256x256"] }] }, { instructions: INSTRUCTIONS }),
    { uri: WIDGET_URI, html } = widget();
  if (threw) noteThrows(server, threw);

  if (places) registerPlaces(server, places, homes);
  if (places) registerAreas(server, places, WIDGET_URI);

  server.registerTool("search_homes", {
    title: "Search homes",
    description: "Use this when someone wants to find US homes, to buy, to rent, not for sale, or just to know what is there, or changes what they are " +
      "looking for. Returns homes with each requirement marked met, missed or not_known. Shows nothing on screen: follow with show_homes.",
    inputSchema: z.object({
      ...areaShape, ...wantsShape, limit: z.number().int().min(1).max(25).default(12).describe("Homes to return."),
      round: z.number().int().min(1).max(9).default(1)
        .describe("Of a big city a fair sample is read first, and more by itself when little fits; for any and off_market, a few ZIP codes. Pass next_round " +
        "of the last answer only when they want more homes looked through."),
    }),
    outputSchema: z.object({
      homes: z.array(homeKnown).describe("A field that is left out is not known."), total_matches: z.number(), known_matches: z.number()
        .describe("Of these, how many are known to meet every must-have. The listings of the others do not say."), homes_in_area: z.number(),
      if_you_drop: z.array(z.object({ ask: z.string(), homes: z.number() })),
      homes_table: z.string().describe("For query_places: to ask in SQL about all the homes that fit, not only these."),
      ...loadingShape,
    }),
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { "openai/toolInvocation/invoking": "Searching homes…", "openai/toolInvocation/invoked": "Homes searched" },
  }, somewhere(async ({ city, state, zip_code, zip_codes, looking_to, limit, round, ...wants }, ctx) => {
    const asked = await homes.settle(wants); // where an address is, once, for everything below
    if (!city && !zip_code && !zip_codes?.length) return problem("nowhere_named", "Say where: a city, a zip_code, or the zip_codes from find_areas.");
    // Says what is still on its way each time something lands, to hosts that asked to be told.
    const progressToken = ctx.mcpReq._meta?.progressToken;
    let progress = 0;
    const heard = progressToken === undefined ? undefined : ({ still_loading }: { still_loading: string[] }) => {
      const message = still_loading.length ? `Still loading ${still_loading.join(", ")}` : "Everything has been read";
      ctx.mcpReq.notify({ method: "notifications/progress", params: { progressToken, progress: ++progress, message } }).catch(() => undefined);
    };
    const result = await homes.search({ city, state, zip_code, zip_codes, looking_to }, asked, limit, { signal: ctx.mcpReq.signal, heard, round });
    const place = zip_codes?.length ? `ZIP code${zip_codes.length === 1 ? "" : "s"} ${zip_codes.join(", ")}`
      : `${city ? `${city}, ` : ""}${state}${zip_code ? ` ${zip_code}` : ""}`;
    const asked_for = looking_to === "any" ? "on record" : looking_to === "off_market" ? "off the market" : `to ${looking_to}`;
    // A name the map has no city for is most often a neighborhood: saying "no homes" there would be wrong.
    const named = city && !zip_code && !zip_codes?.length ? await homes.placeNamed(city, state) : { kind: "city" as const };
    const unknown = result.homes_in_area === 0 && !named, hood = named?.kind === "neighborhood" ? named.found[0]! : undefined;
    const found = unknown ? `The map has no city called ${city} in ${state}, so nothing can be said about homes there. If it is a neighborhood the map has ` +
      `no name for, ask which city it is in and search that city, or call find_areas around a spot in it and search the ZIP codes it returns. If it is a ` +
      `county, call find_areas with county.`
      : result.homes_in_area === 0 && hood ? `The sites list nothing ${asked_for} in those ZIP codes.`
      : result.homes_in_area === 0 && needsOf(asked).some((n) => n.must_have) && !words.unanswered(result.coverage.sites, result.could_not_read)
      ? `No home ${asked_for} in ${place} fits${result.still_loading.length ? " so far"
        : ""}. The sites were asked only for homes that can fit, so there are more without one of the requirements. Now call show_homes with no home_ids ` +
        `and this search: it gives the person a button for each. Then say which one you would give up first, most often the price, and offer to search ` +
        `without it.`
      : result.homes_in_area === 0
      ? `No homes ${asked_for} found in ${place}${onRecord(looking_to) ? "" : ". Try looking_to any to see every home on record there"}.`
      : result.total_matches === 0
        ? `None of the ${result.homes_in_area} places read in ${place} fit everything${result.still_loading.length ? " so far"
          : ""}. Now call show_homes with no home_ids and this search: the person gets a button for each requirement. if_you_drop lists how many of them ` +
          `fit without each requirement. The sites were asked only for homes that can fit, so there are more without it: search again to see ` +
          `them.${result.if_you_drop.length ? ""
          : " Nothing read fits even with one requirement less, so say which one you would give up first, most often the price, and offer to search without " +
          "it."}`
        : `${words.fitting(result.known_matches, result.total_matches, !result.still_loading.length)}, of the ${words.number(
          result.homes_in_area)} places read in ${place}.${result.known_matches < result.total_matches
          ? " Where one may fit, its listing does not say whether it meets every must-have: never count it as fitting."
          : ""} Returned the best ${result.homes.length}.${result.still_loading.length
          ? " The list on screen goes on counting as homes arrive, so give no number of homes found: say that more are being added."
          : ""} A home with a price range is a whole building: say the price depends on the unit. A not_listed home is not on the market as far as we ` +
          `know.${looking_to === "buy" && result.known_matches < 5 && !result.still_loading.length
          ? " Few fit: end by asking in one short question whether they also want to see homes there that are not for sale (the same search with looking_to " +
          "off_market)." : ""}`;
    // A search near a spot in a city is a search of the ZIP codes around the spot, whichever city each is in.
    const inCity = city && !zip_code && !zip_codes?.length && !onRecord(looking_to); // what is on record goes by ZIP code, and coverage says which
    const around = inCity && asked.near ? await homes.zipsNear(asked) : [];
    const acrossLine = around.length
      ? `Homes near ${asked.near!.label
      ?? asked.near!.address} were looked for in ${city} and in the ZIP codes around it, across the city line too: ${around.join(", ")}.`
      : inCity && asked.near ? `The distance asked takes in more than twelve ZIP codes or none, so only homes in ${city} were looked for: homes outside ` +
        `${city} were not.` : "";
    const text = [acrossLine, hood ? `${hood.name} is a neighborhood of ${hood.city}; its ZIP codes ${hood.zip_codes.slice(0, 12)
      .join(", ")} were searched, so some homes lie just outside it.${hood.outline ? ""
      : " Only its middle is on the map, so these are the ZIP codes within about half a mile of it: say so."}` : "", found,
      result.still_loading.length
        ? `Still loading: ${result.still_loading.join(
        "; ")}. Pass search with marker ${result.marker} to show_homes and the list adds them as they arrive.` : "",
      result.still_loading.length ? `So far ${result.coverage.summary}` : result.coverage.partial
        ? `This is not everything there is, so tell the person: ${result.coverage.summary}` : result.coverage.summary,
      result.could_not_read.length ? `Could not read: ${result.could_not_read.join("; ")}.` : "",
      "Home records: RealEstateDataset.com, CC BY-NC 4.0.",
      asked.nearby?.length ? "Nearby places: © OpenStreetMap contributors, Overture Maps Foundation, and US public data." : ""].filter(Boolean).join(" ");
    return { structuredContent: { ...result, homes: result.homes.map(onlyKnown) },
      _meta: { homes: result.homes, near: spotOf(asked), needs: needsOf(asked), if_you_drop: drops(result.if_you_drop, asked),
      walks: await walks(places, result.homes) }, content: [{ type: "text", text }] };
  }));

  server.registerTool("find_areas", {
    title: "Find areas",
    description: "Use this before search_homes when someone describes where they want to live by what is there, not by a city's name alone: near a public " +
      "high school, several parks, a grocery and a train station close by, within some miles of a place, anywhere in a state. Answers from the map of the " +
      "whole country that ships with the plugin, so it fetches no home and is immediate. Returns ZIP codes that fit, best first, and for each one why. Pass " +
      "their zip_code values as zip_codes to search_homes. It knows where places are and what kind they are, how many students a public school has, each " +
      "ZIP code's school district, and for the ZIP code as a whole its typical home value, rent and property tax, commute, walkability, reported crime, " +
      "flood and other natural risks, and climate (facts). It does not know a school's rating or attendance zone: say so if asked, and never guess. It does " +
      "not search by who lives in an area.",
    inputSchema: z.object({
      state: z.string().length(2).optional().describe("Two-letter state code. Needed unless around is given."),
      city: z.string().min(1).optional().describe("Only ZIP codes of this city. Leave out to look at the whole state."),
      around: z.object({ label: z.string(), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), within_miles: z.number()
        .positive().max(50) }).optional()
        .describe("Only ZIP codes within this distance of a place the person named. May cross state lines."),
      places: z.array(placeAsk).max(6).default([])
        .describe("What must be in the ZIP code or close to it. Every one must hold. Empty: every ZIP code in scope, largest first."),
      facts: z.array(factAsk).max(6).default([])
        .describe("What must be true of the ZIP code as a whole, e.g. rent_usd max 1800, flood_risk max 40. A ZIP code where the fact is not known is left " +
        "out."),
      school_district: z.string().min(2).optional().describe("Words the name of the ZIP code's school district must contain, e.g. 'Eanes'."),
      county: z.string().min(2).optional().describe("Only ZIP codes of this county of the state, e.g. 'Travis' or 'Travis County'."),
      limit: z.number().int().min(1).max(12).default(6).describe("ZIP codes to return. Each is then fetched from the listing sites, so keep it small."),
    }),
    outputSchema: z.object({ areas: z.array(areaFound), zip_codes_fitting: z.number(), zip_codes_looked_at: z.number() }),
    annotations: readOnly,
    _meta: { "openai/toolInvocation/invoking": "Looking at the map…", "openai/toolInvocation/invoked": "Areas found" },
  }, async ({ state, city, county, around, places, facts, school_district, limit }) => {
    if (!state && !around) return problem("nowhere_named", "Say where to look: a state, a city and its state, or around a place.");
    const found = await homes.findAreas({ state, city, county, around }, places, limit, facts, school_district);
    const scope = around ? `within ${around.within_miles} mi of ${around.label}` : city ? `in ${city}, ${state}` : county
      ? `in ${county.replace(/\s+county$/i, "")} County, ${state}` : `in ${state}`;
    const text = found.zip_codes_looked_at === 0 ? `No ZIP codes on file ${scope}. Check the spelling of the city, or look at the whole state.`
      : found.areas.length === 0 ? `None of the ${found.zip_codes_looked_at} ZIP codes ${scope} has all of that. Ask for fewer things, or a larger max_miles.`
      : `${found.zip_codes_fitting} of the ${found.zip_codes_looked_at} ZIP codes ${scope} fit; these are the ${found.areas.length} closest fits: ` +
        `${found.areas.map((a) => `${a.zip_code} (${a.city}, ${a.state})`)
          .join(", ")}. If they want homes now, call search_homes with zip_codes and the same nearby asks; ` +
        `if they are choosing where to live, call show_areas. Places: US Department of Education, Census Bureau, © OpenStreetMap contributors, Overture ` +
          `Maps Foundation.`;
    return { structuredContent: found, content: [{ type: "text", text }] };
  });

  server.registerTool("get_home", {
    title: "Get one home",
    description: "Use this when someone asks about one home from the results. For two or more, or to choose between them, use compare_homes instead. " +
      "Returns every fact on file, its source and the date it was read.",
    inputSchema: z.object({ home_id: z.string(), search: from }),
    outputSchema: z.object({ home: homeKnown.describe("A field that is left out is not known.") }),
    annotations: { ...readOnly, openWorldHint: true }, // a home forgotten since is read from the listing sites again
    _meta: { "openai/toolInvocation/invoking": "Opening the home…", "openai/toolInvocation/invoked": "Home opened" },
  }, somewhere(async ({ home_id, search }, ctx) => {
    const [found] = await homes.recall([home_id], {}, search, ctx.mcpReq.signal);
    if (!found) return problem("not_on_file", `No home with id ${home_id} on file. ${NOT_ON_FILE}`);
    return { structuredContent: { home: onlyKnown(found) },
      content: [{ type: "text", text: `${found.address ?? "Address not known"}, from ${found.source}, read ${found.as_of}.${words.costs(found)
      ? ` ${words.costs(found)}.` : ""}${words.letting(found) ? ` ${words.letting(found)}.` : ""}${words.sale(found)
      ? ` On its own page: ${words.sale(found)}.` : ""}` }] };
  }));

  server.registerTool("work_out_costs", {
    title: "Work out the money",
    description: "Use this when someone buying talks about money beyond the asking price: a monthly budget, the cash they have, a kind of loan, what they " +
      "can afford, a home to let out or to live in with tenants, or renting against buying. With homes, it works out each. With a place and a budget, it " +
      "finds the highest price they can pay: pass that to search_homes as max_price_usd. Never do these sums yourself. Say the rate, the share paid down, " +
      "what was assumed and what is not known.",
    inputSchema: z.object(moneyShape), outputSchema: moneyAnswer,
    annotations: { ...readOnly, openWorldHint: true }, // a home forgotten since is read from the listing sites again
    _meta: { "openai/toolInvocation/invoking": "Working out the money…", "openai/toolInvocation/invoked": "Money worked out" },
  }, somewhere(async (ask, ctx) => {
    const { home_ids, search, zip_codes, city, state, price_usd: price } = ask;
    try {
      let answer, left = 0;
      if (home_ids) {
        const found = (await homes.recall(home_ids, {}, search, ctx.mcpReq.signal))
          .filter((h) => h.status === "for_sale" && h.price_usd !== null && !h.price_note);
        left = home_ids.length - found.length;
        if (!found.length) return problem("not_on_file", `None of those homes is on file with an asking price. ${NOT_ON_FILE}`);
        const zips = [...new Set(found.map((h) => h.zip_code ?? ""))],
          locals = new Map(await Promise.all(zips.map(async (zip) => [zip, await homes.local(zip ? [zip] : [])] as const)));
        answer = workOut(found.map(
          (home) => ({ home, price: home.price_usd!, bedrooms: home.bedrooms, units: home.property_type === "multi-family", dues: ["condo", "townhouse"]
          .includes(home.property_type ?? ""), local: locals.get(home.zip_code ?? "")! })), ask);
      } else {
        if (!zip_codes?.length && !(city && state)) return problem(
          "nowhere_named", "Say where: zip_codes, or a city and its state. Tax and insurance depend on it.");
        // A neighborhood's name does for a city's, as in search_homes; one name in several cities does not.
        const named = city && state && !zip_codes?.length ? await homes.placeNamed(city, state) : undefined, hood = named?.kind === "neighborhood"
          && named.found.length === 1 ? named.found[0]!.zip_codes : null;
        const local = await homes.local(zip_codes?.length ? zip_codes : hood, city, state);
        if (!local.zips) return problem("unknown_place", "The map has no figures for that place. Check the spelling, or pass a ZIP code.");
        answer = price === undefined ? workOutHighest(local, ask) : workOut([{ price, bedrooms: ask.bedrooms ?? null, local }], ask);
      }
      return { structuredContent: answer,
        content: [{ type: "text",
        text: `${sumsSaid(answer, ask)}${left ? ` ${words.count(left, "home was", "homes were")} left out: not for sale, not on file, or no sure asking price.`
        : ""}` }] };
    } catch (error) { if (error instanceof NoSum) return problem("no_sum", error.message); throw error; }
  }));

  registerAppTool(server, "show_homes", {
    title: "Show homes",
    description: "Use this after search_homes, once you have chosen which homes to show. Draws a list with a map in the chat. Pass the same requirements as " +
      "the search so each home shows how it did, and search always: without it the list stops at the homes you name. When nothing fits, call it with no " +
      "home_ids: it then shows which requirement rules out the most homes. The person can already see the list, so do not repeat it in text; refer to homes " +
      "by the numbers returned.",
    inputSchema: z.object({
      ...sameWants, home_ids: z.array(z.string()).max(12).default([])
        .describe("home_id values from search_homes, best first. Empty only when the search found nothing."),
      search: z.object({ ...sameArea, marker: z.number() })
        .describe("The area and looking_to of the search, exactly as you passed them to search_homes, and the marker it returned. The list goes on adding " +
        "homes with it."),
    }),
    outputSchema: z.object({ view: z.literal("list"), homes: z.array(line) }),
    annotations: { ...readOnly, openWorldHint: true }, // with no home_ids it searches, and a search reads the listing sites
    _meta: { ui: { resourceUri: WIDGET_URI }, "openai/toolInvocation/invoking": "Drawing the list…", "openai/toolInvocation/invoked": "Homes shown" },
  }, somewhere(async ({ home_ids, search, ...wants }, ctx) => {
    const asked = await homes.settle(wants);
    const { marker: _, ...where } = search;
    const fresh = !home_ids.length ? await homes.search(where, asked, 12, { signal: ctx.mcpReq.signal }) : null;
    const found = fresh?.homes ?? await homes.recall(home_ids, asked, where, ctx.mcpReq.signal);
    if (!found.length && !fresh) return problem("not_on_file", `Those homes are not on file. ${NOT_ON_FILE}`);
    const extra = { ...await beside(places, found), near: spotOf(asked) }, missing = Math.max(0, home_ids.length - found.length);
    return {
      structuredContent: { view: "list" as const, homes: lines(found, extra.walks) },
      _meta: { homes: found, ...extra, needs: needsOf(asked), box: await boxOf(homes, where), if_you_drop: drops(fresh?.if_you_drop ?? [], asked) },
      content: [{ type: "text" as const, text: found.length
        ? `Showing ${words.count(
        found.length, "home")}, the best and not every one that fits: never say that this many were found. The card counts all that fit, and goes on ` +
        `counting while homes arrive. To compare some of them, call compare_homes with their ids. ${words.unpriced(found)}${missing
        ? ` ${words.count(missing, "id was", "ids were")} not on file: no longer listed, or not from this search.` : ""}`
        : "The person now sees that nothing fits, and what giving up each requirement would allow." }],
    };
  }));

  registerAppTool(server, "compare_homes", {
    title: "Compare homes",
    description: "Use this whenever someone asks to compare homes you have already found, or is choosing between 2 to 4 of them, as in 'compare the first " +
      "and third': the numbers are those on screen, so take the home_ids from the last show_homes or from what the view says is on screen. Do not search " +
      "again and do not look on the web first: everything on file is in this answer. Draws them side by side on the person's own requirements, what differs " +
      "first. Pass the same requirements as the search. The person can already see the table, so do not repeat it: say which one you would pick and why.",
    inputSchema: z.object({ home_ids: homeIds(2, 4), search: from, ...sameWants }),
    outputSchema: z.object({ view: z.literal("compare"), homes: z.array(compared) }),
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { ui: { resourceUri: WIDGET_URI }, "openai/toolInvocation/invoking": "Comparing homes…", "openai/toolInvocation/invoked": "Homes compared" },
  }, somewhere(async ({ home_ids, search, ...wants }, ctx) => {
    const asked = await homes.settle(wants), found = await homes.recall(home_ids, asked, search, ctx.mcpReq.signal, 2);
    if (found.length < 2) return problem("not_on_file", `Fewer than two of those homes are on file. ${NOT_ON_FILE}`);
    const extra = { ...await beside(places, found), near: spotOf(asked) };
    return { structuredContent: { view: "compare" as const, homes: lines(found, extra.walks)
      .map(({ number: _, ...rest }, i) => ({ ...rest, on_file: words.onFile(found[i]!) })) },
      _meta: { homes: found, ...extra },
      content: [{ type: "text" as const,
      text: `Comparing ${found.length} homes. On screen they are lettered in this order: ${found.map((h, i) => `${words.letter(i)} is ${words.name(h)}`)
      .join(", ")}. A number still means the home in the list.` }] };
  }));

  // The rest is for the view, not for the model.
  registerAppTool(server, "home_details", {
    title: "Homes in full",
    description: "Used by the list on screen for everything on file about a home, with the nearest place of every kind.",
    inputSchema: z.object({ home_ids: homeIds(1, 12), search: from, ...sameWants }),
    outputSchema: z.object({ found: z.number() }),
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { ui: { visibility: ["app"] } }, // it draws nothing itself, so it names no page
  }, somewhere(async ({ home_ids, search, ...asked }, ctx) => {
    const found = await homes.recall(home_ids, asked, search, ctx.mcpReq.signal);
    return { structuredContent: { found: found.length }, _meta: { homes: found, told: await homes.told(found), ...(await beside(places, found)) },
      content: [{ type: "text", text: `${found.length} homes.` }] };
  }));

  registerAppTool(server, "map_places", {
    title: "Places on the map",
    description: "Used by the map on screen for the schools, stations, parks and shops inside its edges.",
    inputSchema: z.object({ box, kinds: z.array(placeAsk.shape.kind).max(12), nearby: wantsShape.nearby, called: z.string().min(2).max(80).optional()
      .describe("In place of kinds: words the place's name holds.") }),
    outputSchema: z.object({ found: z.number() }),
    annotations: readOnly,
    _meta: { ui: { visibility: ["app"] } }, // it draws nothing itself, so it names no page
  }, async ({ box, kinds, nearby, called }) => {
    const found = !places ? [] : called ? await placesCalled(places, box, called) : kinds.length ? await placesIn(places, box, kinds, nearby) : [];
    return { structuredContent: { found: found.length }, _meta: { places: found }, content: [{ type: "text", text: `${found.length} places.` }] };
  });

  registerAppTool(server, "homes_on_map", {
    title: "Every home on the map",
    description: "Used by the map on screen for every home that fits, also those that are not on the list.",
    inputSchema: z.object({ ...sameWants, search: z.object(sameArea), shown: z.array(z.string()).max(400) }),
    outputSchema: z.object({ total: z.number() }),
    annotations: { ...readOnly, openWorldHint: true }, // an address to be near is looked up at the Census Bureau
    _meta: { ui: { visibility: ["app"] } }, // it draws nothing itself, so it names no page
  }, somewhere(async ({ search, shown, ...asked }) => {
    const found = await homes.onMap(search, asked, shown);
    return { structuredContent: { total: found.total }, _meta: { on_map: found },
      content: [{ type: "text", text: `${words.count(found.total, "home")} fit.` }] };
  }));

  // It is answered at the next landing, however long that takes, so the list
  // asks again as soon as it has an answer and never polls.
  registerAppTool(server, "homes_updates", {
    title: "Homes that arrived since",
    description: "Used by the list on screen to add homes as they load.",
    inputSchema: z.object({
      ...sameWants, search: z.object({ ...sameArea, marker: z.number() }),
      shown: z.record(z.string(), z.string()).describe("home_id to version, for every home on screen."), limit: z.number().int().min(1).max(MOST_LISTED)
        .default(12), round: z.number().int().min(1).max(9).default(1),
    }),
    outputSchema: z.object({ homes: z.array(home), order: z.array(z.string()), replaced: z.record(z.string(), z.string()), total_matches: z.number(),
      known_matches: z.number(), done: z.boolean(), ...loadingShape }),
    annotations: { ...readOnly, openWorldHint: true },
    _meta: { ui: { visibility: ["app"] } }, // it draws nothing itself, so it names no page
  }, somewhere(async ({ search: { marker, ...where }, shown, limit, round, ...asked }, ctx) => {
    const update = await homes.updates(where, asked, limit, marker, shown, { signal: ctx.mcpReq.signal, round });
    return { structuredContent: update, _meta: await beside(places, update.homes),
      content: [{ type: "text", text: `${update.homes.length} homes are new or changed.` }] };
  }));

  const page = (uri: string) => ({
    contents: [{
      uri, mimeType: RESOURCE_MIME_TYPE, text: html,
      _meta: {
        ui: { prefersBorder: true, ...DISPLAY, csp: { connectDomains: [STREETS], resourceDomains: [STREETS, ...PHOTO_DOMAINS] },
          ...(process.env.PUBLIC_HOST ? { domain: `https://${process.env.PUBLIC_HOST}` } : {}) },
        "openai/widgetDescription": "Areas on a map with what each is like and a button for the homes there, or a numbered list of homes with a map, each " +
          "requirement marked met, missed or not known. In full screen, the map beside the list or one home. The person can already see all of it.",
        "openai/ui": DISPLAY,
      },
    }],
  });
  registerAppResource(server, "Homes", WIDGET_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => page(WIDGET_URI));
  // A chat from before the last change still asks for the address it was given then. It gets today's page.
  server.registerResource("Homes, earlier addresses", new ResourceTemplate("ui://homes/{page}", { list: undefined }), { mimeType: RESOURCE_MIME_TYPE },
    async (uri) => page(uri.href));

  return server;
}

// It starts as a card in the chat. ChatGPT read this under a name of its own before the standard had one.
const DISPLAY = { availableDisplayModes: ["inline" as const, "fullscreen" as const], preferredDisplayMode: "inline" as const };
// The streets under the map.
const STREETS = "https://tiles.openfreemap.org";
// Where each site in db/sources/ keeps its photos. ChatGPT blocks images from anywhere else.
const PHOTO_DOMAINS = ["https://cdn.apartmentlist.com", "https://images.rentable.co", "https://images-listings.coldwellbanker.com",
  "https://xomesearch.propertiescdn.com", "https://xomeauction.propertiescdn.com", "https://fsbo.com"];
