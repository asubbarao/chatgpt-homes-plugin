# Speed tests

A slow query fails `npm run verify`, which runs before every merge. Nobody has to go and look for one. What is kept so as not to be asked twice is in [caches.md](../caches.md).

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

## Where the time goes

`npm run flame` draws it: [flame graphs](flame.md). The part `plans` leaves one as well each time it runs, in `plugin/dist/flame/`.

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
| Austin, 3+ bedrooms, cheapest first, which then still read every page | 33.4 s | 25.4 s | 2.8 s | 2.8 s |

A few pages are a fair sample, since no site orders its list by price or place: the first seven of each reach 43 to 46 ZIP codes in Austin, as many as any later seven, and the middle and the ends of the prices are the same. The first Austin search took 9.7 s of processor time instead of 70.8, and 380 MB at its peak instead of 590. What is given up: the list is the best of about 240 homes, not of 3,100, until more are asked for.

Weighed and not built:

- **One reading for each ZIP code**, as a map loads tiles: Austin would need 90 first pages to show 12 homes, more than reading the city.
- **Reading popular cities ahead of time:** no visitor pays the wait, but the server does all day, and it runs on a fixed free credit. A page that was read is already kept for a day and shared by everybody.

### The same search a week later

On 2026-12-31, `d9aca5d`, the same Austin search on the same saved pages, on two processors. The homes' own pages had answered "not there" in the replay; now the test pages stand in for them, since a search in life reads some sixteen. A page takes 1.2 s to come and home records 0.3 s, as on the network.

| | Before | After |
|---|---|---|
| The first homes | 1.8 s, of which 1.2 s is the first page of each list | the same |
| All is in (middle of three runs) | 9.3 s | 7.9 s |
| Waiting for a site | 8.3 s | 7.3 s |
| Our own work with no site to wait for | 1.2 s | 0.7 s |
| Processor time, one question at a time | 6.6 s | 5.3 s |
| Raleigh, all is in (one run) | 9.7 s | 8.8 s |

The largest part that was ours was reading the homes' own pages: 135 ms of processor time each, now 49, nearly all of it planning. What a home has (`what_it_has`) was written out nine times in the statement for Xome and seven in the one for Coldwell Banker, and what Xome says under a label was looked up by a function of its own for each of 29 labels. Both are now worked out for all things at once. The speed test had only a rental's page, so nothing told; now it reads a page of either site too. The same 804 pages, the test pages and odd ones made from them, give the same rows.

What is left is the sites' own time: five answers one after another, the first page of a list, its later pages, and three rounds of own pages, as a site is asked for four at a time.

- **Asking them earlier** was tried: own pages of the first 12 homes at once, beside the later pages of the lists. It is slower, 8.9 and 9.0 s against 8.7 and 8.6 in Austin and 10.9 against 8.9 in Raleigh (runs side by side, before the last of these changes), and asks for 23 and 39 own pages in place of 15 and 20: most of the first 12 leave the list when the later pages land.
- **Asking them for less** would help the end, not the start: own pages of 8 homes in place of 12 would save a round, a little over a second, and leave four homes without their fees and garage. Not done.

## Every kind of question, one after another

`MCP_URL=... npx tsx test/stress.mts` asks 40 questions of a running server and follows each as the list in the chat does: huge cities and tiny towns, one ZIP code and six, a neighborhood, near an address; to buy, to rent, off the market, any; investors, the cheapest, the newest; then showing, comparing, opening and costing the homes, and seven questions to the map. It reads the listing sites, so it is run by hand and not against the live server, whose credit is fixed.

On 2026-12-23, `1d43a2c` with the live server's memory limits, on a Mac: 33 questions, first homes in 0.8 to 5.4 s, the map within 0.3 s, no question failed. What stood out, and what was done:

| Question | Before | After | What changed |
|---|---|---|---|
| Off the market, 3+ bedrooms, all of Austin (saved records, two processors) | First homes 6.5 s, finished 30.4 s, 52 s of processor time | 2.1 s, 2.1 s, 2.7 s | Home records are looked through a few ZIP codes at a time, about 30,000 homes, starting with those whose homes are worth nearest to the city's middle, or nearest to the spot asked about. The answer names them, and more are read when asked or when few fit. All of Houston, 600,000 homes, had taken the live server over two minutes |
| Cheapest first (live sites, on the Mac): San Antonio to buy; Jacksonville, 3+ bedrooms | Finished 17.2 and 20.9 s; 25.8 s | 13.3 s; 11.4 s | The sample of each list tells what cheap is there. The sites are then asked for the homes up to that price, and those are read to the last page. If they are too few for a list, everything is read as before |
| Whatever came after a very long list | Turned down for want of memory, until a minute had passed | Answered | Each landing makes the merged list anew, and the one it replaced was kept a minute. It now goes with its last reader |

The whole list of questions was then asked again of the new version, on the same Mac. The Mac slept now and then, so the seven questions it had slept through, or that shared their start with one, were asked once more. None ran out of memory, no answer was turned down, every follow-up came within 3 s, and the database process held 0.64 GB at most. First homes came in 0.6 to 5.8 s, the slowest being rentals of a size with two baths.

Live on `22e6ce6`, 2026-12-23, one run each, one after another:

| Question | First homes | Finished |
|---|---|---|
| Off the market, 3+ bedrooms and a garage, all of Houston (a first part, one ZIP code) | 9.1 s | 10.9 s |
| For sale or not, 3+ bedrooms, Boise | 3.7 s | 18.1 s |
| Cheapest first, San Antonio to buy | 2.1 s | 27.7 s |
| Cheapest first, Dallas to rent, 2,149 homes up to the price asked for | 5.1 s | 46.4 s |

Asking for more, a comparison and one home each came within 3 s. The Houston question right after the long Dallas list was answered, where the older version had run out of memory on the Mac.

Left as it is: "newest first" reads every page and the home records of every ZIP code, since no list gives a year. Its first homes come as fast as any, and the list goes on filling (Nashville 38.6 s on the Mac the first time, 16.4 s the last).

## Homes not for sale, several people at once

On 2026-12-29 several searches at once ran the live server out of memory. The homes' DuckDB may hold 400 MB, and a search for homes that are not for sale copied every home on record in its ZIP codes, up to 50,000, into a table of its own: 72 MB while it was made and 25 MB for as long as it was kept, once more at every landing. Ranking then compared all of them by the text of their address to count places, though each home on record is a place of its own. Since then only homes on the market are copied. The others are judged while they are read from the saved records, and only the best few are kept.

Measured on 2026-12-30 with the live settings (400 MB, 2 threads), on 683,380 real records of 61 ZIP codes. Every person searches other ZIP codes, of about 50,000 homes in all, with three sets of wishes one after another. Memory is what the homes' process holds at most.

| At once | Before | After |
|---|---|---|
| 1 search, one ZIP code of 42,016 homes: making the table, ranking, map | 72, 45 to 53 and 53 MB more | 10, 22 and 14 MB more |
| 5 people | 413 MB, slowest answer 3.0 s, 18 MB written to disk for want of room | 234 MB, 1.9 s, nothing written |
| 8 people | 433 MB, 6.7 s | 273 MB, 2.9 s |
| 1 person, all of Austin (363,728 homes), school and park near by, by itself | 10.9 s, asked again 3.3 s | 6.4 s, 2.5 s |

Two lookups were wrong besides. Every search read all the records of its ZIP codes once more only to find out which features they name, though 683,380 homes have 64 different lists of features between them. What each list names is now stored in a small table, `record_features`, and a trigger adds to it when records land. And the records were looked through twice, by ZIP code and by city; the small table `record_zips` now says first which ZIP codes a city means. With both, ranking 42,016 homes takes 0.30 s, from 0.45 without them and 0.31 to 0.43 before the change.

What it costs: opening one home that no site lists reads the records of its ZIP code, 0.55 s in place of 0.45. Records of a ZIP code land about 5% more rows of work, for the trigger. Where homes for sale and others are wanted at once, two statements are asked in place of one: 0.86 s in place of 0.53 for 44,000 homes, asked of a table already made. Searches of homes for sale or to rent did not change.

