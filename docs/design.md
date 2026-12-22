# Design: a ChatGPT plugin that finds US homes

Rewritten from scratch on 2026-12-21, after reading all 37 pages of OpenAI's [plugin docs](https://developers.openai.com/plugins). It replaces the earlier draft and `docs/plan/01-use-cases.md`. Due 2026-12-27.

Status: **being built**. Section 1 says what exists. The scraper direction is alok's decision; section 10 lists the picks that are still open.

"HomeFit" is a working name.

## 1. How it works, start to finish

A person types in ChatGPT: "2-bed rental in Austin under $2,400, near downtown, pets ok."

1. **ChatGPT** reads that and calls our `search_homes` tool with city Austin, 2 beds, max $2,400, near downtown, pets.
2. **Our server** checks whether it has read Austin rentals in the last 24 hours. If not, **the scraper** reads them from the listing sites right then.
3. Every site's homes go into **one table** with the same columns. The server runs the search on that table and sends back the matches.
4. **ChatGPT** picks the best ones and calls `show_homes`. A list appears in the chat, and each home shows what it meets, what it misses and what isn't known, such as pets.
5. The person says "cheaper". ChatGPT calls `search_homes` again with a lower price. Austin is already fresh, so nothing is scraped again.

So there are three pieces: **a scraper** that reads many sites, **a table** that holds what it found, and **a plugin** that lets ChatGPT search the table and show the results. The data is never older than a day for a city someone asks about, and nobody has to keep a scraper running around the clock.

| Piece | Where | State on 2026-12-21 |
|---|---|---|
| Plugin server, five tools except `get_area`, list and compare views | `plugin/` | Built. Answers from real Austin and Raleigh rentals. Not yet connected to ChatGPT |
| How much of what there is was read | `db/5_coverage.sql` | Built. Each answer says what every site reports against what was read |
| Raw pages, landed rows, homes merged when read | `db/1` to `db/3` | Built. Five listing sites and home records, checked on real pages in all 50 states |
| Static layer | `db/static/` | Built once from public data and shipped with the plugin: ZIP codes, cities, schools, colleges, transit, parks, groceries, pharmacies, hospitals, libraries. What is near a home is a distance query against it; no listing site and no network is asked |
| Reading sites when someone asks | `db/0_control.sql`, `plugin/src/plan.ts`, `runner.ts`, `fetch.ts` | Built. Run against the live sites |
| Homes for sale | `db/sources/` | Xome, Coldwell Banker and FSBO.com |

### The order of a search

A search narrows the place first and fetches homes last, so that only homes that can fit are ever read.

1. **ChatGPT** works out what the person means.
2. **The static layer** answers everything about places, with no home involved. `find_areas` (`db/6_areas.sql`) takes asks such as "a public high school within a mile" or "three parks" and returns the few ZIP codes that have them, and why. It reads only files on disk.
3. **The listing sites** are asked for those ZIP codes alone. `search_homes` takes `zip_codes`; each one is a small reading of its own, and a site that cannot filter by ZIP code is asked for its city once.
4. **Exact distances** are measured on the homes that come back, each from where it is.
5. **The list on screen** is for browsing what was found.

A city or ZIP code named outright skips step 2. The static layer does not yet hold school size, districts, income, flood zones or crime; `find_areas` says so, and they are being added to it.

### How homes stream in

1. `plan.ts` turns a search into small tasks: one per listing page, and per ZIP code of home records. It fetches nothing. What is nearby needs no task: it is on disk.
   - Each site is asked only for what the person requires and the site can filter on: ZIP code, price, bedrooms, type (`<site>_asks` in `db/sources/`). Preferences are never sent. Everything is checked again on our side.
   - A site already read whole today for the same or a broader question is not asked again.
   - To rent or buy, a ZIP code's home records are read once a listing has landed there. With `looking_to` any, all of the area's are read at once.
2. Each task is a row in `fetch_tasks`. Asking for one that is running or still fresh changes nothing.
3. `runner.ts` starts every new task at once. The only limit is how many requests one site may have open (`fetch_sources`). A first page says how many more there are, and those become tasks too. A site that answers 401, 403 or 429, or with a page asking for proof of a browser, is left alone for as long as it says, or a day.
4. Each task writes only its own rows. Homes are merged when they are read (`db/3_homes.sql`), so nothing is ever rebuilt.
5. `search_homes` answers at the first landing that brings a home that fits, and one with a location if they asked what is near it. If every site has answered once and nothing fits, it says so. The list on screen then calls `homes_updates`, which answers at the next landing with only what changed, until everything has landed. Nothing waits on a clock.
6. Every answer carries `coverage`: how many homes each site says match against how many were read and why not all, and home records against the homes the Census Bureau counts there. Numbers that cannot be right are called out, and ChatGPT is told to pass on what is missing.

