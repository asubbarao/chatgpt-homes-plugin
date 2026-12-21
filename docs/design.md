# Design: a ChatGPT plugin that finds US homes

Rewritten from scratch on 2026-12-21, after reading all 37 pages of OpenAI's [plugin docs](https://developers.openai.com/plugins). It replaces the earlier draft and `docs/plan/01-use-cases.md`. Due 2026-12-27.

Status: **draft for alok to go through**. Nothing described here is built yet unless it says so. Section 6 was redone after alok's first comments: nationwide sources, no schools, and scraping laid out as a choice. The rest of this document assumes option A there.

"HomeFit" is a working name.

## 1. How it works, start to finish

There are two jobs, and they run at different times.

**Job 1: fill a table with homes. We run this ahead of time.**

1. Our loader asks RentCast for homes for rent in Austin.
2. RentCast sends back up to 500 homes **in one call**: address, price, beds, baths, size, location.
3. We save them in a `homes` table in DuckDB, and repeat for homes for sale and for other cities.

**Job 2: answer someone in ChatGPT. This happens live.**

1. A person types: "2-bed rental in Austin under $2,400, near a park, pets ok."
2. ChatGPT reads that and calls our `search_homes` tool with city Austin, 2 beds, max $2,400, near a park, pets.
3. Our server runs a SQL query on **our own table** and sends back the matches. RentCast isn't contacted.
4. ChatGPT picks the best ones and calls our `show_homes` tool, and a list with a map appears in the chat. Each home shows what it meets, what it misses and what isn't known, such as pets.
5. The person says "cheaper". ChatGPT calls `search_homes` again with a lower price, and we query our table again.

So the plugin is a small server with a few tools, a database of homes behind it, and a list and map that ChatGPT can display. ChatGPT does the understanding and the talking.

**Where a scraper would fit.** Job 1 is the part a scraper would do. Something has to fill the table, and either a scraper or a listings API can do it. RentCast has already gathered the homes, so our loader is one web request, not a scraper for each site. The rest of the plugin doesn't care who filled the table, so another source can be added later without redoing it.

**Why 50 free calls is enough.** Calls are used to fill the table, not to search it.

| What happens | RentCast calls |
|---|---|
| Load 10 cities, rent and sale, up to 500 homes each | 20 |
| Load them all again just before we submit, so they're fresh | 20 |
| Left for a reviewer who asks for another city (2 each) | 10, so 5 more cities |
| Every search, "cheaper", map and comparison in a loaded city | **0** |

