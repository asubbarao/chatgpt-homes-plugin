---
name: review-sql
description: Use when reviewing DuckDB SQL, macros, views, site adapters in db/sources, extensions, or queries built in plugin/src.
---

# Review: is the SQL right?

Run `cd plugin && npm run review -- sql`, then read for these. Try each suspicion on `database()` from `plugin/test/database.ts`, which has every table and macro without the network. Report as in `review-branch`.

- **NULL.** It means "the source did not say". Look for `NOT IN` over a column that can be NULL, a comparison that turns unknown into false, `concat` hiding a missing part of a key, and a filter in WHERE that undoes a LEFT JOIN.
- **Either/or.** No `OR` in a query. One of several labels is `list_has_any(tags, [...])`, all of them `list_has_all`, one of several values `IN (...)`. Look also at what tool descriptions and `db/static` dictionary lines teach ChatGPT to write.
- **Rows multiply.** For every join, what makes the right side unique? Check counts and sums after it.
- **Same rows, same answer.** Picks (`first`, `any_value`, `LIMIT`) need an ORDER BY that ends in something unique.
- **Keys.** `street_key`, `city_key`, `building_key` must give one spelling for one place and must not join two different ones. Try an empty string, and one key inside another.
- **Site adapters.** All give the same columns. When a site changes its page, the result is NULL or no rows and coverage says so, never a wrong value. `UNION ALL` between them is BY NAME, or the columns are in the same order.
- **Reach.** A macro or extension the server loads and never uses is a download that can fail at start. If it is one of alok's choices (`docs/internal/stack.md`), the fault is that it is not used, not that it is loaded.
- **Cost.** Filters on `state`, `zip_code` or tile reach the Parquet scan: look at `EXPLAIN ANALYZE` for the row counts.

Fetching has no pauses, queues or time limits of its own by decision (`docs/internal/requirements.md` 20). That is not a finding.