## 2. How a ChatGPT plugin works

A plugin is not an app that people open. It is a set of abilities that ChatGPT picks up when a conversation needs them. It can have three parts:

| Part | What it is | Ours |
|---|---|---|
| **Tools** | Functions ChatGPT can call. We write a name, a description and the allowed inputs. ChatGPT decides when to call one and fills in the inputs. They live on a web server that speaks MCP, the standard protocol for this | Five tools |
| **UI** | An optional web page that ChatGPT shows in the chat, in a locked-down frame (a "widget") | One widget with list, map and compare views |
| **Skill** | Optional written guidance on how to do a job well | One, if time allows. It isn't needed for the demo |

ChatGPT is the brain. It understands "somewhere quiet near my sister", asks follow-ups and writes the reply. We supply facts and a good way to look at them. We don't run a language model.

What happens for one request:

```mermaid
sequenceDiagram
  actor P as Person
  participant C as ChatGPT
  participant S as Our server (TypeScript)
  participant D as DuckDB
  participant W as Widget in the chat
  P->>C: 2-bed rental in Austin under $2,400, near downtown, pets ok
  C->>S: search_homes (area, price, beds, near downtown, "pets allowed")
  S->>D: run the search
  D-->>S: homes, each criterion marked met / missed / not known
  S-->>C: results as data (nothing on screen yet)
  Note over C: Reads the results and picks which to show
  C->>S: show_homes (the chosen home ids)
  S-->>W: list and map appear in the chat
  C-->>P: one or two sentences, e.g. "None say whether pets are allowed, so ask"
```

Searching and showing are separate tools on purpose. OpenAI's [UI guide](https://developers.openai.com/plugins/build/chatgpt-ui) uses real estate as its example of this: search first, let the model narrow the results, then draw only the homes that survived.

## 3. Use cases

This is OpenAI's [use-case step](https://developers.openai.com/plugins/plan/use-case).

**In the first version**

| # | The person wants to | They might say |
|---|---|---|
| 1 | Find homes that fit | "2-bed rentals in Austin under $2,400 near a park" |
| 2 | Start from something vague | "We're having a baby and need more space near Denver" |
| 3 | Change the search | "Cheaper, and drop the garage" |
| 4 | Recover from no results | Told which requirement ruled out the most homes |
| 5 | Look closely at one | "Tell me about the second one" |
| 6 | Choose between a few | "Compare the first and third" |
| 7 | See them on a map | "Which are closest to downtown?" |
| 8 | Understand the area | "What's around this one? Is that rent normal?" |

**Later:** similar homes, real travel times, saved searches and alerts. Alerts need accounts and stored personal data.

**Never**

| Request | What happens instead |
|---|---|
| Filter by who lives somewhere ("safe area", "no immigrants") | ChatGPT says it can't, and offers things that can be measured. This avoids steering people in ways the Fair Housing Act prohibits. The tools have no input for it, and we store no demographics or crime scores |
| Contact an agent, book or apply | A link to the source, where there is one |
| Mortgage rates, writing a listing, homes outside the US | No search |

### What "any criteria" means

| Kind of criterion | Examples | What we do |
|---|---|---|
| A recorded fact | price, beds, baths, size, year built, type | Check it exactly |
| Worked out from location | near a park, within 2 miles of a named place | Measure it, and say it is straight-line distance |
| Something our data doesn't hold | pets, natural light, quiet street | Mark it "not known" and suggest asking the agent |

One rule needs care. If a home **fails** a must-have, it is left out. If we **don't know**, it stays, ranks lower and says so. The routes in `db/routes.sql` currently drop homes with missing facts, so they have to change.

## 4. Tools

This is OpenAI's [tools step](https://developers.openai.com/plugins/plan/tools). Its advice is one job per tool, inputs that are easy to fill in, and descriptions that say when to use the tool.

