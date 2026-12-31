# Architecture: finding a US home in ChatGPT

As built on 2026-12-22, with its figures brought up to date on 2026-12-25. This says what the pieces are, how they fit and why.

## 1. In one minute

Somebody says what they want in their own words: "a 2-bedroom under $2,400, walkable, by a train, near a lake or the beach". The plugin gives ChatGPT two things it does not have by itself:

- **A map of the whole country that it can question.** 2.7 million places and what 33,748 ZIP codes, 84,119 neighborhoods, 32,058 cities and 3,144 counties are like, worked out ahead of time and shipped with the server. An answer takes well under a second and fetches nothing.
- **Today's homes.** Listings are read live from the listing sites, only for the ZIP codes that can fit, and merged so that each home carries what every site and its public record say about it.

ChatGPT does the understanding and the talking. We supply facts, and a list, map and comparison to look at them. We run no language model.

```mermaid
flowchart LR
  P([Person]) <--> C[ChatGPT]
  C -->|"about places"| M
  C -->|"about homes"| H
  C -->|"show it"| V[Areas, list, map, comparison<br/>drawn in the chat]
  subgraph S["One server: TypeScript, and DuckDB in processes of its own"]
    M[("The map")]
    Q["SQL that ChatGPT writes<br/>a process of its own"] --> M
    D -->|"the homes of one search, as a file"| Q
    H["Search"] --> D[("Homes<br/>merged when asked")]
    H -->|"nearest school, park, station"| M
    F["Fetching<br/>many small tasks at once"] --> D
    H --> F
  end
  F <--> L["5 listing sites,<br/>home records, Census geocoder"]
  V <-->|"more homes as they land"| H
```

## 2. What it can answer

| Someone says | What happens |
|---|---|
| "2-bed rentals in Austin under $2,400, pets ok" | `search_homes` on the live sites, then `show_homes` |
| "Near a big public high school, with parks and a grocery, anywhere in Travis County" | `find_areas` picks the ZIP codes from the map, and only those are searched |
| "Walkable, by a train, out of flood zones, near a beach **or** a lake" | `query_places`: one question to the tags finds 158 ZIP codes in 16 states |
| "Where in Denver should I live, near a train and a park?" | `find_areas` or `query_places`, then `show_areas`: the areas on a map, what each is like, and a button for the homes there |
| "Like 78704 in Austin, but cheaper" | `query_places` on the table of similar ZIP codes: 75063 and 75206 in Dallas and 28209 in Charlotte, where the middle home is worth about $300,000 less |
| "How does this ZIP code compare with the rest of Texas?" | `query_places` on ranks and ranges |
| "Cheaper, and it must have a garage" | The search again with everything kept. What was read today is not read again |
| "More like the second one" | The list finds homes of the same kind and size, at about the same price, close by |
| "Compare the first and third" | `compare_homes`: side by side on their own requirements, what differs first |
| "$2,900 a month all in, $30,000 saved, around Columbus" | `work_out_costs` finds the highest price for that, then `search_homes` with it |
| "Would the second one pay for itself if I let it out?" | `work_out_costs`: cash flow and cap rate, with what was assumed |
| "I work at the hospital, my husband downtown, 30 minutes each" | `search_homes` with `near` and `also_near`, each with its own limit |
| "Every home on this street, for sale or not" | `search_homes` with `looking_to: any`, from public home records |

Homes can be asked for by price, bedrooms, bathrooms, size, year built, type, street, 30 features, distance from any named place, and distance to 32 kinds of place. Anything else a person wishes for is kept in their words and reported as not known, so that nothing they said is lost.

## 3. The order of a search

Narrow the place first, fetch homes last.

1. **ChatGPT** works out what the person means.
2. **The map** answers everything about places and returns a few ZIP codes, with the reason for each. No home is involved.
3. **The listing sites** are asked for those ZIP codes alone, and only for what they can filter on themselves: price, bedrooms, type.
4. **Exact distances** are measured from each home that comes back.
5. **The list** appears with the first homes that fit and fills in as more arrive.

A city or ZIP code named outright skips step 2.

