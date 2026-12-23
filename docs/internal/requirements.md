# Everything asked for, and where it stands

Every request alok made in the project chat and its threads up to 2026-12-22 19:00 UTC, in their words where short.
**Done** means built and tested in this repository. **Partial** says what is missing. **Missing** is not built yet.
IDs such as B5 are items of [the plan](../plan.md). When something changes, change its line here in the same commit.

## What it is

| # | Asked for | State | Where |
|---|---|---|---|
| 1 | A ChatGPT plugin: tools that do the work, a skill that tells ChatGPT how, a view in the chat | Done, and run in real ChatGPT on 2026-12-22 | `plugin/src/server.ts`, `plugins/homes/`, `plugin/web/` |
| 2 | Packaged like OpenAI's figma and notion examples | Partial: `.app.json` needs an id that comes from registering the app | `plugins/homes/` |
| 3 | The official TypeScript MCP SDK, with DuckDB behind it | Done | `plugin/src/` |
| 4 | "Find homes with any criteria", not only homes for sale | Done: rent, buy and every home on record by price, size, lot, type, features (all of them or any of them), what is near, a typed address and minutes by car, bike or foot. Minutes are an estimate from the distance. A typed address has not been tried against the live Census lookup | `plugin/src/homes.ts` |
| 5 | All 50 states | Done: 52 of 52 searches returned homes, and random real homes were found 39 of 39 and 34 of 35 times | `plugin/test/states.mts`, `random.mts` |
| 6 | Real time, nothing nationwide stored for listings | Done | `plugin/src/plan.ts`, `fetch.ts` |
| 7 | alok runs nothing | Standing rule | |
| 8 | quackapi, with "the simple fundamental" routes on it | Done: every question to DuckDB goes over its routes, for the map, the homes and fetching | [architecture-quack.md](../architecture-quack.md), `db/routes/` |
| 9 | Sitemap, webbed and netquack for reading pages | webbed reads Apartment List, FSBO.com, Coldwell Banker and Xome; netquack takes addresses apart; sitemap files are read with webbed, but the plan of a search does not use them yet | [stack.md](stack.md) |

## Data

| # | Asked for | State | Where |
|---|---|---|---|
| 10 | Raw pages by source and day; landed whole in a VARIANT; one clean shape; one row per home with every source's facts | Done | `db/1_raw.sql`, `db/2_landed.sql`, `db/3_homes.sql` |
| 11 | Our own reader of many sites, "every source" | Partial: five listing sites and the home records. Zillow, Redfin and 20 others refuse, and are not worked around | `db/sources/` |
| 12 | One adapter per site, joined by a plain UNION ALL | Done | `db/sources/pages.sql` |
| 13 | A rich static dataset of the US, many sources in one transformation | Done: questions about places right 90 of 96 times and the other 6 in no open data | `db/static/` |
| 14 | It alone answers hard questions about places; tables with aggregates at several levels, distances and tags, asked by ChatGPT | Done | `query_places`, `db/static/5_derive.sql` |
| 15 | It is "always being included, upgraded", and refreshes by itself | Partial: a job rebuilds the map, checks it and keeps it only if every check passes, and the server starts with the newest one. The first run on Modal failed in its downloads and is mended; the weekly schedule starts after the first good run. A new year of a yearly source is found by the loop and taken in by a pull request | `deploy/refresh_map.py`, `deploy/modal_app.py` |
| 16 | More public datasets for what people ask | Done for the five ranked first: fair rents by ZIP code, railway crossings with quiet zones, mortgage limits, rural loan areas, hospital stars. More are ranked in the research note | [home-seekers.md](../research/home-seekers.md) |
| 17 | `us_address_standardizer` | Partial: set up and tested; matching one home across sites uses our own key | `db/static/standardize.sql`, `db/addresses.sql` |
| 18 | Never `OR` for either/or: `list_has_any` | Partial: choices among tags and kinds use lists. Other conditions, such as "or not known", still use `OR` in 37 lines | `db/` |
| 19 | Know how many homes there should be, and say when an answer is short | Done | `db/5_coverage.sql` |

## Fetching and speed

