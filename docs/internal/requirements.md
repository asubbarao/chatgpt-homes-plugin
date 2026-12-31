# Everything asked for, and where it stands

The requirements for the plugin as they stood on 2026-12-22, and what has become of each.
**Done** means built and tested in this repository. **Partial** says what is missing. **Missing** is not built yet.
IDs such as B5 are items of [the plan](../plan.md). When something changes, change its line here in the same commit.

## What it is

| # | Asked for | State | Where |
|---|---|---|---|
| 1 | A ChatGPT plugin: tools that do the work, a skill that tells ChatGPT how, a view in the chat | Done, and run in real ChatGPT on 2026-12-22 | `plugin/src/server.ts`, `plugins/homes/`, `plugin/web/` |
| 2 | Packaged like OpenAI's figma and notion examples | Done: the portable layout and the older one, kept alike by a test. No `.app.json`: a package with one cannot be submitted | `plugins/homes/` |
| 3 | The official TypeScript MCP SDK, with DuckDB behind it | Done | `plugin/src/` |
| 4 | Homes by any criteria: for sale first, to rent as well | Done: rent, buy and every home on record by price, size, lot, type, features (all of them or any of them), what is near, a typed address and minutes by car, bike or foot. Minutes are an estimate from the distance. A typed address has not been tried against the live Census lookup | `plugin/src/homes.ts` |
| 5 | All 50 states | Done: 52 of 52 searches returned homes, and random real homes were found 39 of 39 and 34 of 35 times | `plugin/test/states.mts`, `random.mts` |
| 6 | Real time, nothing nationwide stored for listings | Done | `plugin/src/plan.ts`, `fetch.ts` |
| 7 | Nothing in the running of it needs a person's hands | Partial: a deploy is one command from a signed-in computer, checks itself and goes back by itself | `deploy/railway.sh` |
| 8 | Quack API, with a small set of basic routes on it | Done: every question to DuckDB goes over its routes. Two processes, each with one job: one for everything the plugin asks, one for SQL that ChatGPT writes (alok, 2026-12-30) | [architecture-quack.md](../architecture-quack.md), `db/routes/` |
| 9 | Sitemap, webbed and netquack for reading pages | webbed reads Apartment List, FSBO.com, Coldwell Banker and Xome; netquack takes addresses apart; sitemap files are read with webbed, and tell a search which town a site files a ZIP code under | [stack.md](stack.md) |

## Data

| # | Asked for | State | Where |
|---|---|---|---|
| 10 | Raw pages by source and day; landed whole in a VARIANT; one clean shape; one row per home with every source's facts | Done | `db/1_raw.sql`, `db/2_landed.sql`, `db/3_homes.sql` |
| 11 | Our own reader of as many sites as allow it | Partial: five listing sites and the home records. Zillow, Redfin and 20 others refuse, and are not worked around | `db/sources/` |
| 12 | One adapter per site, joined by a plain UNION ALL | Done | `db/sources/pages.sql` |
| 13 | A rich static dataset of the US, many sources in one transformation | Done: questions about places right 90 of 96 times and the other 6 in no open data | `db/static/` |
| 14 | It alone answers hard questions about places; tables with aggregates at several levels, distances and tags, asked by ChatGPT | Done; since 2026-12-30 the homes of a search can be asked in SQL too | `query_places`, `db/routes/saved.sql`, `db/static/5_derive.sql` |
| 15 | It ships with the server, grows, and refreshes by itself | Partial: a monthly job on GitHub rebuilds the map, checks it and keeps it only if every check passes. It has not run yet: the first run is on 2027-01-02. A new year of a yearly source is found by the loop and taken in by a pull request | `deploy/refresh_map.py`, `.github/workflows/map.yml` |
| 16 | More public datasets for what people ask | Done for the five ranked first: fair rents by ZIP code, railway crossings with quiet zones, mortgage limits, rural loan areas, hospital stars. More are ranked in the research note | [home-seekers.md](../research/home-seekers.md) |
| 17 | `us_address_standardizer` | Partial: set up and tested; matching one home across sites uses our own key | `db/static/standardize.sql`, `db/addresses.sql` |
| 18 | Never `OR` for either/or: `list_has_any` | Partial: choices among tags and kinds use lists. Other conditions, such as "or not known", still use `OR` in 37 lines | `db/` |
| 19 | Know how many homes there should be, and say when an answer is short | Done | `db/5_coverage.sql` |