```mermaid
sequenceDiagram
  actor P as Person
  participant C as ChatGPT
  participant S as Server
  participant W as List in the chat
  participant L as Listing sites
  P->>C: walkable, by a train, near a lake or the beach, 2 beds under $2,400
  C->>S: query_places or find_areas
  S-->>C: ZIP codes that fit, and why (no fetching)
  C->>S: search_homes (those ZIP codes, 2 beds, $2,400)
  S->>L: every first page at once
  L-->>S: pages land one by one
  S-->>C: the first homes that fit, what is still loading, a marker
  C->>S: show_homes (chosen homes, the marker)
  S-->>W: list and map
  W->>S: homes_updates (since the marker)
  S-->>W: only what is new, until all has landed
  C-->>P: a sentence or two of judgement
```

## 4. The map

Built once from public data by `db/static/`: Census, Department of Education, transit feeds, USDA, FEMA, EPA, NOAA, FBI and Overture Maps. One transformation (`4_build.sql`) puts all of it into one dataset. A second (`5_derive.sql`) does the aggregating, so that a question is a lookup and not a calculation. Sources, terms and how to rebuild it are in [db/static/README.md](../db/static/README.md).

### The same facts at every level

| Level | Areas |
|---|---|
| Neighborhood (Census tract, about 4,000 people) | 84,119 |
| ZIP code | 33,748 |
| City | 32,058 |
| Town | 24,694 |
| School district | 13,292 |
| County | 3,144 |
| State, and the country | 51 and 1 |

Facts are measured on small dots, one for each Census block group, and averaged by the people who live there, so empty land counts for nothing.

### The tables ChatGPT asks

| Table | Rows | One row for each | Good for |
|---|---|---|---|
| `areas` | 191,107 | area, 113 columns | what a place is like: money, homes, commute, walkability, risk, weather, distances, counts and `tags` |
| `nearby` | 948,825 | ZIP code and kind of place | the nearest five by name, and how many within 1, 3, 5 and 10 miles |
| `places` | 2,666,115 | place, 38 kinds | every school, station, park, restaurant, gym and so on |
| `ranks` | 4,413,996 | area and fact, 99 facts | its place in the state and in the country, 0 to 100 |
| `ranges` | 15,687 | fact, level and state | what is low, usual and high there, so that "cheap" means cheap for that state |
| `alike` | 235,610 | ZIP code and one like it | "a place like this, but" |
| `tags`, `dictionary` | | tag; column | what each word and column means, read by ChatGPT before it asks |

### Tags: either, all, none

Each area carries a list of labels, out of 53, such as `walkable`, `by_the_train`, `near_beach`, `low_property_tax`. The rule behind each label is written once, in `5_derive.sql`, and shown in `tags`. A question is asked of the list, **never with OR**:

```sql
SELECT zip_code, city, state, home_value
FROM areas
WHERE kind = 'zip'
  AND list_has_all(tags, ['walkable', 'by_the_train', 'no_flood_zone'])  -- all of these
  AND list_has_any(tags, ['near_beach', 'near_lake'])                    -- either of these
ORDER BY home_value
```

For one of several plain values it is `IN (...)`. To rule something out, also ask that its fact is known: an area whose police report nothing has no `high_crime_town` label either. `npm run review -- sql` points at any new `OR` in our own SQL.

### Two ways to ask

- **`find_areas`** takes a form: kinds of place and how near, facts with limits, a school district, around a spot. It returns ZIP codes ready for a search, with reasons. Most requests need only this.
- **`query_places`** takes one `SELECT` that ChatGPT writes, for whatever a form cannot hold: most and least, comparisons, counts, similar places, other levels than ZIP codes. With the `homes_table` of a search it also asks about all the homes that fit: the middle price by ZIP code, or which are priced under what is typical there.

## 5. The homes

```mermaid
flowchart TB
  A["Pages as they came<br/>kept by site and day"] -->|"one adapter per site, same columns"| B["Listings<br/>one row per listing, dated,<br/>with everything the site said"]
  R["Public home records<br/>one file per ZIP code"] --> C
  B -->|"same address, or same building"| C["Homes<br/>one row per real home,<br/>with every source's facts"]
  M[("The map")] -->|"distance"| C
```

| Step | Where | What it does |
|---|---|---|
| Raw | `db/1_raw.sql` | Keeps each page untouched, so a better parser can be run on it again without asking the site |
| Landed | `db/2_landed.sql`, `db/sources/` | One adapter per site gives the same columns; `UNION ALL` joins them. All a site says is kept in `facts` (a `VARIANT`), so a new field needs no change. Contact details are removed before anything is stored |
| Merged | `db/3_homes.sql`, `db/addresses.sql` | Listings of one home on several sites become one home. Nothing merged is stored: it is worked out when asked, from whatever has landed |
| Coverage | `db/5_coverage.sql` | What each site says it has against what was read, and home records against the Census count |

