# Requirements

Everything alok has asked for, in their words where short, with where it stands on 2026-12-22 and the file that does it.
**Done** means built, tested and in this branch. **Partial** says what is missing. **Missing** is not built yet.

## What it is

| # | Requirement | State | Where |
|---|---|---|---|
| 1 | A ChatGPT plugin: an MCP server whose tools do the work, skills that tell ChatGPT how to use them, and an app UI shown in the chat | Done, not yet run inside ChatGPT (see 30) | `plugin/src/server.ts`, `plugins/homes/skills/find-homes/SKILL.md`, `plugin/web/widget.ts` |
| 2 | Packaged like the official examples (openai/plugins figma and notion) | Partial: `.app.json` is missing and `.mcp.json` points at a local address until the server has a public one | `plugins/homes/` |
| 3 | Official TypeScript MCP SDK, DuckDB behind it | Done | `plugin/package.json`, `plugin/src/` |
| 4 | Finds US homes by any criteria the person needs; not only homes for sale | Done: rent, buy, or every home on record; price, beds, baths, size, year, type, features, near a named place, near kinds of place, and free-text wishes reported as not known rather than dropped | `plugin/src/homes.ts` |
| 5 | Works in all 50 states | Done: 52 of 52 searches (50 states and DC) returned homes on the live sites | `plugin/test/states.mts` |
| 6 | Real-time search; nothing nationwide stored for listings | Done | `plugin/src/plan.ts`, `plugin/src/fetch.ts` |
| 7 | alok runs nothing; everything is run for them, committed and pushed | Standing rule | |

## Data layers

| # | Requirement | State | Where |
|---|---|---|---|
| 8 | Raw: every page untouched, split by source and day | Done | `db/1_raw.sql`, `data/raw/source=…/day=…/` |
| 9 | Landed: everything each source gives, in a VARIANT column, so a new field needs no schema change | Done: `listings.facts` (VARIANT) keeps every field a site gives, contact details removed first; home record files are kept whole | `db/2_landed.sql`, `db/sources/facts.sql`, `db/sources/records.sql` |
| 10 | Transformed: one clean shape for every source, each row dated | Done | `db/2_landed.sql` (`listings`, `records`) |
| 11 | Merged: one row per real home with the union of every source's facts | Done | `db/3_homes.sql` |
| 12 | Many sources, not one paid API | Done: five listing sites plus home records. Zillow, Redfin and 20 others refuse plain requests and are not worked around; Zumper started refusing and was dropped | `db/sources/`, `docs/design.md` |
| 13 | One adapter per listing site, identical shape, joined by a plain UNION ALL | Done: each site has the same five functions; `pages.sql` holds only UNION ALLs | `db/sources/*.sql`, `db/sources/pages.sql` |

## Static dataset

| # | Requirement | State | Where |
|---|---|---|---|
| 14 | A static rich dataset built once from public data: map of the US, ZIP codes, cities, schools, transit, parks | Done | `db/static/` |
| 15 | Many datasets joined into one by a single DuckDB transformation | Partial: six tables today; one unified table with the same views on top is being built in the static thread | `db/static/` |
| 16 | What is near a home comes from distance queries on it, never from a listing site or a live fetch | Done | `homes_near` in `db/3_homes.sql` |
| 17 | Use DuckDB extensions such as `us_address_standardizer` | Partial: it is set up and tested for typed addresses, but matching the same home across sites still uses the plugin's own address key | `db/static/standardize.sql`, `db/addresses.sql` |
| 18 | Live listings only for what changes: price and status | Done | `db/3_homes.sql` |

## Fetching

| # | Requirement | State | Where |
|---|---|---|---|
| 19 | Control table of small tasks | Done | `db/0_control.sql` |
| 20 | Async, lazy, everything concurrent; no page-at-a-time reading, no fixed pauses, no queue shared across searches, no forced waits, no clock in a search | Done | `plugin/src/runner.ts`, `plugin/test/engine.test.ts` |
| 21 | Caching with freshness, reused across overlapping searches | Done: a fresh page or ZIP code is never fetched again, and a site read whole for a broader question is not asked for a narrower one (tested, and checked live) | `db/0_control.sql`, `db/5_coverage.sql` |
| 22 | Predicate pushdown: resolve the place first on the static dataset, fetch homes only for the ZIP codes that fit, measure exact distance last | Done in code and unit tests: `find_areas` answers place questions from the static layer alone and `search_homes` takes its `zip_codes`; each site is also asked only for what it can filter on. Not yet run against the live sites. The static layer lacks school size, districts, income, flood and crime | `db/6_areas.sql`, `plugin/src/server.ts`, `plugin/src/plan.ts` |
| 23 | Know how many homes there should be, and say so when a search came back short | Done: each site's own total and the Census count of homes per ZIP code are compared with what was read; `coverage` in every answer | `db/5_coverage.sql`, `db/static/read.sql` (`expected_homes`) |
| 24 | Stops when a site says no; no evasion | Done: 401, 403, 429 or a bot-check page closes the site for as long as it says, or a day | `plugin/src/fetch.ts` |

## In ChatGPT

| # | Requirement | State | Where |
|---|---|---|---|
| 25 | Streaming: homes appear as they land | Done on the server and in the widget; behaviour inside ChatGPT unverified | `homes_updates` in `plugin/src/server.ts`, `plugin/web/widget.ts` |
| 26 | Use cases and tools planned from the OpenAI plugin docs | Done | `docs/design.md` (sections 2 and 7) |
| 27 | UI designed as a Claude artifact | Done | https://claude.ai/artifact/LuWtZci5KaPRX9RAvUPHMz |
| 28 | That design built into the widget | Done: list with a map, one home and the map side by side in full screen, compare, and the loading, partial, nothing-fits and failed states, in light, dark and phone sizes. Checked in a stand-in for ChatGPT with made-up homes (`npm run view`), not yet inside ChatGPT. Streets come from OpenFreeMap (free, no key); without them the homes still show on a plain ground | `plugin/web/`, `plugin/src/places.ts`, `plugin/test/view.mts` |
| 29 | Helpers: similar homes here or in another state, what an area is like | Partial: "More like this" on every home finds the same kind and size at about the same price within 3 miles. Another state, and what an area is like, are missing | `plugin/web/widget.ts` |
| 30 | Run and checked inside ChatGPT | Missing: needs a public HTTPS address for the server and a ChatGPT account that can add a custom MCP server | |

## At the end

| # | Requirement | State |
|---|---|---|
| 31 | Reliability | Partial: 45 unit tests; the 50-state run |
| 32 | Evals | Partial: golden sets for prompts, places, same-home pairs and random homes in `evals/golden/`; places and pairs run on every push, five live searches every morning. The prompts are ready to run through a model but need an OpenAI key; no model has been run yet. See `docs/evaluation/` |
| 33 | Submission, due 2026-12-27 | Missing |

## Known wrong today

Some timeshares and rentals filed as sales still carry a price as if for a whole home. About 2,000 Coldwell Banker homes under contract show as for sale. A "New York" search misses homes listed under a borough name. A few homes have no location and so no nearby answer.