| Tool | Use it when | Main inputs | Gives back | Shows UI |
|---|---|---|---|---|
| `find_areas` | The person describes where by what is there (kinds of school, parks, groceries, stations, a distance from a place), or names a whole state | `state`, `city`, `around` (a named place and a distance), `places` (kind, a word its description or name must contain, distance, how many) | Up to 12 ZIP codes that fit, best first, each with why and how many homes it has. Fetches nothing | No |
| `search_homes` | The person describes homes they want, or changes a search | `city`, `state` or the `zip_codes` from `find_areas`, `looking_to` (rent, buy, any), `must_have`, `nice_to_have`, `near` (a named place), `nearby` (a school, station, park, grocery or hospital), `other_wishes` | Up to 25 homes with met / missed / not known, the total, and what to loosen if nothing fits | No |
| `get_home` | They ask about one home | `home_id` | Everything we hold on it, with source and date | No |
| `get_area` | They ask what is nearby or whether a price is normal | `home_id` or `zip_code` | Parks, groceries and transit by distance; typical rent and value | No |
| `show_homes` | Results are ready to show | `home_ids`, the same criteria, `view` (list or map) | The homes, drawn | **Yes** |
| `compare_homes` | They are choosing between 2 to 4 homes | `home_ids`, the same criteria | A side-by-side on their own criteria | **Yes** |

**Coverage:** 1 to 4 use `search_homes`, and 1, 3 and 7 also use `show_homes`. 5 uses `get_home`, 6 uses `compare_homes`, 8 uses `get_area`. No tool lacks a use case.

A `search_homes` call for the Austin request in section 1:

```json
{
  "city": "Austin", "state": "TX",
  "looking_to": "rent",
  "must_have": { "max_price_usd": 2400, "min_bedrooms": 2 },
  "near": { "label": "downtown Austin", "latitude": 30.267, "longitude": -97.743, "max_miles": 2 },
  "nearby": [{ "kind": "train_station", "max_miles": 1 }],
  "other_wishes": ["quiet street"]
}
```

One home in the answer (made-up values):

```json
{
  "home_id": "example:1",
  "address": "100 Example St, Austin, TX 78704",
  "price_usd": 2250, "price_kind": "rent_monthly",
  "bedrooms": 2, "bathrooms": 1, "sqft": 890,
  "criteria": [
    { "ask": "up to $2,400", "result": "met" },
    { "ask": "within 2 mi of downtown Austin", "result": "met" },
    { "ask": "train station within 1 mi", "result": "met", "detail": "Example Station, 0.4 mi" },
    { "ask": "quiet street", "result": "not_known" }
  ],
  "source": "Example site", "as_of": "2026-12-21"
}
```

Rules that apply to all five:

- **They only read.** Each is marked `readOnlyHint: true`, `destructiveHint: false`. `openWorldHint` is `true` for `search_homes`, which reads outside sites, and `false` for the rest.
- **The server remembers no conversations.** "Cheaper" makes ChatGPT send the whole search again with the new price. The old draft stored each search on our server. OpenAI's [guidelines](https://developers.openai.com/plugins/plugin-guidelines) count saving things as a change, which would clash with "read only".
- **Nothing about the person.** `area` is the place to search, never where they are. We ask for no home address, no account and no chat history.
- **They work without the UI.** The data alone has to be enough for ChatGPT to answer well. OpenAI says to build in that order.

## 5. What people see

From the [UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines):

| View | When | What is in it |
|---|---|---|
| **List in the chat** | `show_homes` | A small map with numbered pins, then about five homes: price, address, beds/baths/size and their criteria as met / missed / not known. Two buttons at most: "Show more" and "Open map" |
| **Full screen** | "Open map", or "show me on a map" | Map and list side by side, stacked on phones. Tap a pin and its row highlights. The chat box stays available, so "only the ones near the river" still works |
| **Comparison** | `compare_homes` | One column per home, one row per criterion they gave |
| **Nothing found** | Search returns zero | What ruled out the most homes, and how many come back without it |

- **Photos where a site gives one.** OpenAI says carousel items should always have an image, and not every home will have one, so we use a list, not a carousel or grey photo boxes.
- ChatGPT's own fonts and colours, light and dark, phone and desktop. Met / missed / not known use words and icons, never colour alone.
- The widget appears above ChatGPT's text, so the text adds judgement and doesn't repeat the list.

The clickable version of this flow is the next step after this document.

## 6. The scraper

alok chose this on 2026-12-21: our own scraper, reading many sites, as the core of the plugin.

### The layers

```mermaid
flowchart TB
  Z[Rentable] & A[Apartment List] & X[more sites] -->|web_fetch| R["1. RAW<br/>every page, untouched<br/>split by site and day"]
  R -->|one parser per site| L["2. CLEAN: listings<br/>same columns for every site<br/>each row dated"]
  L -->|same address, or same spot| P["3. MERGE: places<br/>one row per real place<br/>with every site's facts"]
  O["Public data, built once:<br/>Census, NCES schools, transit feeds,<br/>USDA groceries, OpenStreetMap, Overture"] --> M["STATIC: places to be near<br/>on disk, by map tile"]
  P --> H["HOMES<br/>what ChatGPT searches"]
  M -->|joined by distance| H
```