**Why merge.** One site gives a price and a spot, another says there is a garage, the public record knows the year and the size. Together they answer "garage, built after 2000, near a train", which none of them could alone.

**How two listings are known to be one home.** An address becomes a key in five parts: house number, street name, kind of street, direction, unit. Two keys must agree on number, kind and unit; the name may be off by a letter if both stand at the same spot. 98 labelled pairs check this in `npm run verify`. Price always stays with the site that gave it.

**Sources.** To rent: Apartment List, Rentable. To buy: Xome, Coldwell Banker, FSBO.com. The live server does not read Apartment List, which turned down requests from a cloud server (`HOMES_CLOSED_SOURCES`), and its answers say so. Home records: RealEstateDataset.com. Locations: the Census geocoder. A new site is one file in `db/sources/` ([how](../db/sources/README.md)).

## 6. Fetching

Every fetch is one row in a control table (`fetch_tasks`), and nothing is fetched any other way.

- **Planned** (`plan.ts`): a search becomes small tasks, one per page or ZIP code. What is still fresh is left out, and so is a narrower question than one already answered in full.
- **All at once** (`runner.ts`): each task starts the moment it is asked for. The only limit is how many requests one site may have open. There are no fixed pauses, no queue shared by searches and no clock inside a search.
- **Independent:** each task writes only its own rows. When one site fails, homes from the others still arrive.
- **Answered early:** the search answers at the first landing that brings a home that fits. The list then asks for what is new since its marker.
- **Kept:** listings for a day, home records and locations for 30.
- **Polite:** only pages that `robots.txt` allows, and never dressed up as a person's browser. A site that says no is left alone for as long as it asks, or a day.

## 7. The tools

| Tool | For | Called by |
|---|---|---|
| `find_areas` | ZIP codes that fit a description, with reasons | ChatGPT |
| `describe_places` | What the map's tables and columns mean | ChatGPT |
| `query_places` | One `SELECT` over the map, and over all the homes of a search | ChatGPT |
| `search_homes` | Homes with each requirement met, missed or not known, and what to give up when nothing fits | ChatGPT |
| `get_home` | Everything on file about one home, with source and date | ChatGPT |
| `show_homes` | Draws the list and map | ChatGPT |
| `compare_homes` | Draws two to four homes side by side | ChatGPT |
| `show_areas` | Draws areas on a map, for somebody still choosing where to live | ChatGPT |
| `work_out_costs` | The highest price a budget allows, the monthly cost, letting out, rent against buying | ChatGPT |
| `homes_updates` | Homes that landed since | the list |
| `home_details` | Homes in full | the list |
| `map_places` | Schools, stations, parks and shops inside the map's edges, or the places of a name | the map |
| `homes_on_map` | Where all the homes that fit are, also those not on the list | the map |

- **Searching and showing are apart**, so ChatGPT can choose before anything is drawn. OpenAI's [UI guide](https://developers.openai.com/plugins/build/chatgpt-ui) makes the same split, with homes as its example.
- **All tools only read**, and say so. The ones that reach the listing sites say that too.
- **The server remembers no conversation.** "Cheaper" sends the whole search again, so there are no accounts and nothing about the person is stored.
- **ChatGPT gets one short line per home**; the full facts go only to the view. That keeps the chat quick and its answers short. Only of the two to four homes it is to choose between does it also get the fee, the tax, the days on the market and the status.
- **The skill** ([find-homes](../plugins/homes/skills/find-homes/SKILL.md)) tells ChatGPT the order of section 3 and what never to claim.

## 8. What people see

One page (`plugin/web/`), plain TypeScript with MapLibre, in ChatGPT's own fonts and colors, light and dark, phone and desktop.

- **In the chat:** a map with numbered pins and the best homes, each with its price, size, what it meets, misses or does not say, and a line of what is outside its door: the nearest café, park, station or shop, by name and distance.
- **Full screen:** the map beside the list, or beside one home, with layers for schools, trains, parks and shops. All homes that fit are on it: those not on the list as small marks, bunched where they would cover each other.
- **Near a place:** a place pressed on the map or written down gets a circle, from a quarter mile to ten miles, and the list holds the homes inside. When more fit than anybody reads through, the list offers one more wish and says how many homes it leaves.
- **Comparison:** one column per home, one row per requirement, differences first.
- **While loading:** the list is usable at once and grows by itself.
- **Nothing fits:** which requirement rules out the most homes, and a button to search without it.
- **The chat knows what is on screen,** so "tell me about the third one" works after the list has changed.