88 searches in two places were asked of both versions, each with its map and with a later look at the same list, 272 answers in all: 264 are the same to the letter. In seven, one spot of the map lies 0.00001 degrees (about a meter) off, because an average was added up in another order. In one, homes kept on screen past the best twelve come in another order.

## Putting the listed homes of a city together

`/homes/merge` finds which listings are the same home and makes the table that every search of a place reads. As one statement DuckDB held all listings whole several times over. Since 2026-12-31 it runs in four steps, each a small table that goes at the end: the listings, which addresses are one place, the homes, and what their features name.

Measured with the settings of the server (400 MB, one thread for each question, heavy questions two at a time) on 26,208 listings of Austin with the real home records of their ZIP codes; memory is what the homes' process holds at most.

| Asked at once | Before | After |
|---|---|---|
| 1 big city | 425 MB, 1.9 s | 247 MB, 1.6 s |
| 2 | 451 MB, 3.5 s | 345 MB, 2.3 s |
| 3 | 460 MB, 5.7 s | 347 MB, 3.8 s |
| 4 | 460 MB, 7.5 s | 364 MB, 4.6 s |
| 6 | 478 MB, 12.0 s | 389 MB, 7.3 s |

No search failed before or after, also with four people ranking a list again and again beside four or six big cities. That is the work of the limit of two ([heavy questions two at a time](#heavy-questions-two-at-a-time-and-a-lower-ceiling)), and the steps need it: without it four at once failed more often than one statement did (25 of 32 against 13), because each step asks for its memory at the same moment as the others'.

The homes are the same, but for a building whose records name two years or two kinds equally often: it got whichever was read first, and now always gets the lower one. What the steps cost: planning four statements in place of one, up to 20 ms in a search of one ZIP code (0.3 s) and 40 when a landing merges one ZIP code of a city again (0.5 s).

Tried and left out: holding the home records of the ZIP codes for the three places that read them (348 MB for one city in place of 241, no faster), and only the records with a listing's house number (no less memory).

The speed check found one more thing on the way. The places near a home were limited to the kinds asked for by a join, and whether that join helped the scan hung on how many homes DuckDB guessed there would be. For a single home it could guess none, and then read 568,000 places in place of about 150,000. The kinds are now values in the scan's own condition, which hangs on no guess.

## Every query, before and after

On 2026-12-23 the same 413 requests, from the scenario above, were asked of `main` at `73c60c3` and of the rewritten queries, on two threads each. Every answer was compared, row by row and whatever the order of the rows: they are the same, but for the stamps that say when a list must be made again: they hold the time a page was read, so they differ from run to run on the same version too. In all the requests took 22.0 s instead of 31.9.

| Request | Median before | After | What was wrong |
|---|---|---|---|
| The first pages a search needs | 494 ms | 184 ms | DuckDB puts a macro's argument in wherever the macro names it. The filters, themselves a macro, were written out again about forty times, and reading that text took longer than the work. They are now worked out once, in a step of their own |
| The later pages | 114 ms | 45 ms | The same |
| ZIP codes that fit a question about places | 287 ms | 114 ms | The map was read twice, once by tile, which skips nothing in 52 files split by state. A small table now says which states' files hold a tile, and those are read once |
| The nearest places to each home | 282 ms | 190 ms | All 52 files were read here too, and places too far away were dropped late |
| ZIP codes around a spot | 122 ms | 15 ms | Read the whole table of areas for four columns. They are in a small table made at the start |
| Where a city or some ZIP codes lie | 59 ms | 17 ms | The same |
| One home, opened | 248 ms | 160 ms | All of a home's columns were packed anew for each criterion |
| What a list is made from | 87 ms | 62 ms | Worked out a key of every address and did not use it |

One order was not always the same: ZIP codes equally close to what was asked for came in the order their distances happened to be added up. The distance is now rounded first, and the ZIP code settles a tie.

Left as it is: making a big city's list (about 450 ms for 6,000 listings and 160,000 home records) and putting it in order (about 170 ms). Their time is spread over some forty steps, none of which reads more than it needs. What is near a door was one pass over the places of the country (about 75 ms); since 2026-12-30 the file is laid out by place and it takes half that ([map-size.md](map-size.md)).

On 2026-12-31 every query was gone through again, starting with those that took longest to plan. DuckDB plans a statement at every call, so the same work in one statement for all cities, sites and kinds costs less than one statement each. The scenario's requests now wait 10.7 s in all in place of 15.7 on the same computer; a part of that is the walks, which [another change](../caches.md) asks once.

| Request | Before | After | What was wrong |
|---|---|---|---|
| The first pages a search needs | 26 calls, 4.9 s | 9 calls, 0.7 s | Asked once for each area and each of renting and buying, and each site's name for a town was a subquery of its own. One question now carries every area, and the towns are joined |
| Which pages are due again | 25 calls, 169 ms | 10 calls, 51 ms | The same |
| What the map says of a name, a box, a ZIP code | 40 calls, 0.9 s | 12 calls, 0.2 s | The map does not change while its process runs, and it was asked again in one search. Node keeps up to 500 answers |
| 44,000 home records of one ZIP code land | 294 ms of processor time, 83 MB | 131 ms, 64 MB | Every address was spelled out. They stand on 7,200 streets: each street is now spelled once, and the house number put in front |

Compared with `EXCEPT ALL` both ways, the old and the new give the same rows: 160 questions for pages (408 rows), and 686,473 home records of 61 real files and one of odd addresses. A real search in Austin, replayed from saved pages, gains less, as most of its time is elsewhere: done after 8.4 s in place of 8.8, with 5.0 s of processor time in place of 5.3.

The same day a second round looked for work written out more than once. An argument of a macro is pasted as text at every mention, so an expression handed to one is planned, and often run, that many times.

| Request | Before | After | What was wrong |
|---|---|---|---|
| Putting a list in order, `/homes/rank` | 83 ms a call | 61 ms | Every home's street was spelled again at each ranking. It is now a column of the merged homes, and the street asked for comes as its key |
| One home's page, `/homes/by_id` | 85 ms | 68 ms | The same |
| The homes that fit kept for ChatGPT's SQL, `/homes/save` | 70 ms | 48 ms | The same |
| The map of every home that fits, `/homes/on_map` | 125 to 133 ms, 177 for homes not for sale | about 50 ms, 130 | One statement for listed and unlisted homes was planned whole for either. Homes no site lists have a route of their own, `/homes/on_map_unlisted` |
| An answer of the Census Bureau read | 534 ms | 34 ms | Both streets of each address were spelled out some twelve times in one statement, 400 ms of it planning. They are spelled once, in a step before |

Old and new were asked the same 151 questions, streets and odd addresses among them: the same answers, but for the last digit of an average position, which also differs from one run of the old code to the next.

Tried and not kept: writing the judging of a wish as one general form, which took as long to plan. Reading a list's coverage from its own pages' listings first. It saved one millisecond in nine. Landing only the home records whose house number is on a listing: tried at its best, with every number known beforehand, on the Austin search replayed from saved pages, two runs each. It saves 0.5 s of 4.3 s of processor time and about 28 MB of 450 at the peak, but the best 12 homes stand after 3.6 s and all is done after 8 s, as before: records land while the sites are waited for. It would need a file read again whenever a listing with a new number lands, so it is left out.

## Every setting of DuckDB

On 2026-12-30 all 164 settings of DuckDB 2.0.1 (`duckdb_settings()`), its pragmas and Quack API's own options were gone through, and those that could matter were tried one at a time on two processors: the homes' process with searches of Austin and Raleigh replayed from saved pages, inside the live server's 400 MB; the process for ChatGPT's SQL with nine kinds of question over the map, inside its 180 MB. No site was asked for anything.

**Changed**

| Setting | From, to | Measured |
|---|---|---|
| `keep_alive_timeout_sec` of both processes | 10, 1 | A connection kept open holds a worker while nobody asks anything. With as many questions at once as workers, or more, some waited for those: five rounds of 16 questions to the map, seven of them over the whole country, took 33 s, and take 4. At 1, Node opens a connection for each request, which costs nothing to notice on the same machine |
| `threads` of the homes' process | 2, 1 | Single searches as fast, about a tenth less processor time. With too little memory on purpose (170 MB) 6 of 36 searches failed, with two threads 16 of 48 |
| `threads` of the process for ChatGPT's SQL | 2, 1 | Of 45 questions in five bursts, 0 ran out of memory in place of 2 to 5. A count over the whole country took 390 ms in place of 540 |

A question has a worker of its own already, so more threads for each only add to what is held at once.

**Tried, and left as they were**

| Setting | Why |
|---|---|
| `preserve_insertion_order = false`, `async_threads = 2`, `read_ahead_depth = 0`, `scheduler_process_partial`, `allocator_flush_threshold = 16MB`, `allocator_background_threads`, `write_buffer_row_group_count = 1`, `checkpoint_threshold = 64MB`, `enable_external_file_cache` | Seven searches: 32 to 36 s and 278 to 313 MB, and 32 to 34 s and 262 to 301 MB with nothing changed |
| The allocator of the homes' process giving freed memory back after 30 ms by a thread of its own, not at once (`dirty_decay_ms:30`, `background_thread:true`, `narenas:2`) | The largest gain in speed, and it costs memory, of which the live server has too little. 18 searches at once, one thread each: 34 s in place of 40 and 47, and 448 MB in place of 334 and 356. Real sites on GitHub's machine, together with one thread, against the old settings: eight searches took 50 and 52 s in place of 69 and 68, and held 469 and 472 MB in place of 433 and 398. Measured again on 2026-12-31 with heavy questions two at a time: 18 replayed searches 25 and 23 s in place of 37 and 34, all processes 528 and 542 MB in place of 457 and 451; eight searches on real sites 36 and 37 s in place of 43 and 49 (6 s of the 49 are one slow search), 63 s of processor time in place of 78, homes and Node together 487 and 511 MB in place of 421 and 423. Still left out: about 80 MB more (64 to 91 from run to run) on a server with 1,000 weigh more than those seconds, until the live server has shown its peak with this version. If all its processes together stay under 700 MB, 300 are left for it and for a deploy's checks: then change the line in the `Dockerfile` and what `plugin/test/deploy.test.ts` asks of it |
| `parquet_metadata_cache` of the process for ChatGPT's SQL | Off, small questions took 26 ms in place of 19 to 22, and it held 3 MB more |
| `cache_local_files` | 385 MB, and no faster |
| A database file with blocks of 16 KB | 37 s in place of 32 to 34, and no less memory |
| `memory_limit` of the homes under 400 MB | With 250 MB twelve searches still fit; below 200 MB searches fail, and at 190 MB some starts do. No reason to give less: what is not needed is not taken |
| The allocator's cache for each thread, made smaller | 44 s in place of 32 |
| `operator_memory_limit` | Can only be set for one connection, not for the process |

**Not tried**: the other settings are about something the plugin does not do (Arrow, remote files, secrets, dialects, display), or are kept for finding faults (`disabled_optimizers`, `debug_…`). `PRAGMA enable_object_cache` and `enable_verification` do nothing any more in 2.0.

**The process that runs ChatGPT's SQL** refuses files outside the map, the network, secrets, keys, `getenv` and every change of a setting (`enable_external_access = false`, `allowed_directories`, `lock_configuration`), tried again that day.

## Heavy questions two at a time, and a lower ceiling

Two things on 2026-12-30 that no setting of DuckDB does. Both were measured with pull requests 131, 133 and 134 in place, on two processors, with the live server's limits.

**Two at a time.** The questions over all the homes of a search (`/homes/merge`, `/homes/rank`, `/homes/rank_unlisted`, `/homes/on_map`, `/homes/save`) wait for each other in `plugin/src/quack.ts`: two run, the rest wait in the order they came, and fail if the process ends meanwhile. 18 searches of Austin and Raleigh at once, replayed from saved pages, with SQL from ChatGPT beside them:

| At once | Homes' process | All processes | Until all are done | First homes of the middle search, of the last |
|---|---|---|---|---|
| No limit, three runs | 294, 298, 310 MB | 557, 556, 575 MB | 50, 52, 48 s | 13 to 19 s, 23 to 27 s |
| **Two**, three runs | 220, 268, 237 MB | 460, 491, 496 MB | 36, 38, 37 s | 15 to 17 s, 21 to 26 s |
| One | 228 MB | 485 MB | 37 s | 18 s, 28 s |

It is faster because a list is made again each time more homes land: while one waits, several landings go by, and one new list does for all of them. It was asked 83 times for a list without the limit and 48 times with it. A small search beside the 18, of homes not for sale in one ZIP code, took 3.8 s in place of 5.2 in the middle (6 and 8 searches). Letting small questions run beside the two without a limit, by the number of ZIP codes that had changed, gave the gain away: most lists of a big city are made again for only a few of them. What works instead is below. Putting the landing of pages and records in the same line saved another 40 MB and took 44 s, and was left out.

A risk: two slow ones hold up every search but the small ones. A question may run for 120 s, and ChatGPT waits about a minute. The longest of these was about 7 s with its wait, so it was not seen; `waited_ms` in the [log](telemetry.md) would show it.

**One more place for small searches.** Behind big cities a search of one ZIP code waited for all of them. Since 2026-12-31 a third place is kept for searches of at most 50,000 homes by the Census count of what was asked for: any one ZIP code, and many a town. When it is taken, small ones also wait in the line for the other two, where nobody is passed. Measured on the merged database of Austin, 26,000 listings with their records, two processors, 400 MB, each case twice in a run, one run before and three after:

| Asked just before | Small search, before | After | Big ones until the last is done, before and after |
|---|---|---|---|
| Nothing | 0.5 s | 0.5 to 0.6 s | |
| 2 big cities | 3.7, 3.8 s | 1.1 to 1.5 s | 5.4 s, 4.5 to 5.5 s |
| 4 | 6.4, 6.3 s | 1.3 to 1.6 s | 9.5 to 10.0 s, 9.0 to 11.2 s |
| 6 | 8.8, 8.6 s | 1.5 to 1.8 s | 14.9 to 15.2 s, 13.5 to 14.9 s |

At its most the homes' process held 468 MB in the run before, and 478, 461 and 480 in those after. It has a price: with three or six people asking small ones without a pause beside six big cities, the last big one is done after 24 to 27 s in place of 17 and 20. None failed.

Beside the 18 replayed searches (four runs each) the first small one took 2.7 to 7.2 s in place of 9.1 to 10.6. In the two runs of each in which every small question was a new one, the second took 1.8 and 3.0 s in place of 6.9 and 6.8. All processes held 446 to 480 MB in place of 432 to 482, and the 18 were done after 40 s on average in place of 37, with about three times as many small ones answered meanwhile.

Tried and left out: small ones first in the same line (3.5, 5.3 and 6.0 s, because two big ones are still running); small ones first and a place of their own (as fast, but a crowd of them held the last big city up for 48 s); size by the ZIP codes read so far, or by the part of a city being read (a big city passes for small, and the replay gained nothing). Quack API has no such lanes for requests, only priorities for jobs in its queue, which nobody waits for.

**The ceiling of the process for ChatGPT's SQL** was 3,000 MB of address space, three times what the live server has. DuckDB's own limit (180 MB) does not count a list while it is made. Measured on the smaller map of 2026-12-31:

| Ceiling | One list of 60 million numbers, or more | 48 heavy questions, 16 at once | 72 good questions, nine at once |
|---|---|---|---|
| 3,000 MB | Answered, the process held 1,670 MB | It held 2,159 MB | All answered |
| 1,500 MB | Up to 60 million answered, 766 MB | 886 MB | All answered |
| 1,250 MB | Up to 60 million answered, 668 MB | 722 MB | All answered |
| 1,000 MB | Up to 20 million answered, 355 MB | 355 MB | All answered |

At 1,000 MB on GitHub's machine a list of ZIP codes was refused, because the same process stands at more addresses there before anybody asks anything. So the ceiling is not a fixed one: once the process answers, it is set to **500 MB more than it stands at then** (`leaveRoom` in `plugin/src/quack.ts`), which is about 1,000 on the machine of this table. The log says at how many it stood (`addresses_mb` of `data.start`).

Most of the 48 heavy ones were refused under every ceiling (41 under 3,000 MB, 46 under 1,000), by DuckDB's own limit. Twelve larger questions over the map (the larger one of before), one at a time, had the same outcome under every ceiling, also under 800 MB: eight answered, four refused by DuckDB's own limit.
