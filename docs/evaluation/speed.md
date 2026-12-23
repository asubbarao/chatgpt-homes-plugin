# Speed tests

A slow query fails `npm run verify`, which runs before every merge. Nobody has to go and look for one.

```sh
cd plugin
npm run perf                 # everything; or name parts: sql data plans times map
npm run perf -- sql --write  # after a fix: lowers the limits that can come down
```

| Part | What it looks at | What fails it |
|---|---|---|
| `sql` | Every query in `db/`, as the tree DuckDB makes of it (`json_serialize_sql`), against the rules of [duckstack](https://github.com/asubbarao/duckstack) | A file breaks a rule more often than it did: OR, LIKE, regular expressions, `count(*)`, `any_value`, joins of everything, subqueries in SELECT, recursion, `LIMIT 1` without an order, over two MATERIALIZED, `read_text`, temporary tables. So does a query DuckDB cannot read |
| `data` | The made-up homes, landed and merged, with DuckDB's extension [dqtest](https://duckdb.org/community_extensions/extensions/dqtest) (`plugin/perf/data.sql`) | A home twice, a home without a key, a ZIP code the map does not have, a price out of range, or fewer homes than there were: a limit met on less data is not met |
| `plans` | Every request behind every tool, with DuckDB's own profile of it (`EXPLAIN (ANALYZE, FORMAT json)`) | Rows moved or memory over the limit; every row compared with every row; a join that makes five times what it was given; a join that throws away four of five rows a scan has read; the same big table read twice |
| `times` | Every tool, then every route. The better of two rounds, each on servers that have just started | Longer than the limit |
| `map` | Each statement of `db/static/4_build.sql`, which makes the map, on what was landed for Delaware (`plugin/perf/landed`), and of `5_derive.sql`, which makes ChatGPT's tables, on the real map | The same as `plans`, and time |

The homes are made up by `plugin/perf/homes.sql`, always the same ones: 24,000 listings and 320,000 home records in five cities, on the real map of the country. Tools are called the way ChatGPT calls them (`plugin/perf/scenario.ts`), starting with the README's prompts. A route that nothing there reaches fails the run, and so does a README prompt that is not measured. The listing sites are not asked: how long they take is theirs, and is measured on the live server.

## Limits

`plugin/perf/budgets.json`. `all` is what every query has to keep to: 100 ms and 50 MB for a route, 500,000 rows moved, 1 second for a tool, no fault in a plan, no broken rule. For a statement that makes the map of the whole country: 10 seconds, 3 GB, 50 million rows. `known` names what was worse when it was measured, with the figure it had; that list is the work still to do, and it only gets shorter. Rows, faults and rules do not depend on the machine, so their limits are close. Times have room for a slow one: twice what was measured, and never less than 200 ms for a route, because closer than that it fails by the machine and not by the query.

When a run fails, change the query. `--accept` raises a limit to what was measured: a decision to live with it, to be explained in the pull request.

## Where it runs

`sql`, `plans` and `times` are part of `npm run verify`: about a minute, and none of them needs DuckDB's extensions to be downloaded. `data` needs dqtest and `map` needs spatial and some four minutes: run them after a change in `plugin/perf/homes.sql`, in `db/3_homes.sql` or in `db/static`. Nothing here runs on GitHub at every push, whose free minutes are few.

`MCP_URL=https://... npm run perf:live` asks a live server the README's prompts, once cold and once more, and fails over 10 seconds, or 3 the second time.

`plugin/test/perf.test.ts` makes each fault on purpose, to show that it is found.

## Where the time of a big city goes

Austin to buy, 3+ bedrooms, from an empty database: 418 saved pages of the listing sites and 61 files of home records played back with the delays they have on the network, on two processors, 400 MB. On 2026-12-23, main at `efee6d4`:

| Part | Processor time | Why |
|---|---|---|
| Making the list again, 24 times | 22 s | At every landing, and it grows with all that has landed |
| Reading 79 list pages | 12 s | Every page up to 40 of each site |
| Reading 20 homes' own pages | 10 s | The database prepared all five sites' readers to run one |
| Home records of 44 ZIP codes | 9 s | Of every ZIP code with a home in it, for a list of 12 |
| Bookkeeping | 6 s | |

What was changed, each measured beside the old version:

| Search | Finished before | Finished after | First homes before | after |
|---|---|---|---|---|
| Austin, 3+ bedrooms | 43.0 s | 9.1 s | 3.1 s | 2.2 s |
| Austin, 3+ bedrooms and 1,800 sq ft | 41.6 s | 11.7 s | 9.9 s | 3.0 s |
| Raleigh, any home | 34.1 s | 9.4 s | 2.9 s | 2.2 s |
| Austin, 3+ bedrooms, cheapest first, which reads every page | 33.4 s | 25.4 s | 2.8 s | 2.8 s |

A few pages are a fair sample, since no site orders its list by price or place: the first seven of each reach 43 to 46 ZIP codes in Austin, as many as any later seven, and the middle and the ends of the prices are the same. The first Austin search took 9.7 s of processor time instead of 70.8, and 380 MB at its peak instead of 590. What is given up: the list is the best of about 240 homes, not of 3,100, until more are asked for.

Weighed and not built:

- **One reading for each ZIP code**, as a map loads tiles: Austin would need 90 first pages to show 12 homes, more than reading the city.
- **Reading popular cities ahead of time:** no visitor pays the wait, but the server does all day, and it runs on a fixed free credit. A page that was read is already kept for a day and shared by everybody.
