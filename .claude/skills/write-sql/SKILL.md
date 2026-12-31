---
name: write-sql
description: Use before writing or changing any SQL in db/ or a query built in plugin/src: a route, a macro, a view, a site adapter, a build step.
---

# Write SQL by alok's rules

This file is made from `plugin/review/sql_rules.json` by `npm run rules`. Change a rule there, never here.

Three things hold you to these rules. A hook answers when you write a `.sql` file in a session on a computer (cloud sessions load no hooks). `npm run review -- sql --strict`, a
part of `npm run verify`, stops a merge for the lines your branch wrote. The reviewer cites these ids. Where a rule truly does not hold, end the line with `-- review: allow` and the
measured reason.

## Shape of a query

- `query_first` (is for the reader to judge). Start with a SELECT and run it again until the rows are right. No table, view, macro or file before that. **Instead:** Try it on database() from plugin/test/database.ts, then save it.
- `first_cte_declares` (is for the reader to judge). The first CTE declares what the query works on: paths, reader options, the filters asked for. **Instead:** A first step named for what was asked, which the later steps read.
- `reduce_first` (is for the reader to judge). The largest table is filtered and cut to the needed columns before it meets anything. Join only the keys needed, in the order that makes the rows fewer soonest. **Instead:** Show the rows each step reads from EXPLAIN ANALYZE.
- `needed` (is for the reader to judge). Every table, column and join is needed. A stored table has its reason written beside it; otherwise it is a view or a CTE. **Instead:** Take the join out: if the answer is the same, it goes.
- `lossless` (is for the reader to judge). Keep columns, derive a flag with CASE and filter in the next CTE. Never drop rows or columns without saying so. **Instead:** SELECT * EXCLUDE (...), then WHERE flag in the next step.
- `cte_names` (is pointed at). A CTE name says what its rows are. **Instead:** homes_in_the_tile, not t or tmp.

## What is not written

- `or_in_queries` (stops a merge). No OR in a query. **Instead:** IN on a plain column, list_has_any(tags, [...]) on a list, coalesce(a = b, true) for 'unless it is not known'.
- `words_by_pattern` (stops a merge). No LIKE in a query. **Instead:** starts_with, ends_with, contains, or equality on a part of the key.
- `star_count` (stops a merge). No count(*) and no count(). **Instead:** count(<key column>); DESCRIBE or SUMMARIZE for the shape.
- `unstable_picks` (stops a merge). No pick without an order: any_value, first, last, mode or a list with no ORDER BY. **Instead:** arg_max, or ORDER BY ending in something unique.
- `limit_one` (stops a merge). No LIMIT 1 without an ORDER BY beside it. **Instead:** ORDER BY ... LIMIT 1 ending in something unique, or arg_max.
- `row_number_pick` (is pointed at). No QUALIFY row_number() to pick a row. **Instead:** arg_max / max_by, or a join on keys.
- `join_shape` (stops a merge). Join on keys: no comma join, no JOIN ... ON true, no LEFT JOIN LATERAL. **Instead:** JOIN ... ON the keys; CROSS JOIN UNNEST to open a list.
- `scalar_subquery` (is pointed at). No subquery where a value goes. **Instead:** Work it out in a named CTE and join on keys.
- `recursive_cte` (stops a merge). No WITH RECURSIVE. **Instead:** Flat CTEs; one statement per row through quackapi_selfdispatch.
- `case_pivot` (is pointed at). No max(CASE ...) to turn rows into columns. **Instead:** PIVOT / UNPIVOT.
- `values_rows` (stops a merge). No VALUES and no generate_subscripts. **Instead:** unnest([{...}, {...}]) for rows written by hand; UNNEST ... WITH ORDINALITY for positions.
- `split_surgery` (is pointed at). No split_part to cut a value by position. **Instead:** parse_path, parse_filename, a typed reader, or string_split into a list that is named.
- `materialized_reason` (stops a merge). AS MATERIALIZED only with what was measured, as a comment with its number on that line or the one above, and at most two in a statement. **Instead:** A plain CTE.
- `temp_objects` (stops a merge). No temp tables or views and no DROP TABLE in anything the server runs. (The build steps in db/static and db/crawl are one connection each and may.) **Instead:** CREATE OR REPLACE TABLE ... AS, or a view.
- `update_delete` (is pointed at). Write so that running twice changes nothing: no UPDATE or DELETE. **Instead:** CREATE OR REPLACE TABLE AS, INSERT OR IGNORE / OR REPLACE ... BY NAME.
- `variables` (stops a merge). No SET VARIABLE or getvariable in anything a route runs. One connection sets it and another never sees it. **Instead:** A table the route reads, or the value written into the statement.
- `query_text` (is pointed at). No query() around SQL text. query_table on a route's parameter is fine. **Instead:** Write the statement itself.
- `new_macro` (is pointed at). A new macro needs a reason a view cannot meet. A macro's argument is pasted as text at every mention, so never hand one an expression. **Instead:** A view; a column of a first step.

## Reading data

- `whole_files` (stops a merge). Read with the streaming readers and their options. read_text and read_blob take a file whole and are never a way to use less memory. **Instead:** read_json, read_ndjson, read_csv, read_parquet, with the columns named.
- `recursive_glob` (stops a merge). No ** glob in read_text, read_blob or read_lines. **Instead:** List the files, prune by name and size, read the ones left.
- `regex_on_data` (is pointed at). Regex only on web pages and log lines. **Instead:** parse_path, typed read_json columns, webbed for HTML, string_split.
- `json_by_hand` (stops a merge). No json_each and no hand-typed structure for JSON. **Instead:** read_json infers the types (union_by_name := true); dot access on the structs.
- `json_ladder` (is pointed at). No json_extract on nested fields. **Instead:** read_json and its typed columns.
- `null_stays_null` (is for the reader to judge). A missing value stays NULL: it means the source did not say. No coalesce to a made-up default. **Instead:** NULLIF(x, ''); let coverage report the gap.
- `null_in_not_in` (stops a merge). No NOT IN over a subquery whose column can be NULL. **Instead:** NOT EXISTS, or an anti join.

## Building and running statements

- `text_building` (stops a merge). Never build SQL with printf or format, and no chr() for a quote. **Instead:** Parameters of the route; quote_literal(col) with one concat.
- `direct_duckdb` (stops a merge). App code never opens DuckDB. SQL is a route in db/routes, asked through Quack API. **Instead:** A CREATE ROUTE and a call to it.

## Proof

- `run_it` (is for the reader to judge). Run it and show the rows before offering it. **Instead:** The command and what it printed, in the pull request.
- `prove_rewrite` (is for the reader to judge). A rewrite is proved on the same data: old and new, EXCEPT ALL both ways, on several inputs, one with every option left out. **Instead:** plugin/perf/scenario.ts on both checkouts.
- `measure_claims` (is for the reader to judge). A claim about speed, a crash or wrong rows cites a query that was run. When memory runs out, find the fault instead of raising a limit. **Instead:** EXPLAIN ANALYZE: time, peak memory, rows read by each step.
- `never_impossible` (is for the reader to judge). 'Needs a literal', 'extension missing' and 'the server is down' are things to put right, not findings. **Instead:** quackapi_selfdispatch writes the statement a reader cannot bind.

What was slow here and why, and how to judge what no pattern can see, is in `review-sql`. A mistake alok points out becomes a row in the rules file with a planted fault in
`plugin/test/review.test.ts`, the same day.