## Fetching and speed

| # | Asked for | State | Where |
|---|---|---|---|
| 20 | Async, lazy, everything concurrent; no page-at-a-time reading, fixed pauses, shared queue, forced waits or clock in a search | Done | `plugin/src/runner.ts` |
| 21 | A control table of small tasks, and a cache reused by overlapping searches; every cache earns its place, and what rarely changes is stored compressed | Partial: every cache is listed with what it holds and why, the walks are asked once, and saved pages and records are in ZSTD, a third of the size. Left: the three repeats at the end of that page | `db/0_control.sql`, `db/5_coverage.sql`, [caches.md](../caches.md) |
| 22 | The order of a search: place first on the map, homes only for the ZIP codes that fit, exact distance last | Done | `db/6_areas.sql`, `plugin/src/plan.ts` |
<<<<<<< HEAD
| 23 | Fast answers, and a test that catches a slow query | Partial: on the Mac Austin shows its first homes after 1.0 s and is done after 16.3 s, from 3.3 and 33.1. On Modal, from a cold start: Dallas 11 and 41 s, Phoenix 7 and 30 s, Austin near an address 17 and 106 s; a city already read, about 2 s. Every query has a limit since 2026-12-23, a [flame graph](../evaluation/flame.md) shows where the time goes since 12-31, and a big city is read in part first: replayed on saved pages, Austin to buy is done after 9 s, from 43. Forty kinds of question were asked one after another, and the slow ones now answer in parts. Left: planning in one question (S4) | [plan.md](../plan.md), [speed.md](../evaluation/speed.md) |
=======
| 23 | Fast answers, and a test that catches a slow query | Partial: on the Mac Austin shows its first homes after 1.0 s and is done after 16.3 s, from 3.3 and 33.1. On Modal, from a cold start: Dallas 11 and 41 s, Phoenix 7 and 30 s, Austin near an address 17 and 106 s; a city already read, about 2 s. Every query has a limit since 2026-12-23, and a big city is read in part first: replayed on saved pages, Austin to buy is done after 9 s, from 43. Forty kinds of question were asked one after another, and the slow ones now answer in parts. Every setting of DuckDB was tried on 2026-12-30; connections left idle no longer make questions wait. Left: planning in one question (S4) | [plan.md](../plan.md), [speed.md](../evaluation/speed.md) |
>>>>>>> origin/main
| 24 | Stop when a site says no | Done | `plugin/src/fetch.ts` |

## In ChatGPT

| # | Asked for | State | Where |
|---|---|---|---|
| 25 | Homes appear as they land | Done: seen in ChatGPT, 54 homes growing to 432. A list shown by ids alone does not fill in on the live version | `plugin/web/widget.ts` |
| 26 | Use cases and tools planned from OpenAI's documentation | Done | [design.md](../design.md) |
| 27 | A use-case matrix first, then a plan with a test for each item | Done | [plan.md](../plan.md), `plugin/test/plan.test.ts` |
| 28 | A view that makes a good home look like one | Partial: photos first, areas on a map, what is outside the door, compare. Live since 2026-12-22. Homes near any place, and all homes that fit on the map, are live since 2026-12-24 | `plugin/web/` |
| 29 | "More like this", and what an area is like | Done | `plugin/web/widget.ts`, `query_places` |
| 30 | Installed and tested in real ChatGPT | Done: nine runs. The fifth, homes to buy first, passed 13 of 16 steps; two passed in part, and dark mode passed later. The later ones saw its fixes, the switch, a big city and homes not for sale work. Whole conversations also run by themselves before each merge, in a copy of ChatGPT's page | [in-chatgpt.md](../evaluation/in-chatgpt.md) |
| 31 | A free cloud host | Partial: Railway's free trial since 2026-12-23, after Modal's free credit ran out. The trial ends about 2027-01-21, or sooner once $5 is used. After it, alok's MacBook Air, which is set up and answers already | `deploy/railway.sh`, `deploy/mac.sh`, `Dockerfile` |
| 32 | What it can and can't do, strengths first, and build what it can't | Partial: written, and 14 more items built on 2026-12-22. Left with a test: S4. U3 is not needed, as ChatGPT passes on the view's calls. Without a test: S7, S9, B8 | [plan.md](../plan.md) |

