// What ChatGPT relies on: the tools, the page they draw and the package that names them. Asks the server in this folder, or
// with MCP_URL a running one, which is how CI checks a deploy: the page it serves must be the one built from this commit.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, expect, test } from "vitest";
import { PAGES } from "../src/pages.js";
import { Places } from "../src/query.js";
import { createServer } from "../src/server.js";
import { database, Homes } from "./database.js";
import { connect } from "./follow.mjs";

const PLUGIN = "../plugins/homes";
type Tool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];
const ui = (tool: Tool) => tool._meta?.ui as { resourceUri?: string; visibility?: string[] } | undefined;

let client: Client, tools: Tool[];
beforeAll(async () => {
  if (process.env.MCP_URL) client = await connect();
  else {
    const [near, far] = InMemoryTransport.createLinkedPair();
    await createServer(new Homes(await database(true)), undefined, await Places.open("..")).connect(far);
    client = new Client({ name: "contract", version: "0" });
    await client.connect(near);
  }
  ({ tools } = await client.listTools());
}, 120_000); // a deployed server may be asleep
afterAll(() => client.close());

test("every tool says what it is, takes and gives described objects, and declares all three hints", () => {
  expect(tools.length).toBeGreaterThan(0);
  for (const tool of tools) {
    expect(tool, tool.name).toMatchObject({
      name: expect.stringMatching(/^[a-z][a-z_]{2,63}$/), title: expect.stringMatching(/\S/), description: expect.stringMatching(/^Use/),
      inputSchema: { type: "object" }, outputSchema: { type: "object" },
      annotations: { readOnlyHint: expect.any(Boolean), destructiveHint: expect.any(Boolean), openWorldHint: expect.any(Boolean) },
    });
    for (const visible of ui(tool)?.visibility ?? []) expect(["model", "app"], tool.name).toContain(visible);
  }
});