| # | Asked for | State | Where |
|---|---|---|---|
| 20 | Async, lazy, everything concurrent; no page-at-a-time reading, fixed pauses, shared queue, forced waits or clock in a search | Done | `plugin/src/runner.ts` |
| 21 | A control table of small tasks, and a cache reused by overlapping searches | Done | `db/0_control.sql`, `db/5_coverage.sql` |
| 22 | The order of a search: place first on the map, homes only for the ZIP codes that fit, exact distance last | Done | `db/6_areas.sql`, `plugin/src/plan.ts` |
| 23 | "Why is it slow", and make it fast | Partial: on the Mac Austin shows its first homes after 1.0 s and is done after 16.3 s, from 3.3 and 33.1. On Modal, from a cold start: Dallas 11 and 41 s, Phoenix 7 and 30 s, Austin near an address 17 and 106 s; a city already read, about 2 s. Left: planning in one question (S4) | [plan.md](../plan.md) |
| 24 | Stop when a site says no | Done | `plugin/src/fetch.ts` |

## In ChatGPT

| # | Asked for | State | Where |
|---|---|---|---|
| 25 | Homes appear as they land | Done: seen in ChatGPT, 54 homes growing to 432. A list shown by ids alone does not fill in on the live version | `plugin/web/widget.ts` |
| 26 | Use cases and tools planned from OpenAI's documentation | Done | [design.md](../design.md) |
| 27 | A use-case matrix first, then a plan with a test for each item | Done | [plan.md](../plan.md), `plugin/test/plan.test.ts` |
| 28 | A view that says "oh, this is a nice place" | Partial: photos first, areas on a map, what is outside the door, compare. Live since 2026-12-22; alok has not said yet what they think | `plugin/web/` |
| 29 | "More like this", and what an area is like | Done | `plugin/web/widget.ts`, `query_places` |
| 30 | Installed and tested in real ChatGPT | Done: four runs. The last, on `df5d782`, passed every step it tried again, comparing without naming Homes among them | [in-chatgpt.md](../evaluation/in-chatgpt.md) |
| 31 | A free cloud host | Partial: Modal, live since 2026-12-22. Modal disabled the workspace on 2026-12-23 at 00:12 UTC, and the reason is not known yet | `deploy/modal_app.py` |
| 32 | What it can and can't do, strengths first, and build what it can't | Partial: written, and 14 more items built on 2026-12-22. Left with a test: S4. U3 is not needed, as ChatGPT passes on the view's calls. Without a test: S7, S9, B8 | [plan.md](../plan.md) |

## Quality

| # | Asked for | State | Where |
|---|---|---|---|
| 33 | Evaluate every piece, with golden sets | Partial: everything but the 83 prompts, which no model has run. They need an OpenAI key | [evaluation](../evaluation/README.md) |
| 34 | Telemetry on every part | Partial: every tool call and every fetch. Missing: the steps inside a search, how many homes a fetch gave, how big an answer was, whether the view drew | [telemetry.md](../evaluation/telemetry.md) |
| 35 | CI/CD, thorough but minimal, industry standard | Partial: on `main` since 2026-12-22. `npm run verify` runs every check before a merge. GitHub repeats them only when a draft is marked ready, by hand or for a tag, because checking every push used up the month's free minutes. Nothing deploys from GitHub until the server has a lasting host | `.github/workflows/` |
| 36 | A review agent and review skills, chosen from gstack, pstack, thermo-nuclear, ponytail and others | Done; since 2026-12-22 every review also checks the build against the chosen stack | `.claude/`, [code-review-tools.md](../research/code-review-tools.md) |
| 37 | All code audited with them; SQL audited; TypeScript and Node "pristine" | Partial: audited, 22 findings; 19 are fixed, among them every one in search and the map and the ways the server could crash or hang | [third review](../reviews/2026-12-22-third.md) |
| 38 | Self-improving: "you should be able to just continually be improving it" | Partial: running on `main` since 2026-12-22; its first run opened an issue about newer Census data. Reading the logs of the live server needs a Modal token | [improvement-loop.md](improvement-loop.md) |
| 39 | Research: OpenAI's pages, MCP Apps and SDK, DuckDB extensions, what people look for, who to follow | Done, renewed 2026-12-22 | [research](../research/) |
| 40 | OpenAI's and Anthropic's skills installed, so that every session is a plugin specialist | Partial: in pull request 1, not merged | |
| 41 | Submitted by 2026-12-27 | Missing | |
| 42 | Every kind of person who looks for a home, buyers of houses first, investors too | Partial: researched; monthly budget, cash, loans, letting out, rent or buy and two commutes are built. HOA dues, days on the market and words from the listing are being built | [who-is-looking.md](../research/who-is-looking.md), `plugin/src/money.ts` |
