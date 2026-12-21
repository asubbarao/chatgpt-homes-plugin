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
| Scraper | `db/` | Works for rentals from Zumper and Apartment List |
| Plugin starts the scraper by itself | `plugin/src/loader.ts` | Written, not yet run against the live sites |
| Homes for sale | | No working source yet |
| Map view, `get_area` | | After that |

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
| `search_homes` | The person describes homes they want, or changes a search | `area`, `looking_to` (rent, buy, either), `must_have`, `nice_to_have`, `near`, `other_wishes` | Up to 50 homes with met / missed / not known, the total, and what to loosen if nothing fits | No |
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
  "other_wishes": ["pets allowed"]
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
    { "ask": "pets allowed", "result": "not_known" }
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

**One small piece per site.** Each site has its own file in `db/sources/` that turns its page into our common columns. If a site changes its layout, one file breaks and the others keep working. Adding a site means adding a file.

**Read, save, then parse.** Every page is saved exactly as it arrived before anything reads it. Building and testing run on the saved pages, so development uses no live requests.

**On demand, at most once a day per city.** A search for a city whose pages are older than 24 hours triggers a new read. Every home carries the date it was read.

**The same home on two sites shows once.** We match on address, ZIP and bedrooms, and keep the copy with a photo and the most facts.

**What each site did on 2026-12-21** (one plain request each, from alok's Mac)

| Site | Result |
|---|---|
| Zumper | Works. 25 buildings a page, with price ranges, location, photos and amenities |
| Apartment List | Works. About 45 buildings a page with up to three priced units each, photos and six amenities. No map location, baths or size |
| Zillow, Trulia, HotPads, Movoto | Refused the city page (403) |
| Compass | Bot check, empty page |
| Redfin, Rent.com, Apartments.com, Homes.com | Refused even `robots.txt` (429 or 403) |
| Realtor.com, HUD Homestore | `robots.txt` disallows everything |
| Craigslist | Not tried: its [terms](https://www.craigslist.org/about/terms.of.use/en) set damages of $3,000 a day |

So rentals work and homes for sale have no source yet. We read the first three pages per site and city. That is a sample, not every listing.

**Ranges.** Zumper lists a building as a range, such as 1 to 3 beds at $1,775 to $3,028, without saying which price goes with which size. If the budget falls inside the range, the price counts as "not known", never as met.

**Limits we keep**

- One request at a time per site, seconds apart, only on pages the site's `robots.txt` allows.
- No CAPTCHA solving, no proxies, no pretending to be a person's browser. A site that blocks us is dropped.
- No agent or owner names, phones or emails. Each home links back to the page it came from.
- Saved pages and the database stay out of the repo.

**The risk being taken.** Zillow's terms [ban scraping](https://conductatlas.com/platform/zillow/zillow-terms-of-use/provision/CA-P-032398/prohibition-on-automated-scraping-and-queries/), and other sites' terms may too. OpenAI's [guideline 3.5](https://developers.openai.com/plugins/plugin-guidelines) bars it for plugins in its public directory. This is a take-home that isn't being submitted there. Publishing it would mean replacing the scraped sources with licensed ones, which the one-file-per-site design allows.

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
| Scraper | DuckDB SQL with `shellfs`, `webbed`, `html_query` and QuackAPI's `selfdispatch` | Your extensions, the same way the docs crawl was done |
| Distance | Plain SQL | "Within 2 miles of downtown" |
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
