# Flame graphs: where the database's time goes

```sh
cd plugin
npm run flame                             # one round, under a minute; --rounds 3 for more
npm run flame -- --against <commit>       # this code against another commit, four rounds of each in turns: about seven minutes
```

It asks every question of the [speed tests](speed.md) and folds DuckDB's own profile of each statement into one picture. Nothing is downloaded, and it runs wherever `npm run perf -- plans` does. That one leaves a graph too, without a comparison, so there is one after every `npm run verify`.

| File in `plugin/dist/flame/` | For whom |
|---|---|
| `flame.html` | A person, on a phone too: one page that needs nothing else. Tap a bar to look inside it and to see its SQL, with a link to the line on GitHub |
| `flame.md` | A session: the slowest routes, the widest parts and, after `--against`, what changed. Under 6,000 characters |

## Reading one

A bar's width is how long that work took. What is below it happened inside it. Left and right mean nothing. Follow the widest bar down until it splits into many thin ones: that is where the time goes.

| Color | Work | What makes it smaller |
|---|---|---|
| Orange | Planning: DuckDB looks up names, writes macros out and rewrites the question, at every request and before it reads a row | Shorter SQL, macros not nested in macros, fewer requests |
| Blue | Running: reading, joining, grouping. A bar "step x" is `WITH x AS`; a step DuckDB merged into what uses it is counted under "outside the named steps" | Filters that reach the scan, joining what is already small, tables made ahead of time |
| Gray | What DuckDB counts and does not break down: most of the work of a sort (of 200,000 rows, two thirds of the time), saving, waiting | Look for an ORDER BY in that statement |

## Comparing

A bar counts as changed only when every round of one side was slower than every round of the other, and by more than 5 ms and a tenth. By chance alone four rounds a side come out that way for one bar in 35 (three rounds: one in 10), and the two floors stop most of those. Held against itself, three rounds a side, (`2768bfa`, 2026-12-31, four processors) the code showed no change at all: 9.37 and 9.29 s. Nothing else should run on the machine meanwhile.

The other commit is measured in a folder of its own with its own questions. Questions that only one of the two asks are left out, and the graph says how many. A question whose words stayed and whose arguments changed shows as a change.

## What it leaves out

Node, HTTP and Quack API's own work (2 to 4 ms a request), and the listing sites. With two processors at work the parts of a statement can add up to more than its time on the clock. The homes are made up: which route is slow there is not always which is slow for a person.

The share of planning was checked once with a sampling profiler on the same questions without profiling ([samply](https://github.com/mstange/samply), 1,000 samples a second): 1.6 s on names, types and macros and 1.6 s on finding a plan, where DuckDB says 2.1 and 1.7 s. samply also shows DuckDB's own functions, for the rare question about DuckDB itself.
