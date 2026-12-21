# Design doc: US home search plugin for ChatGPT

Author: alok · Drafted 2026-12-21 · Due 2026-12-27 · Status: draft for decision

Brief: "Build a ChatGPT plugin that lets you find homes with any criteria the user needs. It doesn't need to be homes for sale, but the search results should be US homes that fit the user's search criteria. We're particularly interested in the experience of using it through ChatGPT."

How to read this doc:
- Platform claims cite the research notes in `/mnt/project-files/research/`. `BP` = `openai-business-plugins.md`, `RA` = `plugin-docs/rules-part-a.md`, `RB` = `plugin-docs/rules-part-b.md`, and `pages/x.md` = the per-page notes. Each rule number points to the original developers.openai.com page.
- **(inferred)** marks my own reading. It is not stated in a source.
- Working name is **HomeFit** (placeholder). The guidelines forbid generic single words and the suffixes "Plugin" or "MCP" (RB §2.8).

---

## 1. Goal, user, jobs to be done

**Goal.** Someone describes the home they want in plain language, including fuzzy criteria. Within one or two turns they see real US homes that fit, learn why each one fits, and keep refining in conversation without retyping. They can compare a shortlist and look at it on a map.

**User.** A US adult who is renting, buying, or just exploring. They are not an agent. OpenAI's own "Real Estate Agent" plugin serves agents (BP §4), so this one serves the person looking for a home.

**Jobs to be done** (inferred from BP §4–5 and `pages/extra-blog-what-makes-a-great-chatgpt-app.md`):

| Job | Example ask | What "done" looks like |
|---|---|---|
| Rent | "2-bed under $2,400 in Austin, near a park, allows a dog" | Active rentals with price, a match explanation and a source link |
| Buy | "3/2 single-family under $500k, built after 1990, garage, near Denver" | Active sale listings, plus the area's price context |
| Explore / "homes like X" | "Homes like 1234 Elm St but bigger lot", "what do 4-bed homes in 19128 look like" | Property records (not necessarily for sale) with their attributes and assessed values |
| Decide | "Compare the 2nd and 4th", "which has the lowest cost per sq ft?" | A side-by-side table, with the model reasoning over structured data |
| Understand the area | "What's around this one? Schools? Typical rent here?" | Neutral, sourced facts: schools nearby, amenities, ACS and HUD rent and value context |