test("a dog or a cat asks for pets_allowed, with the animal as a nice to have; a rate is looked up only by who can", () => {
  // The golden prompts held by a model (docs/evaluation/prompts-by-claude.md): four of nine misses were a dog sent to dogs_allowed alone,
  // which a listing meets only when it names the animal, and the model said the rate's two sentences disagreed.
  const said = (tool: string, at: string[]) => at.reduce((o: any, key) => o?.[key], tools.find((t) => t.name === tool)!.inputSchema as any)?.description as string;
  const features = said("search_homes", ["properties", "must_have", "properties", "features"]);
  expect(features).toMatch(/A dog or a cat is pets_allowed here, and dogs_allowed or cats_allowed in nice_to_have/);
  expect(said("work_out_costs", ["properties", "rate_percent"])).toMatch(/this week's 30-year average, and say so, only if you can look it up/);
});

test("what ChatGPT reads about the tools before anybody asks anything stays short", () => {
  const read = tools.filter((tool) => !ui(tool)?.visibility || ui(tool)!.visibility!.includes("model")).map((tool) => tool.description!.length + JSON.stringify(tool.inputSchema).length);
  // 40,000 until homes for sale could be asked for by HOA fee, garage size and stories, and by four more features (2026-12-23)
  expect(read.reduce((a, b) => a + b)).toBeLessThan(42_000);
});

test("a tool that takes the search again turns down a word search_homes does not know, and names the ones it does", async () => {
  const answer = await client.callTool({ name: "compare_homes", arguments: { home_ids: ["a:1", "a:2"], must_have: { features: ["swimming_pol"] } } });
  expect([answer.isError, JSON.stringify(answer.content)]).toEqual([true, expect.stringContaining("in_unit_laundry")]);
});

test("every page a tool draws is served, is one self-contained file, and loads only from named https sites", async () => {
  const pages = new Set(tools.flatMap((tool) => ui(tool)?.resourceUri ?? []));
  const { resources } = await client.listResources();
  expect(resources.map((r) => r.uri).sort()).toEqual([...pages].sort());
  for (const uri of pages) {
    const page = (await client.readResource({ uri })).contents[0] as { mimeType?: string; text: string; _meta?: { ui?: { csp?: Record<string, string[]> } } };
    expect(page.mimeType).toBe("text/html;profile=mcp-app");
    expect(page.text === readFileSync("dist/widget.html", "utf8"), "the page served is the page this commit builds").toBe(true);
    expect(page.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    for (const site of Object.values(page._meta?.ui?.csp ?? {}).flat()) expect(site).toMatch(/^https:\/\/[a-z0-9.-]+$/);
  }
});

// ChatGPT shows no picture from a site the page does not name. The saved pages have a photo from each place a home's own page keeps them.
test("the photos on the listing sites' own pages are ones the view may load", async () => {
  const { contents } = await client.readResource({ uri: tools.flatMap((tool) => ui(tool)?.resourceUri ?? [])[0]! });
  const may = (contents[0]!._meta as { ui: { csp: { resourceDomains: string[] } } }).ui.csp.resourceDomains;
  const hosts = readdirSync("test/pages").flatMap((file) => [...readFileSync(`test/pages/${file}`, "utf8").matchAll(/(https:\/\/[a-z0-9.-]+)\/[^"\\\s]*(?:\.jpe?g|photos\?)/g)].map(([, host]) => host!));
  expect(hosts.length).toBeGreaterThan(3);
  expect(hosts.filter((host) => !may.includes(host))).toEqual([]);
});

test("the start of the instructions, which ChatGPT weighs most, says the order of the tools and what not to claim", () => {
  const start = client.getInstructions()!.slice(0, 512);
  for (const said of ["search_homes", "find_areas", "show_areas", "show_homes", "not_known", "search again with all of it."]) expect(start).toContain(said);
});

test("a question about places is answered from the map of the country", async () => {
  const answer = await client.callTool({ name: "find_areas", arguments: { state: "RI", places: [{ kind: "train_station", max_miles: 1 }] } });
  expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();
  expect((answer.structuredContent as { areas: unknown[] }).areas.length).toBeGreaterThan(0);
});

// The limits are those of developers.openai.com/plugins/deploy/submission.
test("the package fits the directory's limits, and everything it names exists", () => {
  const { name, version, description, skills, mcpServers, interface: listing } = JSON.parse(readFileSync(`${PLUGIN}/.codex-plugin/plugin.json`, "utf8"));
  expect(name).toMatch(/^[a-zA-Z0-9][\w-]{0,63}$/);
  expect(version).toMatch(/^\d+\.\d+\.\d+/);
  expect(description).toMatch(/\S/);
  for (const [field, most] of Object.entries({ displayName: 30, shortDescription: 30, developerName: 80, longDescription: 4000 })) {
    expect(listing[field], field).toMatch(/\S/);
    expect(listing[field].length, `${field} is at most ${most} characters`).toBeLessThanOrEqual(most);
  }
  expect(new Set(listing.defaultPrompt).size).toBe(listing.defaultPrompt.length);
  expect(listing.defaultPrompt.length).toBeLessThanOrEqual(3);
  for (const prompt of listing.defaultPrompt) expect(prompt).toMatch(/^[^@]{1,128}$/);
  expect(listing.brandColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
  for (const path of [skills, mcpServers, listing.composerIcon, listing.logo, listing.logoDark]) expect(existsSync(`${PLUGIN}/${path}`), path).toBe(true);
  for (const link of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) expect(listing[link], link).toMatch(/^https:\/\//);
  expect(Object.keys(JSON.parse(readFileSync(`${PLUGIN}/${mcpServers}`, "utf8")).mcpServers)).toContain(name);
});

test("the portable layout and the older one name the same plugin and the same server", () => {
  const read = (file: string) => JSON.parse(readFileSync(`${PLUGIN}/${file}`, "utf8")), { $schema, ...portable } = read("plugin.json"), server = read("mcp.json").mcpServers.homes;
  expect($schema).toMatch(/^https:/);
  expect(read(".codex-plugin/plugin.json")).toMatchObject(portable);
  expect([server.type, server.url]).toEqual(["streamable-http", read(".mcp.json").mcpServers.homes.url]);
});

// The layout of github.com/openai/plugins: a list at the top of the repository leads to the package.
test("the marketplace at the top of the repository lists the package by its own name", () => {
  const { name, interface: shown, plugins } = JSON.parse(readFileSync("../.agents/plugins/marketplace.json", "utf8"));
  expect(name).toMatch(/^[a-z][a-z0-9-]*$/);
  const listing = JSON.parse(readFileSync(`${PLUGIN}/.codex-plugin/plugin.json`, "utf8"));
  expect(shown.displayName).toBe(listing.interface.displayName);
  expect(plugins).toEqual([{ name: listing.name, source: { source: "local", path: "./plugins/homes" }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: listing.interface.category }]);
});

// ChatGPT's form starts on OAuth, which this server does not have; the README did not say so until 2026-12-25.
test("whoever is told how to add the server is told to choose no authentication, and its right address", () => {
  const url = JSON.parse(readFileSync(`${PLUGIN}/mcp.json`, "utf8")).mcpServers.homes.url;
  for (const page of ["../README.md", "../docs/evaluation/in-chatgpt.md"]) {
    const steps = readFileSync(page, "utf8");
    expect(steps, page).toContain("No authentication");
    expect(steps, page).toContain(url);
  }
  expect(PAGES["/"]).toContain("No authentication");
});

test("each skill has a name and a description, and names only tools ChatGPT can call", () => {
  const callable = tools.filter((tool) => ui(tool)?.visibility?.includes("model") ?? true).map((tool) => tool.name);
  for (const folder of readdirSync(`${PLUGIN}/skills`)) {
    const skill = readFileSync(`${PLUGIN}/skills/${folder}/SKILL.md`, "utf8");
    expect(skill).toMatch(new RegExp(`^---\\nname: ${folder}\\ndescription: .{1,1024}\\n`));
    const beside = [...skill.matchAll(/\]\((references\/[\w-]+\.md)\)/g)].map(([, file]) => readFileSync(`${PLUGIN}/skills/${folder}/${file}`, "utf8"));
    for (const [, named] of [skill, ...beside].join("\n").matchAll(/`homes:(\w+)`/g)) expect(callable).toContain(named);
    const about = readFileSync(`${PLUGIN}/skills/${folder}/agents/openai.yaml`, "utf8");
    for (const [, icon] of about.matchAll(/icon_\w+: "(.+)"/g)) expect(existsSync(`${PLUGIN}/skills/${folder}/${icon}`), icon).toBe(true);
    expect(about).toContain(`url: "${JSON.parse(readFileSync(`${PLUGIN}/mcp.json`, "utf8")).mcpServers.homes.url}"`);
  }
});