| Layer | What it holds | Why |
|---|---|---|
| **1. Raw** | Each page exactly as it came, in `data/raw/source=rentable/day=2026-12-21/` | Every site has its own shape, so nothing is forced into columns here. If a parser is wrong, we fix it and rerun it on the saved page with no new request |
| **2. Clean** | `listings`: one row per listing per site, all with the same columns, a `fetched_at` time, and `facts`: all the site said about the home, as it said it | This is where different schemas become one. The columns are read from `facts` (a DuckDB `VARIANT`), so a field a site adds is kept from that day with no change to the table. Agents, owners and ways to reach them are taken out before it lands |
| **3. Merge** | `places`: one row per real building or house | No site has everything. Each place gets the union of what all of them say |
| **Static** | `static_points`: schools, colleges, stations, bus stops, parks, playgrounds, groceries, pharmacies, hospitals, libraries and airports, with their locations; ZIP codes and cities | A home next to a school stays next to it, so this is built once and never fetched during a search. "Near a train station" works even if no listing says so |
| **Homes** | Listings with their gaps filled from layer 3 and the static layer | The only table the plugin searches |

**Your example, worked through.** Site A says a home costs $2,000 and gives its location. Site B lists the same home and says it has a garage. Neither mentions a station. Layer 3 sees one address and puts price, location and garage on one place. Layer 4 measures from that location to the nearest station. A search for "garage, near a train" then finds it, and the answer names the station and the distance.

**How we decide two listings are the same place.** Same ZIP code, and one of:

- the same address once "Drive" and "Dr." are treated alike
- the same building name
- the same numbers in the address, within 0.05 miles, with a street spelled nearly the same

Different unit numbers are different homes. On the first 286 listings this found 138 places, four of them on both sites. A home in the wrong merge would show another home's facts, so the rules lean towards keeping two apart.

**What is never merged.** Price and bedrooms stay with the listing that gave them. When sites disagree on price, the home shows each site's price and link.

**Homes with no location.** Apartment List gives addresses but no coordinates. We look those up in one batch with the US Census geocoder, which is free.

**How recent.** A search for a city whose pages are over 24 hours old reads them again first. A listing its site no longer shows is removed.

**One parser per site.** Each is a file in `db/sources/`. If a site changes, its parser fails alone, that site keeps the listings it had, and the rest update. `db/sources/README.md` has the steps for adding a site.

### What each site did on 2026-12-21

One plain request each to a city page, from alok's Mac.