That is up to 10,000 homes for $0. Past 50 calls in a month it is $0.20 each, so another 50 would cost $10. The next plan is $74 a month for 1,000 calls ([prices](https://www.rentcast.io/api)), which we don't need. A counter in our loader stops at 50 unless alok raises it. Big cities have more than 500 listings, so there we hold only part of them, and the plugin says so.

**What makes it worth using:** each home is checked against everything the person asked for, and nothing they asked for is silently dropped.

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
  P->>C: 2-bed rental in Austin under $2,400, near a park, pets ok
  C->>S: search_homes (area, price, beds, near a park, "pets allowed")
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

A `search_homes` call for the Austin request:

```json
{
  "area": { "city": "Austin", "state": "TX" },
  "looking_to": "rent",
  "must_have": { "max_price_usd": 2400, "min_bedrooms": 2 },
  "near": [{ "kind": "park", "max_miles": 0.5 }],
  "other_wishes": ["pets allowed"]
}
```

One home in the answer (made-up values):

```json
{
  "home_id": "rentcast:example-1",
  "address": "100 Example St, Austin, TX 78704",
  "price_usd": 2250, "price_kind": "monthly_rent",
  "bedrooms": 2, "bathrooms": 1, "sqft": 890,
  "criteria": [
    { "ask": "under $2,400", "result": "met" },
    { "ask": "park within 0.5 mi", "result": "met", "detail": "0.3 mi, straight line" },
    { "ask": "pets allowed", "result": "not_known" }
  ],
  "source": "RentCast", "as_of": "2026-12-21"
}
```

Rules that apply to all five:

- **They only read.** Each is marked `readOnlyHint: true`, `destructiveHint: false`. OpenAI requires all three hints, so `openWorldHint` is set too: `false`, because the tools query our own bounded collection. An on-demand fetch from RentCast makes that arguable, so recheck it before any directory submission.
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

- **No photos.** RentCast's documented listing fields don't include any (option B or C in section 6 would change this). OpenAI says carousel items should always have an image, so we use a list with a map, not a carousel or grey photo boxes.
- ChatGPT's own fonts and colours, light and dark, phone and desktop. Met / missed / not known use words and icons, never colour alone.
- The widget appears above ChatGPT's text, so the text adds judgement and doesn't repeat the list.

The clickable version of this flow is the next step after this document.

## 6. Where the homes come from

**Open decision, alok's to make.** The plugin has to cover the whole country. There are three ways to get there.

| | A. Listings API (recommended) | B. Reseller with photos | C. Our own scraper |
|---|---|---|---|
| What it is | [RentCast](https://developers.rentcast.io/reference/property-listings): one API for listings and property records | A service such as [RealtyDataAPI](https://realtydataapi.com/) that advertises MLS listings with photos | We read Zillow, Redfin and Craigslist pages ourselves |
| Coverage | Nationwide: homes for sale and rent, plus 150+ million property records | US and Canada, as advertised | Whatever those sites show |
| Photos and descriptions | No | Photos, as advertised | Yes |
| Allowed? | Its [terms](https://www.rentcast.io/terms-api) appear to allow storing and public display (read through a summary) | Unclear. It doesn't name where its listings come from | No, see below |
| Work before the 27th | Small: one API to call | Small | Most of the week, one scraper per site, and it can break at any time |
| Cost | 50 calls a month free, then $0.20 each ([prices](https://www.rentcast.io/api)) | From $9, as advertised | Our time, and possibly paid proxies |

**What the sites say about scraping**

- **Zillow** bans automated queries and scraping in its terms ([excerpt](https://conductatlas.com/platform/zillow/zillow-terms-of-use/provision/CA-P-032398/prohibition-on-automated-scraping-and-queries/)), and it runs bot blocking ([overview](https://scrapeops.io/websites/zillow), from a company that sells scraping tools).
- **Craigslist** bans it, and its [terms](https://www.craigslist.org/about/terms.of.use/en) set damages of $3,000 a day for reusing its content. It won a [$60 million judgment](https://newmedialaw.proskauer.com/2017/04/17/craigslist-garners-60-million-judgment-against-radpad-in-scraping-dispute/) against RadPad, a rental site.
- **Redfin** is [reported](https://conductatlas.com/platform/redfin/redfin-terms-of-use/prohibition-on-automated-scraping/) to ban it too. Its [terms page](https://www.redfin.com/about/terms-of-use) wouldn't load for us, so this isn't confirmed at the source.
- **OpenAI** says plugins must not scrape without authorization ([guideline 3.5](https://developers.openai.com/plugins/plugin-guidelines)). That is checked when a plugin is submitted to its directory. We aren't submitting, so nobody reviews this demo, but the rule is easy for a reader of this repo to look up.

If C is chosen, it means low-volume reading of public pages, stopping when a site blocks us. We would not build ways around CAPTCHAs or blocks, so some searches would fail.

**Zillow and Redfin without scraping:** every home can carry a "See photos on Zillow" link that opens a Zillow search for its address. We copy nothing. The link format still needs testing.

### If we go with A

| Source | Gives us |
|---|---|
| **RentCast listings** | Homes for sale and rent now, anywhere in the US |
| **RentCast property records** | Homes not on the market, and extra facts such as garage, cooling or pool where recorded |
| **Overture Maps** | Parks, groceries and transit |
| **Census, HUD** | Typical rents and values |
| **OpenFreeMap** | The map background |

No city gets special treatment. The previous draft leaned on Philadelphia because the first prototype happened to use that city's free records. That is gone, and so are schools and the USA Structures building data.

**Loading:** ten cities are loaded ahead of time (section 1 has the call budget). If someone asks for a city we don't hold, we load it then, which takes a little longer that once. Every home shows the date we got it. If the free calls run out, people still search everything already saved, and the plugin says which cities it has.

**Gaps:** RentCast's listing examples don't show garage or pets, so those will often be "not known" in a list. When someone opens one home and calls are left, we can look up its property record for extra facts such as a garage.

## 7. Architecture

```mermaid
flowchart LR
  P[Person] --> C[ChatGPT]
  C -->|calls tools over HTTPS| S["TypeScript server<br/>official MCP SDK<br/>/mcp"]
  C --> W[Widget in the chat]
  W -->|asks ChatGPT to call a tool| C
  W --> M[OpenFreeMap tiles]
  subgraph One container
    S -->|local only| Q["DuckDB + QuackAPI<br/>search written in SQL"]
    Q --> DB[(homes, places, area facts)]
  end
  Q -->|loads a city, once| R[RentCast]
  B[Loaded ahead of time] --> DB
  B --- O[Overture, Census, HUD]
```

| Piece | Pick | Why |
|---|---|---|
| Server | TypeScript, official MCP SDK | Your choice. It checks inputs, calls the database and shapes answers, and holds no search logic |
| SDK versions | `@modelcontextprotocol/sdk` 1.x with `ext-apps` pinned to `~1.7.5` | Matches OpenAI's samples, so their code works as written. A plain install pulls two versions that don't work together, so the pin matters |
| Search and data | DuckDB with QuackAPI routes | Your leaning. All matching is SQL in one place. QuackAPI listens only inside the container and has no route that runs arbitrary SQL |
| If QuackAPI gets in the way | Call DuckDB directly from TypeScript, same SQL | The routes haven't run under QuackAPI yet. We find out on day one |
| Distance | DuckDB's `spatial` extension | "Within half a mile of a park" |
| Widget | React, MapLibre for the map | Standard choices, one bundled file |
| Hosting | One container with a small disk and a permanent HTTPS address | The widget's web origin is derived from the server's exact URL, so the address has to be settled early |
| `sitemap`, `webbed`, `netquack`, `dns` | Not in the running plugin | They read web pages, and under option A home data doesn't come from web pages. Option C would use them. `sitemap` and `webbed` did the work of reading OpenAI's docs |
| `duckdb-mcp` | Not now | A second MCP layer between our server and the database adds a hop and no feature |

**Speed:** searches of saved cities should take a few hundred milliseconds, the point past which OpenAI says a UI starts to feel slow. The first search of a new city waits on RentCast. ChatGPT shows a "Searching homes…" message meanwhile.

**When something breaks:** if RentCast is down or over budget, people get saved results plus a sentence saying so. An unknown home id returns a clear message, never an empty widget.

**Secrets:** the RentCast key stays on the server. It never reaches ChatGPT or the widget.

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

Before ChatGPT, every tool is tested with MCP Inspector, OpenAI's suggested test page. Then in ChatGPT, on the web and on a phone.

## 9. Plan to December 27

| Day | Done when |
|---|---|
| Tue 22 | Project skeleton runs. DuckDB, QuackAPI and `spatial` confirmed working together. One real RentCast response checked against section 6 and saved |
| Wed 23 | `search_homes` and `get_home` give right answers in Inspector, including not known and no results |
| Thu 24 | `show_homes` list is visible **inside ChatGPT** through a temporary address |
| Fri 25 | Full-screen map, comparison, `get_area` |
| Sat 26 | On its permanent address. All test prompts run, wording tuned, phone checked |
| Sun 27 | Final run, short video, README, sent |

If time runs short, cut in this order: the skill, `get_area` rent figures, comparison UI (ChatGPT can compare in text). Search, the list and the map stay.

**Not planned:** publishing in OpenAI's plugin directory. It needs a verified identity, legal pages and a review, and it doesn't accept demos. Reviewers can add our address to ChatGPT themselves, or watch the video.

**Needed from alok**

1. A choice in section 6. For option A, a free RentCast API key by Tuesday; without it there are no homes to search.
2. A ChatGPT account that can add a custom MCP server, by Thursday.
3. A hosting account, by Saturday.

## 10. Picks to challenge

These are my calls, and each can change until its build day.

| Pick | Instead of |
|---|---|
| Homes on the market first, off-market records as the fallback | Off-market records only |
| Ten cities loaded ahead, any other US city on request | Loaded cities only |
| Homes with missing facts stay in, labelled | Dropping them, as listing filters do |
| List and map | Photo carousel |
| QuackAPI beside the TypeScript server | DuckDB called directly from TypeScript |