## Quality

| # | Asked for | State | Where |
|---|---|---|---|
| 33 | Evaluate every piece, with golden sets | Partial: the 57 `tune` prompts were held as conversations by a model for the first time on 2026-12-24, by a Claude session: 48 passed by their tool calls, and the nine misses name the wording to mend. No judge has read the replies, and ChatGPT's own model needs a paid key | [what was found](../evaluation/prompts-by-claude.md), `plugin/evals/relay.ts` |
| 34 | Telemetry on every part | Partial: every tool call, every fetch and, since 12-30, every question to a database with its time and memory. Missing: how many homes a fetch gave, how big an answer was, whether the view drew | [telemetry.md](../evaluation/telemetry.md) |
| 35 | CI/CD, thorough but minimal, industry standard | Partial: on `main` since 2026-12-22. `npm run verify` runs every check before a merge. GitHub repeats them only by hand or for a tag, because checking every push once used up a month's free minutes; since the repository is public, GitHub charges none. Nothing deploys from GitHub until the server has a lasting host | `.github/workflows/` |
| 36 | A review agent and review skills, chosen from gstack, pstack, thermo-nuclear, ponytail and others | Done; since 2026-12-22 every review also checks the build against the chosen stack; since 2026-12-25 the SQL rules of `asubbarao/duckstack` are rows that a check, a hook, a skill and the reviewer all read, and no SQL in `db/` breaks one that stops a merge | `.claude/`, `plugin/review/sql_rules.json`, [code-review-tools.md](../research/code-review-tools.md) |
| 37 | All code audited with them; SQL audited; TypeScript and Node held to the same standard | Partial: audited, 22 findings; 19 are fixed, among them every one in search and the map and the ways the server could crash or hang | [third review](../reviews/2026-12-22-third.md); [all TypeScript again](../reviews/2026-12-23-code.md), 8 more, fixed |
| 38 | Self-improving: faults found, tested and mended as a routine | Partial: since 2026-12-24 a scheduled Claude session reads every merge, turns each fault into a failing test and mends it; known faults wait as failing tests; `npm run verify` fails on code without a test. Since 2026-12-30 a slow half steps back every three days, reads everything, and bets on at most two ideas, each a failing test. Open until one of its bets is won. GitHub's own weekly jobs are off | [improvement-loop.md](improvement-loop.md), [loop/README.md](../../loop/README.md), `plugin/test/findings.test.ts` |
| 39 | Research: OpenAI's pages, MCP Apps and SDK, DuckDB extensions, what people look for, who to follow | Done, renewed 2026-12-22 | [research](../research/) |
| 40 | OpenAI's and Anthropic's skills installed, so that every session is a plugin specialist | Partial: in pull request 1, not merged | |
| 43 | Whole conversations tested in a browser, and on an iPhone | Partial: conversations run in Chrome's and Safari's engines. The test for iOS's own Safari is written and has not run on it: no Mac at hand has Xcode | [in-chatgpt.md](../evaluation/in-chatgpt.md#by-a-program-before-every-merge) |
| 41 | Submitted by 2026-12-27 | Missing | |
| 42 | Every kind of person who looks for a home, buyers of houses first, investors too | Partial: researched; monthly budget, cash, loans, letting out, rent or buy and two commutes are built. HOA dues, property tax, garage, stories and sale status are read from a home's own page. Words from the listing and days on the market from list pages wait until after the release | [who-is-looking.md](../research/who-is-looking.md), `plugin/src/money.ts` |