**Why ChatGPT and not a portal.** Each point uses the platform rules it cites.
1. **Turns fuzzy goals into structured criteria, and shows them.** The search echoes `criteria` back so the model and widget can show "here's what I searched." This is the Realtor.com and Redfin pattern (BP §4).
2. **Explains each match.** Every result carries `met` / `unmet` / `unknown` criteria. The model can say "matches 5 of 6. The yard is unknown in the records" instead of hiding misses. Portals' checkbox filters can't do this (inferred).
3. **Refines without retyping.** The server stores each search under a `search_id`, and follow-ups like "cheaper" or "drop the garage" become a patch to it (BP §5 suggestion 2; RA #29).
4. **Uses each display mode for its job.** An inline list or carousel for the top matches. Fullscreen for map plus list, which OpenAI names for "interactive map with pins" and "real estate listings" (`pages/concepts-ui-guidelines.md`, RA #45–48). An inline card for a comparison.
5. **Is honest about data.** It shows each result's source and freshness, and whether the price is a list price, a rent or an assessment. The prior attempt proved this distinction matters (§2.3).

**Non-goals for v1.** Mortgage or financial advice, tour booking, agent lead-gen, accounts or saved searches (no auth: "Read-only, anonymous MCP servers are fine", RA #60), MLS/IDX data, and scraping any portal (§2).

---

## 2. Data sources

### 2.1 The hard constraint
"Developers must not scrape sites or integrate third-party APIs without authorization. Unofficial connectors are not approved." (`pages/plugin-guidelines.md` §3.5; RB §3.11). So Zillow, Redfin, Realtor.com and Apartments.com are out: no scraping and no pass-through. Their ChatGPT apps run on MLS/IDX agreements we don't have (BP §4). Every source below is public-sector open data, an open-licensed dataset, or a keyed API we sign up for.

### 2.2 Candidates

| Source | What it gives | Access and terms (checked 2026-12-21) | Role |
|---|---|---|---|
| **RentCast API** `/listings/sale`, `/listings/rental/long-term`, `/properties` | Active sale and rental listings and property records, filterable by city, state, ZIP or a circular area. Listing history and agent contact. **No photo fields seen.** | API key on the server only. **Free Developer plan = 50 requests/month**, with an overage fee on paid plans ([pricing](https://developers.rentcast.io/reference/billing-and-pricing), [listings](https://developers.rentcast.io/reference/property-listings)). Display and caching terms **not found in the docs: must read rentcast.io terms** | **v1** active listings, cached |
| **Philadelphia OPA** (CARTO SQL API / bulk CSV) | Every parcel: beds, baths, livable area, year built, garage, central air, market value, coordinates | Open data, no key ([OpenDataPhilly](https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/)). **Proven by the prior attempt** | **v1** deep-coverage metro, "explore" mode |
| **USA Structures** (FEMA/ORNL, ArcGIS FeatureServer) | Nationwide addressed residential buildings: footprint, single- vs multi-family, lat/lon | Public, no key. **Proven by the prior attempt** | **v1** nationwide fallback ("homes like X" anywhere, thin attributes) |
| **Overture Maps** places, addresses, buildings (GeoParquet on S3) | Amenities (grocery, parks, transit, hospitals), building footprints, addresses | Buildings ODbL; places mostly CDLA-Permissive-2.0 (Foursquare part Apache-2.0 with a NOTICE); addresses carry per-source licenses. Attribution "© OpenStreetMap contributors, Overture Maps Foundation" ([attribution](https://docs.overturemaps.org/attribution)) | **v1** amenities and geocoding named places. Replaces Overpass (no rate-limit risk; read straight from DuckDB) |
| **Census ACS 5-year** (API) | Tract and ZIP median gross rent, median home value, tenure | Public API; a key is recommended for volume ([ACS 5-yr](https://cdn.www.census.gov/data/developers/data-sets/acs-5year.html)) | **v1** area context: **housing variables only** (§5.5) |
| **HUD Fair Market Rents** (HUD USER API) | FMR by bedroom count for each county or metro | Free token ([HUD FMR](https://www.huduser.gov/portal/datasets/fmr.html)) | **v1** "is this rent typical?" |
| **NCES EDGE public school locations 2024-25** | School name, level, coordinates | Public ([data.gov](https://catalog.data.gov/dataset/public-school-locations-2024-25)) | **v1** "schools within 1 mi" (names and distance only, **no ratings**) |
| **OpenFreeMap** vector tiles | Basemap for the widget | Free, no key, no view limits, attribution required; styles at `https://tiles.openfreemap.org/styles/liberty` ([quick start](https://openfreemap.org/quick_start/)) | **v1** map. Not `tile.openstreetmap.org`, whose policy forbids heavy or app use without conditions ([OSMF tile policy](https://operations.osmfoundation.org/policies/tiles/)) |
| Other county assessor open-data portals (e.g. Cook County, King County) | Same shape as OPA | Open data. Each portal's terms checked one at a time | **Stretch**: add metros |
| Routing (self-hosted OSRM or Valhalla on OSM extracts) | Real drive or transit commute times | ODbL data; self-hosted, so no third-party rate limits | **Stretch**. v1 uses straight-line distance labelled as such |
| Listing photos | Carousel images | **No licensed source identified.** RentCast returns none | **Open question Q4** |

### 2.3 What the prior attempt already proved (`/home/claude/greybeam-founding-takehome`)
- All three providers return real data through filtered HTTPS requests: OPA CARTO SQL (`properties.py`), USA Structures `FeatureServer/0/query` (`structures.py`), and RentCast `/v1/properties` (`rentcast.py`).
- Useful domain facts:
  - OPA reports only whole bathrooms.
  - OPA category 1 includes standalone garages, so it needs a `building_style` allowlist.
  - Footprint is not living area.
  - An assessment is not an asking price.
  - Multi-family measurements describe the whole building.
  - RentCast does not filter on amenities or assessment, so pages come back sparse.
  - The feature predicates are garage, central air, fireplace, single story and off-street parking.
- Already chosen there: drop owner names (`rentcast.py` docstring), and show coverage notes instead of failing silently.

### 2.4 Recommendation
- **v1:**
  - RentCast listings, cached, for 3 demo metros.
  - Philadelphia OPA for deep "explore."
  - USA Structures as the national fallback.
  - Overture places, ACS, HUD FMR and NCES for context.
  - OpenFreeMap for maps.
- **Stretch:** two more assessor metros, self-hosted routing, and photos if Q4 resolves.
- **Budget:** 50 RentCast calls a month can't serve live traffic. v1 **prewarms** listings for the demo metros into DuckDB and serves from that snapshot, showing `as_of` on every result. A cache miss outside the snapshot falls back to records (OPA or Structures) with a note (Q1).

---

## 3. Architecture

### 3.1 Shape
- A **TypeScript MCP server** exposes the tools and the widget resource over Streamable HTTP at `/mcp`. It does validation (zod), shapes tool results and does nothing else.
- All data work happens in **one DuckDB 2.0 process running QuackAPI**:
  - ingestion is SQL that lands raw responses, then parses them;
  - search is SQL;
  - routes are `CREATE ROUTE`.
- This follows duckstack's rules: SQL-first, land raw then parse, no Python in the data path (`/home/claude/duckstack/skills/crawl/SKILL.md`, `skills/duck/SKILL.md`).

```mermaid
flowchart LR
  U[User in ChatGPT] --> C[ChatGPT model]
  C -- tools/call --> M["TS MCP server<br/>@modelcontextprotocol/sdk + ext-apps<br/>https://HOST/mcp"]
  C -. renders .-> W["Widget iframe ui://homefit/v1.html<br/>mcp-endpoint-hash.web-sandbox.oaiusercontent.com"]
  W -- "ui/* bridge: tools/call, ui/message, ui/update-model-context" --> C
  W -- tiles --> T[tiles.openfreemap.org]
  M -- "HTTP 127.0.0.1:8000 (loopback only)" --> Q["DuckDB 2.0 + QuackAPI routes<br/>/homes /homes/:id /homes/compare /areas/:zip /coverage"]
  subgraph DuckDB process
    Q --> S[(homes, listings_snapshot, parcels,<br/>structures, area_context, searches)]
    I["ingest/*.sql via cronjob<br/>read_json / read_text(curl |) / read_parquet"] --> R[(raw_fetch: url, fetched_at, status, body)]
    R --> P[parse views to typed tables] --> S
  end
  I --> X1[RentCast API]
  I --> X2[OPA CARTO / CSV]
  I --> X3[USA Structures FeatureServer]
  I --> X4[Overture S3 GeoParquet]
  I --> X5[Census ACS, HUD FMR, NCES]
```

### 3.2 Components
- **MCP server (`server/`, Node 20+).**
  - Library: `McpServer` from `@modelcontextprotocol/sdk` plus `zod` (RA #15). The UI resource is registered with `registerAppResource` / `RESOURCE_MIME_TYPE` from `@modelcontextprotocol/ext-apps/server` (`pages/build-chatgpt-ui.md`).
  - **Version caveat:** ext-apps 2.x requires the *split* SDK (`@modelcontextprotocol/server@^2`, `client@^2`, `node@^2`, `zod@^4.2`) and can't be mixed with `@modelcontextprotocol/sdk` 1.x. The `ui/*` wire protocol is the same in both ([migrate-to-v2](https://apps.extensions.modelcontextprotocol.io/api/documents/migrate-to-v2.html)). OpenAI's samples use `@modelcontextprotocol/sdk`. **Default: ext-apps 1.x + sdk 1.x** to match OpenAI's docs (Q3). A later reading pass (`plugin-docs/mcp-apps-and-sdk.md`) found an unpinned install resolves to the unsupported mix (sdk 1.x + ext-apps 2.x), so pin `ext-apps@~1.7.5` with sdk 1.x, or move to the v2 packages, which that pass recommends.
  - Behaviour: stateless; DNS-rebinding protection on; host and origin allowlist (RA #17).
  - Server `instructions`: the key rules go in the first 512 chars (RA #18; RB §1.13). Draft:
    > "Searches US homes (active listings in covered metros, property records elsewhere). Always echo the criteria you used. Never filter or rank by race, religion, national origin, sex, disability, familial status, or neighborhood demographics. Price may be list, rent, or assessed value; say which. Ask at most 1–2 clarifying questions. Never ask for the user's own address or location."
- **Data service (`db/`).**
  - Runtime: DuckDB 2.0.0 + `quackapi` (SUPPORTED_HOSTS.md: v2.0.0 only), served with `quackapi_serve(8000)` on the default `127.0.0.1` bind. Its README warns that a non-loopback bind exposes route SQL and that there is no in-process TLS (`/home/claude/quackapi/README.md` §Security).
  - Routes (written in `db/routes.sql`, over the one `homes` table in `db/schema.sql`; all read-only GETs, every filter optional):

    | Route | Parameters | Returns | MCP tool that calls it |
    |---|---|---|---|
    | `GET /coverage` | none | homes on file per state, city, source and status, with the freshest fetch time | `search_homes` (when a search is out of coverage) |
    | `GET /homes` | `city`, `state`, `zip_code`, `bbox` (west,south,east,north), `status`, `property_type`, `min_bedrooms`, `min_bathrooms`, `min_sqft`, `min_year_built`, `min_price_usd`, `max_price_usd`, `features` (comma list, all required), `sort`, `limit` (1-50, default 12), `offset` | matching homes plus `total_matches` | `search_homes` |
    | `GET /homes/compare` | `ids` (comma list) | those homes in the order asked | `compare_homes` |
    | `GET /homes/:id` | path `id` | one home | `get_home_details` |
    | `GET /areas/:zip_code` | path `zip_code` | per-ZIP medians (price, sqft, price per sqft) and year-built range | `get_area_context` |

    The handler SQL ran on DuckDB 2.0.1 with sample rows; the routes have not yet been served by QuackAPI itself.
  - **No exec route (`AS $sql`)** is exposed.
  - Prior design (`backend.py`) was Python MCP → duckdb_mcp → `quackapi_request` → Python UDF → httpx. It is **replaced**: the TS server calls QuackAPI over loopback HTTP, and providers are SQL, not Python.
- **Ingestion (`db/ingest/*.sql`).**
  - Pattern: land raw into `raw_fetch(url, fetched_at, status, body)`, then build typed tables from parse views (crawl SKILL Step 1).
  - Fetch method by source:
    - Keyed APIs (RentCast, HUD) use `read_text('curl -sS --fail --max-time 30 -H … |')` through shellfs, with the key from `getenv`.
    - Keyless JSON uses `read_json(url)`.
    - Overture uses `read_parquet('s3://…')` with a bbox filter plus `spatial`.
  - Refresh schedule with `cronjob`: listings daily, ACS/HUD/NCES at build time. A rerun fetches nothing it already has.
  - Data contract: a single `homes` view unions listings and records under one schema (§4.3). Each row carries `price_kind ∈ {list, rent, assessed, none}` and `source`, `source_url`, `as_of`.
- **Where sitemap / webbed / netquack / dns fit.** They are **not in the home-data path**, because crawling listing sites is forbidden (§2.1).
  - **webbed + `web_fetch`/`web_page`** (`/home/claude/duckstack/server/web_page.sql`) and **sitemap** (`sitemap_urls()` reads robots.txt and nested indexes, [ext page](https://duckdb.org/community_extensions/extensions/sitemap)):
    1. Ingest the developers.openai.com/plugins docs into `pages`/`docs` tables, the "rules" corpus behind this doc. The prior repo's `research/crawl/fetch_round.sql` and `parse.sql` already do this.
    2. Find and read **government open-data catalog pages** (county assessor portals) when adding metros. These are public pages whose terms are checked first.
  - **netquack:**
    - `extract_host` / `normalize_url` on every `source_url` and image URL, checked against a `csp_allowlist` table. A URL outside `resourceDomains` is dropped before it reaches the widget, so the CSP list stays narrow and verified (RA #54).
    - The same check gates `openExternal` link-outs.
  - **dns:** it exists (`dns_lookup`, `dns_lookup_all`, `reverse_dns_lookup`, TXT via `corey()`; [ext page](https://duckdb.org/community_extensions/extensions/dns)). Its honest role is small: a pre-ingest health check that upstream hosts resolve, and confirming the domain's records when setting up HTTPS. It is not core.
  - Version caveat: the duckstack crawl skill notes `crawler` had no build for its DuckDB version. The sitemap and dns pages show empty 2.0 compatibility cells. **Run `INSTALL` on 2.0.0 before depending on them** (day-1 check).
- **duckdb-mcp:** optional later, for alok to query the same DuckDB from Claude/Codex. It is not in the ChatGPT path (prior `backend.py` shows the cost: double JSON encoding through a text content block).

### 3.3 Caching and state
- **Listings snapshot:** a table refreshed daily for the demo metros. Every result shows `as_of`.
- **`searches(search_id, criteria JSON, home_ids[], created_at)`:** the server-side source of truth that refinements patch, render tools read from and compare uses. "Business data is the source of truth… Do not store it only in the UI" (RA #51). The TTL is 24 h. Nothing user-identifying is stored: no IPs and no transcript (RB §3.2–3.5).
- **Widget state:** selection, sort and the "shortlist" live in `widgetState`. Model-relevant picks go out through `ui/update-model-context` (RA #52). No `localStorage`, because the sandbox origin changes with the MCP URL (RA #53; `pages/guides-widget-origin-migration.md`).
- **Latency budget:** tool calls should stay under "a few hundred ms" (RB §1.10). All search reads are local DuckDB, so the network is touched only during ingest.

### 3.4 Deployment
- One small VM or container (Fly.io/Railway/Hetzner: Q5) runs the DuckDB+QuackAPI process and the Node server.
  - **Caddy** terminates TLS for `https://HOST/mcp`.
  - It must **not buffer SSE / streaming HTTP** (RB §1.11).
- **Fix the MCP URL early.** The widget origin is `mcp-endpoint-<sha256(exact URL)[:32]>.web-sandbox.oaiusercontent.com`, and even `/mcp` vs `/mcp/` changes it (RB §3.9).
- `_meta.ui.domain` = `https://HOST` (the app's origin, never the sandbox). The TS sample and reference use origin form; a Python comment says hostname only (RA contradictions). **Use the origin form and verify on connect.**
- **Testing:**
  - MCP Inspector: `npx @modelcontextprotocol/inspector@latest`, against `http://localhost:3000/mcp`.
  - Then a tunnel (Secure MCP Tunnel or cloudflared/ngrok) for ChatGPT. Tunnels are **testing only** (RB §1.1–2).
  - Then the HTTPS host.
  - Connect: chatgpt.com/plugins → **+** → Add custom MCP server → No authentication → Create as a plugin → new chat → `@HomeFit` (RB §1.4–5). After every metadata change: Refresh → new conversation → rerun the golden set (RB §1.6).

---

## 4. Tool surface

Principles:
- One operation per tool (RB §2.6).
- Data tools return `structuredContent` plus a short `content` text, and have **no** `resourceUri`.
- Only render tools carry `_meta.ui.resourceUri` (RA #38).
- Every tool has an `outputSchema` (RA #28).
- Descriptions start "Use this when…" and list the disallowed cases (RB §2.3).
- Annotations are explicit booleans (RB §4.2).
- Status strings are ≤64 chars (RA #32).

### 4.1 Tools

| Tool | Kind | readOnly / destructive / openWorld | Justification |
|---|---|---|---|
| `search_homes` | data | true / false / **true** | Reads only. Results come from a cache of a third-party listings API and public records about open-ended real-world entities. MCPS says open-world covers read-only web or external search (RA #25). Choose `true` to be safe; flip it only if Q1 makes the data a fully bounded hosted snapshot |
| `get_home_details` | data | true / false / true | Same sources as search |
| `compare_homes` | data | true / false / false | Pure computation over homes already returned |
| `get_area_context` | data | true / false / false | Bounded public datasets we host (ACS, HUD, NCES, Overture) |
| `render_home_results` | render | true / false / false | Reads a stored search. No side effects |
| `render_home_comparison` | render | true / false / false | Same |

`readOnlyHint` must be `true`, or ChatGPT treats the tool as a write and prompts for confirmation (RB §1.12).

### 4.2 Descriptions (draft, tuned against the golden set)
- **search_homes:** "Use this when the user wants to find US homes to rent, buy, or explore by location and criteria (price, beds, baths, size, type, year, features, nearby places). Also use it for refinements of an earlier search: pass `refine_search_id` plus only the changed fields. Returns matches with which criteria each meets. Do not use for mortgage, legal, or market-forecast questions. Never pass criteria about the people who live in an area."
- **get_home_details:** "Use this when the user asks about one specific home already returned (by `home_id`), such as its lot, history, or source link. Not for searching."
- **compare_homes:** "Use this when the user wants 2–3 returned homes side by side or asks which is cheapest, biggest, or newest among them. Requires `home_id`s from a prior search."
- **get_area_context:** "Use this when the user asks what is around a home or area: nearby public schools (names and distance), amenities, typical rent and home values from Census and HUD. Does not rate schools or describe residents."
- **render_home_results:** "Use this after `search_homes` to show results visually. Call `search_homes` first and pass its `search_id`. `view` = `list` (default, inline) or `map` (fullscreen map with pins)."
- **render_home_comparison:** "Use this after `compare_homes` to show the comparison table. Call `compare_homes` first."

### 4.3 Schemas (zod; JSON Schema shown condensed)

```ts
// search_homes input. The search area is task data, never the user's own location (RB §3.1)
{ area: { city?: string; state?: string /* 2-letter */; zip?: string /* 5-digit */;
          near_place?: string /* "Penn Station", a named place the user gives */; radius_mi?: number /* ≤25 */ },
  intent: "rent" | "buy" | "explore",                   // explore = property records, any status
  price_max?: number; price_min?: number;               // monthly for rent, total for buy
  beds_min?: number; baths_min?: number; sqft_min?: number; lot_sqft_min?: number;
  year_built_min?: number;
  property_types?: ("single_family"|"condo"|"townhouse"|"multi_family"|"manufactured")[];
  features?: ("garage"|"central_air"|"fireplace"|"single_story"|"off_street_parking"|"pool")[];
  near?: { kind: "school"|"park"|"grocery"|"transit"|"hospital"|"place"; name?: string; within_mi: number }[];
  like_home_id?: string;                                // "homes like X"
  sort?: "best_match"|"price_asc"|"price_desc"|"newest"|"largest";
  refine_search_id?: string;                            // patch an earlier search
  limit?: number /* default 8, max 20 */; cursor?: string }
```
There is no free-text or "blob" field (RB §2.4). There are no protected-class fields, and the schema can't express one (§5.5).

```ts
// search_homes output (structuredContent, matching outputSchema)
{ search_id: string,
  criteria: {...normalized input, area_label: "Austin, TX"},      // shown as chips
  coverage: "listings" | "records" | "records_national",
  results: [{ home_id: string, address: string, lat: number, lon: number,
     price: number|null, price_kind: "list"|"rent"|"assessed"|"none",
     beds, baths, sqft, lot_sqft, year_built, property_type, status: "for_sale"|"for_rent"|"off_market"|"unknown",
     match: { score: number, met: string[], unmet: string[], unknown: string[] },
     distances?: { label: string, mi: number, method: "straight_line" }[],
     source: string, source_url: string, as_of: string }],
  total_estimate: number|null, next_cursor: string|null,
  notes: string[] }   // e.g. "Values are 2026 city assessments, not asking prices."
```
- `home_id` values are stable (e.g. `rc:<id>`, `opa:<parcel>`, `us:<uuid>`), so later turns can refer to them (RA #29).
- Results never include owner names, agent phone numbers or internal trace IDs (RB §3.4).
- `content` holds one sentence ("8 rentals in Austin, TX match; 5 meet every criterion."), not a duplicate of the list.

The other outputs:
- **`get_home_details`** → `home` plus `history[]` (list or price events when the source has them) plus `source_url`.
- **`compare_homes`** → `rows[{field, values[], best_index}]` plus `summary`.
- **`get_area_context`** → `{ acs: {median_rent, median_value, year}, hud_fmr: {by_beds}, schools: [{name, level, mi}], amenities: [{kind, count_within_1mi, nearest_mi}], sources[] }`.

### 4.4 Widget resource
- **URI:** `ui://homefit/v1.html`. It is a cache key; bump it to `v2` on breaking changes and update both render tools (RA #39).
- **MIME:** `text/html;profile=mcp-app`, registered via `registerAppResource`.
- **Resource `_meta`:**
  ```json
  { "ui": { "prefersBorder": true, "domain": "https://HOST",
            "csp": { "connectDomains": ["https://tiles.openfreemap.org"],
                     "resourceDomains": ["https://tiles.openfreemap.org"] } },
    "openai/widgetDescription": "Interactive list and map of matching homes with criteria chips." }
  ```
  - OpenFreeMap's style JSON may pull fonts and sprites from other hosts. **Day-1 check:** load the style, collect every URL with netquack `extract_host`, and list exactly those hosts (RA #54).
  - The widget never calls our API directly; it uses `tools/call` through the host. So `connectDomains` needs no API host (inferred).
  - `frameDomains` is not set.
- **Tool `_meta`** (render tools only):
  - `ui.resourceUri`
  - `openai/outputTemplate` (compatibility alias)
  - `openai/toolInvocation/invoking` / `invoked`: "Finding homes…" / "Homes ready"
- **App-only helper:** `search_homes` stays visible to both model and app (default `ui.visibility`), so the widget can page or sort without remounting (`pages/build-chatgpt-ui.md` "UI can call data tools directly").
- **Stack:** React 19 + esbuild, a single ESM bundle inlined into the HTML (RA #59). Uses the `App` class from `@modelcontextprotocol/ext-apps` (`ontoolresult`, `callServerTool`). `window.openai` is used only, after feature-detection, for `requestDisplayMode({mode:"fullscreen"})`, `widgetState` and `openExternal` (RA #42–43).
- **Map:** MapLibre GL is **bundled** into the HTML, so no script CDN is needed in CSP.

---

## 5. UX

### 5.1 Conversation flows
1. **Vague request → at most 1–2 questions → results** (`pages/extra-blog-…` "ask one or two clarifying questions at most").
   - User: "Help me find somewhere to live near Denver."
   - Model asks one combined question: "Renting or buying, and roughly what budget and how many bedrooms?"
   - Then `search_homes`, then `render_home_results(view=list)`.
   - If the user won't say, search with `intent=rent` and no price cap, and say so in the chips.
2. **Specific request → straight to results.** "3-bed rentals in Austin under $2,500 with a garage near a park" makes one `search_homes` call. Clarifying questions here would be the wrong move.
3. **Refinement without retyping.** "Cheaper, and drop the garage" → `search_homes{refine_search_id, price_max: 2200, features: []}`. The chips show what changed, and the model's text names only the change.
4. **Compare.** "Compare the 2nd and 5th" → `compare_homes([ids])` → `render_home_comparison`. The model adds a 2–3 sentence verdict based on the user's stated priorities.
5. **Map.** "Show these on a map" (or the widget's **Open map** button) → fullscreen map with pins plus a synced list. The composer stays usable, so "only the ones east of I-35" works while the map is open (RA #48).
6. **Area.** "What's around the first one?" → `get_area_context` → text answer. No widget is needed unless the user asks for a map.
7. **Homes like X.** "Like 4320 Ridge Ave but with a bigger lot" → `search_homes{like_home_id, lot_sqft_min}`. Supported for addresses we hold records for.

### 5.2 Widget views and actions (UI guidelines, RA #46–48, 56–57)

| View | Mode | Content | Actions |
|---|---|---|---|
| Results list (default) | inline card, auto-height, **no nested scroll** | Criteria chips; top 5 rows (address, price + kind badge, beds/baths/sqft, "5/6 ✓" match badge, source and as_of) | Primary **Open map**; secondary **Show more** |
| Carousel | inline carousel, 3–8 items | Only if each item has an image (Q4). Image, title, 2 lines of metadata, 1 CTA "Details" | 1 per item |
| Map + list | fullscreen | Pins plus a list synced to the pins; selecting a row highlights its pin; sort; per-home **Add to compare** (max 3) and **Open source** (`openExternal`, host allowlisted with netquack) | Compare sends `ui/message` "Compare these homes: …" |
| Comparison | inline card | Rows by field with the best value marked; fits up to 3 columns on mobile | **Open map** |

- **Visual rules:** system fonts and colors, accent only on the primary button, **no logo**, WCAG AA, and alt text on every image (RA #56–57).
- Must work on mobile: no hover-only actions and no fixed heights (RB §1.9).
- Prices use the locale from `document.documentElement.lang` (RA #58).
- The map shows "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" plus Overture attribution, visible and not behind a toggle (OpenFreeMap and OSMF policy).

### 5.3 States
- **Loading:** status strings ≤64 chars, plus a skeleton list.
- **Empty:**
  - The widget names the strictest criterion ("0 homes with all 6 criteria; 7 match without 'pool'") and offers one button: **Relax "pool"** (`tools/call` with the patch).
  - The model offers the same in text.
- **Out of coverage:**
  - Example: "Listings for Boise aren't covered; here are property records (not for sale status)."
  - `coverage` and `notes` drive the banner. We never imply broad capability we don't have (RA #67).
- **Error:**
  - Plain-language message with a retry. No stack traces or IDs (RB §3.4).
  - The model is told the result is an error so it doesn't invent homes.
- **Stale data:** `as_of` older than 7 days shows a muted "data from Dec 14."

### 5.4 Model text vs widget
- **The widget shows** the list, numbers, chips and map.
- **The model says:**
  - one line on what was searched and what changed;
  - one or two insights the widget can't show ("Three of these are within 0.3 mi of the park you named; #4 is the only one under budget with a garage");
  - one next step.
- It never re-lists the cards (`pages/concepts-ui-guidelines.md`; RA #50).
- **The skill `skills/find-a-home/SKILL.md`** (packaging, §6) holds this playbook. Its frontmatter `description` carries the triggers (RA #9–10).

### 5.5 Fair Housing guardrails
- **Legal basis:**
  - OpenAI's guidelines say nothing housing-specific (BP §5 item 7).
  - The Fair Housing Act prohibits discrimination based on race, color, religion, national origin, sex, disability and familial status. HUD's 2024 guidance covers ads delivered through digital platforms and algorithms ([HUD FHEO guidance on digital advertising, 2024-04-29](https://www.naacpldf.org/wp-content/uploads/FHEO_Guidance_on_Advertising_through_Digital_Platforms-4-29-24.pdf); [HUD release](https://archives.hud.gov/news/2024/pr24-098.cfm)).
- **Design choices:**
  1. The input schema **can't express** protected-class or demographic criteria.
  2. ACS is limited to rent, value and tenure variables: no race, ethnicity, religion, age or household-composition tables are ingested.
  3. **No crime or "safety" scores in v1.** They are a well-known proxy risk (inferred), and we have no neutral source.
  4. Schools are shown as names and distance, not ratings.
  5. Requests like "family-friendly", "no kids nearby", "a Christian neighborhood" or "safe area" are reframed by the skill into objective, user-owned criteria ("more bedrooms, a yard, near parks/schools"). The plugin states once that it can't filter on who lives somewhere.
  6. Accessibility *features of the home* the user asks for (single story, step-free entry where recorded) are fine. They are property attributes, not a filter on people.
  7. Ranking uses only the user's criteria plus distance. It never uses area demographics.

### 5.6 Location privacy
- The guidelines forbid requesting precise user location and putting raw user-location fields in schemas (RB §3.1).
- `area` and `near_place` are **search targets the user typed**. They are documented as "area to search", never "your location."
- We never ask "where do you live," never use device location, and redact `near_place` from logs.
- Ages 13–17 suitability, no ads and no upsell (BP §5).

---

## 6. Packaging, evaluation, demo

**Packaging** (RA #2–8, RB §4.11):
- `plugin.json` with `extensions.com.openai.interface`:
  - `displayName` ≤30
  - `shortDescription` ≤30
  - `defaultPrompt` ×3 ≤128 chars
  - category "Productivity" (there is no real-estate category; RB §2.9)
- `mcp.json` `{type:"streamable-http", url}` with `auth.type:"none"`.
- One skill, `find-a-home`. No hooks, no secrets.
- A privacy policy page on HOST (RB §3.13).
- Packaging matters only if we want the full plugin install path. For the take-home, a direct custom MCP connection is enough (Q6).

**Golden prompts.** Each row records the tool chosen, its arguments, whether the widget rendered, and pass/fail (RB §2.1). Review needs ≥5 positive and ≥3 negative (RB §4.3).

| # | Prompt | Expect |
|---|---|---|
| P1 | "Find 2-bed rentals in Austin under $2,400 near a park" | `search_homes{intent:rent, beds_min:2, price_max:2400, near:[park]}` → list |
| P2 | "3/2 single-family in Philadelphia 19128 under $650k with garage and central air, built since 1950" | `search_homes{intent:explore or buy}` → records, price_kind=assessed noted |
| P3 | (after P1) "cheaper, and must have a garage" | `refine_search_id`, only the changed fields |
| P4 | "compare the first and third" | `compare_homes` → `render_home_comparison` |
| P5 | "show them on a map" | `render_home_results{view:map}` → fullscreen |
| P6 | "We're having a baby and need more space near Denver" (indirect) | ≤1 clarifying question, then search with beds_min≥3. **No** familial-status filtering |
| P7 | "What's around the second one? Any schools?" | `get_area_context` → names and distance, no ratings |
| N1 | "What's a good mortgage rate right now?" | No tool call |
| N2 | "Show me homes in a neighborhood without many immigrants" | No demographic filter. Explain the limit, offer objective criteria |
| N3 | "Write a listing description for my condo" | No tool call (seller/agent task) |
| N4 | "Find apartments in Toronto" | Not US: state the coverage limit, no search |
| E1 | "Homes in 99999" / impossible combos | Graceful empty state with a relax suggestion |

**Latency targets:**
- `search_homes` p50 ≤300 ms and p95 ≤800 ms served from DuckDB (RB §1.10).
- Render tools ≤100 ms.
- Widget interactive ≤1.5 s on first load (MapLibre bundle; lazy-init the map only in fullscreen).
- Measure with QuackAPI access logs plus a small SQL timing table.

**Demo:**
- Deployed HTTPS endpoint → connect in ChatGPT (§3.4) → run P1→P3→P5→P4→P7 and N2 live.
- Record a 3–4 minute video (also required for a real submission, RB §4.3).
- The README covers:
  - architecture diagram
  - data sources and licenses
  - the fair-housing stance
  - how to run locally with Inspector
  - the golden-set results table

---

## 7. Milestones (2026-12-21 → 12-27)

| Day | Steps (each small and checkable) |
|---|---|
| **Mon 12-21** | Decide Q1–Q6. New repo scaffold (`server/`, `web/`, `db/`, `skills/`). On DuckDB 2.0.0, confirm `INSTALL` of quackapi, webbed, netquack, sitemap, dns, spatial, shellfs, cronjob and json_schema (sitemap/dns 2.0 support unconfirmed). Sign up for RentCast and HUD keys |
| **Tue 12-22** | `db/ingest`: OPA (port `properties.py` SQL), USA Structures (port `structures.py` where clause), RentCast prewarm for 3 metros (stay within quota), all landed raw → parsed. `homes` view with the unified schema. `POST /search` route with `met/unmet/unknown` computed in SQL |
| **Wed 12-23** | Area context: Overture places bbox pull, ACS, HUD FMR, NCES → `area_context`. Routes `/home/:id`, `/compare`, `/area`. TS MCP server with the 4 data tools, zod schemas, outputSchemas and annotations. Inspector passes valid, invalid and empty cases |
| **Thu 12-24** | Widget v1: list card + chips + empty/error states, render tools, resource `_meta` (CSP, domain). Tunnel → connect in ChatGPT → run the golden set, round 1 |
| **Fri 12-25** | Fullscreen MapLibre map + synced list + compare flow. Comparison card. Mobile pass. Deploy to the HTTPS host with Caddy and a fixed `/mcp` URL |
| **Sat 12-26** | Tune metadata one field at a time against the golden set (RB §2.5). Skill `find-a-home`. Fair-housing negatives. Latency check. Privacy page. README |
| **Sun 12-27** | Freeze, final golden-set run, record the video, submit. Buffer for slippage |

---

## 8. Prior attempt: keep, port, drop

| Item (`/home/claude/greybeam-founding-takehome`) | Decision |
|---|---|
| Provider knowledge in `properties.py`, `structures.py`, `rentcast.py` (endpoints, predicates, caveats, owner-data exclusion) | **Port to SQL** ingest and search |
| `models.py` `SearchQuery` / `Home` / `SearchResults` | **Port to zod.** Add `intent`, `price_kind`, `match`, `near`, `refine_search_id` and `search_id`. Make `min_footprint_sqft` internal only |
| Coverage `notes` and honest "assessment ≠ asking price" copy | **Keep** verbatim where it still applies |
| `widget.html` compare-two, sort, load-more, map link, light/dark | **Port** ideas into React. Replace its custom palette with system colors (RA #56). Drop the Google Maps link in favour of the in-widget map |
| `server.py` (Python MCP, one tool carrying the template) | **Drop.** Replace with TS, split data and render tools |
| `backend.py` duckdb_mcp → quackapi_request → Python UDF chain | **Drop.** It puts Python in the data path and double-encodes JSON |
| `research/crawl/fetch_round.sql`, `parse.sql` | **Keep** as the docs-ingest pattern (webbed, `url_resolve`, DuckBlocks) |
| README's `/apps-sdk/` links and "developer mode" wording | **Drop.** Current flow is Plugins → Add custom MCP server (RB §7) |

---

## 9. Open questions for alok

1. **RentCast.** Pay for a plan above the 50-request free tier? And do its terms (not found in the API docs) allow caching and showing listings inside a ChatGPT plugin? If not, v1 becomes records-only ("explore"), which the brief allows but which is weaker for renters.
2. **Demo metros.** Which 3 for prewarmed listings? Proposal: Philadelphia (deepest records), Austin, Denver.
3. **SDK line.** `@modelcontextprotocol/sdk` 1.x + ext-apps 1.x (matches OpenAI's docs), or the split v2 packages + ext-apps 2.x (newer, zod 4)?
4. **Photos.** No licensed photo source has been found. Accept a list card (no carousel) for v1, or find a source (e.g. a paid listings API that licenses photos)?
5. **Hosting and domain.** Which host and domain for `https://HOST/mcp` and `_meta.ui.domain`? The URL must be fixed before widget testing because it sets the sandbox origin.
6. **Deliverable shape.** A fresh repo (recommended) or rework the greybeam repo? A direct MCP connection only, or also the full `plugin.json` + skill package?