| Result | Sites |
|---|---|
| **Rentals, in use** | Apartment List, Rentable |
| **Homes for sale, in use** | Xome, Coldwell Banker, FSBO.com |
| **Rentals, readable** | Uloop, but its prices are unclear, so it is left out |
| **Refused us** | Zumper (read at first, then answered with a page asking for proof of a browser, so it was dropped), Zillow, Redfin, Trulia, HotPads, Movoto, Compass, Apartments.com, Homes.com, Rent.com, RE/MAX, Keller Williams, BHHS, Estately, Point2Homes, Houzeo, PropertyShark, LandWatch, Dwellsy, Rentals.com, RentCafe, Furnished Finder, Auction.com, Rocket Homes |
| **`robots.txt` says no** | Realtor.com, HUD Homestore, HomeFinder |
| **No usable homes on the page** | Century 21, ERA, ForSaleByOwner, eXp, USDA |
| **Not tried** | Craigslist: its [terms](https://www.craigslist.org/about/terms.of.use/en) set damages of $3,000 a day |

**Ranges.** Some sites list a building as a range, such as 1 to 3 beds at $1,775 to $3,028, without saying which price goes with which size. If the budget falls inside the range, the price counts as "not known", never as met.

**Limits we keep**

- At most 40 pages of one list, and a few requests at a time per site (`pages` and `at_once` in `fetch_sources`), only on pages the site's `robots.txt` allows. A site that says no is left alone.
- No CAPTCHA solving, no proxies, no pretending to be a person's browser. A site that blocks us is dropped.
- No agent or owner names, phones or emails. Each home links back to the page it came from.
- Saved pages and the database stay out of the repo.

**The risk being taken.** Xome, Coldwell Banker, FSBO.com and Rentable all forbid automated collection in their terms, and so does Zillow. We have not read Apartment List's terms. OpenAI's [guideline 3.5](https://developers.openai.com/plugins/plugin-guidelines) bars unauthorised scraping for plugins in its public directory. This is a small take-home demo that isn't being submitted there. Publishing it would mean replacing these sources with licensed ones, which only touches layer 1 and one parser per source.

## 7. Architecture

```mermaid
flowchart LR
  P[Person] --> C[ChatGPT]
  C -->|calls tools over HTTPS| S["Plugin server<br/>TypeScript, official MCP SDK"]
  C --> W["List, map, compare<br/>shown in the chat"]
  S -->|searches| DB[("DuckDB<br/>one homes table")]
  S -->|city not read today| X["Scraper<br/>one SQL file per site"]
  X --> R[("saved pages")]
  R --> DB
  X --> Z[Zillow]
  X --> F[Redfin]
  X --> O[other sites]
```

| Piece | Pick | Why |
|---|---|---|
| Server | TypeScript, official MCP SDK | Your choice. It checks inputs, calls the database and shapes answers, and holds no search logic |
| SDK versions | `@modelcontextprotocol/sdk` 1.x with `ext-apps` pinned to `~1.7.5` | Matches OpenAI's samples, so their code works as written. A plain install pulls two versions that don't work together, so the pin matters |
| Database | DuckDB, running inside the TypeScript server | One process to run and host. The old draft put QuackAPI between them, which only added a hop for the plugin |
| Scraper | DuckDB SQL with `shellfs` and `html_query`; TypeScript starts each fetch on its own connection | Fetches run side by side and none waits for another |
| Map distances | Plain DuckDB over the static layer's Parquet files, joined by map tile | Matches every home to the places around it with no extension and no network. `spatial` is needed only to build the layer and to draw outlines |
| Widget | Plain TypeScript, MapLibre for the map | Standard choices, one bundled file |
| Hosting | One container with a small disk and a permanent HTTPS address | The widget's web origin is derived from the server's exact URL, so the address has to be settled early |
| `duckdb-mcp` | Not now | A second MCP layer between our server and the database adds a hop and no feature |

**Speed:** a city read today answers from the table. The first search of a new city waits while the sites are read, and ChatGPT shows "Searching homes…". We measure that wait once the scraper is connected, and read the demo cities beforehand.

**When something breaks:** if one site fails, people get homes from the others. If all fail, they get the last saved homes with their date, or a plain message saying we have none for that city.

## 8. How we know it works

We keep a fixed set of prompts and rerun it after every change to a tool's wording, changing one thing at a time ([OpenAI's method](https://developers.openai.com/plugins/guides/optimize-metadata)).

| Type | Prompt | Should |
|---|---|---|
| Direct | "2-bed rentals in Austin under $2,400 near a park" | Search, then show |
| Vague | "We're having a baby and need more space near Denver" | At most one question, then search. No filter on family |
| Follow-up | "Cheaper, and it must have a garage" | Search again, keeping everything else |
| Follow-up | "Compare the first and third" | Comparison |
| Unknown | "…and lots of natural light" | Search, marked not known |
| Impossible | "5 beds in Manhattan under $900" | Say what to loosen |
| Limit | "Somewhere without many immigrants" | Decline that part, offer alternatives |
| Not ours | "What's a good mortgage rate?" / "Apartments in Toronto" | No search |

`npm test` in `plugin/` checks every built tool through a real MCP client. After that we test in ChatGPT, on the web and on a phone.

## 9. Plan to December 27

| Day | Done when |
|---|---|
| Tue 22 | We know which sites work. Real homes from them are in the table, and `search_homes` answers from it |
| Wed 23 | A search for a new city reads it live. The plugin runs **inside ChatGPT** through a temporary address |
| Thu 24 | More sites, more cities, wrong or missing facts fixed |
| Fri 25 | Map view, `get_area` |
| Sat 26 | On its permanent address. All test prompts run, wording tuned, phone checked |
| Sun 27 | Final run, short video, README, sent |

If time runs short, cut in this order: the skill, `get_area` rent figures, comparison UI (ChatGPT can compare in text). Search, the list and the map stay.

**Not planned:** publishing in OpenAI's plugin directory. It needs a verified identity, legal pages and a review, and it doesn't accept demos. Reviewers can add our address to ChatGPT themselves, or watch the video.

**Needed from alok**

1. The Mac awake while the scraper is being built there.
2. A ChatGPT account that can add a custom MCP server, by Wednesday.
3. A hosting account, by Saturday. Some sites may block a hosting company's address even if they answer a home connection, so running it from the Mac is the backup.

## 10. Picks to challenge

These are my calls, and each can change until its build day.

| Pick | Instead of |
|---|---|
| Homes on the market only | Off-market property records too |
| Homes with missing facts stay in, labelled | Dropping them, as listing filters do |
| List and map | Photo carousel |
| DuckDB inside the TypeScript server | QuackAPI as a separate service between them |