In the view, "More like this" looks for homes like one, "New search" starts over with a place, a price and bedrooms (or hands the person's own words to ChatGPT), and the last eight searches can be gone back to. What was asked is kept in the browser only (`plugin/web/searches.ts`), never the homes: the server reads each listing page once a day, so asking again costs no fetching.


## 9. Why the answers can be trusted

- **Met, missed, not known.** A home that fails a must-have is left out. One that does not say stays, lower down, and is labelled.
- **How much was read.** Every answer carries what each site says it has against what we read, and says so when it falls short.
- **Source and date** on every home, with a link to the page it came from.
- **Typical is not measured.** A fact about a ZIP code is never presented as a fact about a home.
- **Fair housing.** No tool searches, ranks or describes a place by who lives there. Income and schooling are not in the tables that ChatGPT can ask.

## 10. Safety

| Risk | What stands in the way |
|---|---|
| SQL written by a model | It runs in a Quack API process of its own, which can open only the map's files and the homes a search saved for it: no network, no settings, one `SELECT` checked by DuckDB's own parser and refused if it calls a function that acts or reads a file, 200 rows, 10 seconds |
| Text from listing pages | It reaches SQL as values and the view as text, never as code |
| Commands | `curl` is started with quoted arguments; addresses come from our own adapters |
| Other web pages calling the server | Only our own and ChatGPT's origins are answered |
| Logs | One JSON line per call with counts and times; never what was asked, an address or a home |

Some questions use far more memory than DuckDB's own limit, so the system caps what that process can have at all: such a question fails by itself and everything else goes on answering ([architecture-quack.md](architecture-quack.md)).

## 11. Checks, deploy, logs

- **Before every merge (`npm run verify`), and on GitHub by hand or for a tag:** types, lint, tests without the network (the SQL, the search, every tool through a real MCP client, golden places and address pairs), then the real server over HTTP and the map's 96 questions.
- **Every Monday, once it is switched on again:** a few live searches, and MCPJam's checks of the live server as an MCP server and in ChatGPT.
- **On demand:** the golden conversations through a model. An OpenAI model needs a paid key, so a Claude session holds them instead: [48 of the 57 kept for tuning passed](evaluation/prompts-by-claude.md). What ChatGPT itself does with the tools is [tried by hand in ChatGPT](evaluation/in-chatgpt.md).
- **Code review:** `npm run review` prints leads, and the `code-reviewer` agent proves or drops them.
- **Deploy:** one container on Railway with a permanent address, put there by `deploy/railway.sh`. DuckDB's extensions are in its image, the map and the homes that were read are on a volume, so they are still there after a sleep. One machine on purpose, so that a list always asks the server that is reading for it.
- **Logs:** read with DuckDB, like everything else ([telemetry.md](evaluation/telemetry.md)).

## 12. Decisions

| Decision | Why |
|---|---|
| Read listings live, store none nationwide | Prices and availability change daily; what is near a home does not |
| Ship the map with the server | Questions about places need no network and cannot be rate-limited |
| Aggregate ahead of time, at every level | ChatGPT asks simple questions of flat tables, and gets them right more often than long ones |
| Tags as a list on each area | "All of", "any of" and "none of" are each one function, with no OR |
| Let ChatGPT write SQL over the map | No form can hold every question about a place |
| DuckDB as a server of its own, behind Quack API routes | **Decided on 12-22 and 12-23:** never call DuckDB directly, and use Quack API where it does what the rest cannot, inside a design that holds up as a whole. See [architecture-quack.md](architecture-quack.md) |
| One adapter per site, joined by `UNION ALL` | A site that changes breaks one file, and a new one adds one |
| Official TypeScript MCP SDK 2 and MCP Apps 2 | The standards ChatGPT implements; other MCP clients work too |

## 13. Bounds

- Distances are straight lines, not travel times.
- Large listing sites that refuse automated reading are not read, and most of the five we do read forbid it in their terms. That is a choice for this demo; a public release would swap them for licensed feeds, which changes one adapter each.
- One server on a small machine: many people asking for new cities at once wait for each other, and at most 60 new cities are read a minute.
- It has been run inside ChatGPT on a Free account in Chrome only: at a phone's width but not on a phone ([the runs](evaluation/in-chatgpt.md)).
