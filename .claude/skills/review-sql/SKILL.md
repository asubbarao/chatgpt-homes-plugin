---
name: review-sql
description: Use when reviewing DuckDB SQL, macros, views, site adapters in db/sources, extensions, or queries built in plugin/src.
---

# Review: is the SQL right?

Run `cd plugin && npm run review -- sql`, then read for these. Line breaks are not a finding: `npm run format` keeps lines within 160 characters and a test checks it. Try each suspicion on `database()` from `plugin/test/database.ts`, which has every table and macro without the network. Report as in `review-branch`.

- **NULL.** It means "the source did not say". Look for `NOT IN` over a column that can be NULL, a comparison that turns unknown into false, `concat` hiding a missing part of a key, and a filter in WHERE that undoes a LEFT JOIN.
- **Either/or** (`or_in_queries`). Look also at what tool descriptions and `db/static` dictionary lines teach ChatGPT to write.
- **Rows multiply.** For every join, what makes the right side unique? Check counts and sums after it.
- **Same rows, same answer.** Picks (`first`, `any_value`, `LIMIT`) need an ORDER BY that ends in something unique.
- **Keys.** `street_key`, `city_key`, `building_key` must give one spelling for one place and must not join two different ones. Try an empty string, and one key inside another.
- **Site adapters.** All give the same columns. When a site changes its page, the result is NULL or no rows and coverage says so, never a wrong value. `UNION ALL` between them is BY NAME, or the columns are in the same order.
- **Reach.** A macro or extension the server loads and never uses is a download that can fail at start. If it is one of alok's choices (`docs/internal/stack.md`), the fault is that it is not used, not that it is loaded.
- **Cost.** Filters on `state`, `zip_code` or tile reach the Parquet scan: look at `EXPLAIN ANALYZE` for the row counts.

## The query itself

alok's rules are rows in `plugin/review/sql_rules.json`, and the skill `write-sql` lists them with what to write instead. `npm run review -- sql` holds the lines a branch wrote to every rule
that can check itself; those marked "stops a merge" fail `npm run verify`. **A finding about how a query is written cites one rule id from that file.** A pattern no rule names is not a
finding: if it should be one, say which row to add. A line that ends with `-- review: allow` and a measured reason is settled, and is not raised again.

What no pattern can see is yours to judge. For every query a branch adds or changes, run `EXPLAIN ANALYZE` on a big city or the whole country, and report time, peak memory and the rows each
step reads. A step that reads a hundred times more rows than it passes on is a finding.

- `reduce_first`. The largest table is filtered and cut to the needed columns before it meets anything. Joins are on the keys needed, in the order that makes the rows fewer soonest.
- `needed`. A table that is stored has a reason written beside it; otherwise it is a view or a CTE. Take a join out: if the answer is the same, it goes.
- `lossless`, `first_cte_declares`, `null_stays_null`. Read for these; nesting that reads inside out becomes named steps.
- `materialized_reason`. Is the reason beside it a measurement, and does it still hold?

What was slow here, and why (December 2026). Look for these first:

- A lambda over a list, inside a query over many rows, copies the whole row for each element: ranking a city took 15 s, and 0.6 s with the criteria as rows, a narrow `CROSS JOIN` and `GROUP BY home`.
- A macro's argument is put in as text wherever the macro names it. Handed an expression, or another macro's call, it is read and worked out that many times: the addresses of a search's first pages took 494 ms, and 184 ms with the filters as a column of a first step.
- The map's places lie in blocks of tiles, its lines by kind and state. A question about a spot names the tiles around it (`x`, `y`; `places_by_tile` in `db/static/ask.sql`) and one about an area its states (`tile_states`, `zip_middles` in `db/4_map.sql`), before any distance: a filter on `latitude` alone skips nothing, as the file holds it as a whole number and the view turns it back.
- The planner may join the small lists first and scan the country, or push a filter below a `DISTINCT` that was there to save work. The step that must come first is a CTE of its own, `AS MATERIALIZED`. Read the scan's row count, not the query. On 2026-12-25 every `AS MATERIALIZED` in what the server runs (57) was taken out: the rows each route reads, a replay of Austin on saved pages (4.0 s of processor against 4.1) and every answer stayed the same. A new one says what it was measured against.
- A key macro (`street_key`, `city_key`) inside a join condition runs for every pair, and each use makes planning slower. Work it out once per distinct value, before the join.
- Everything against everything, by distance: group one side into cells, find the few candidates of a cell, then measure those.
- `x BETWEEN 1 AND NULL` is false for 0, not unknown. An "only if asked" filter needs a test where nothing was asked.
- Parquet headers are read again for every question unless `parquet_metadata_cache` is on (the end of `db/load.sql`, `ask.sql`).

A rewrite is proved by comparing old and new row by row (`EXCEPT ALL` both ways) on several kinds of input, one of them with every option left out. Where they differ, say which of the two is right.

Fetching has no pauses, queues or time limits of its own by decision (`docs/internal/requirements.md` 20). That is not a finding.
