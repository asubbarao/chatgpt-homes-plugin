# Telemetry: what the server logs, and how to read it

The server writes one JSON line per event to standard output, and we ask questions of those lines with DuckDB. Each line must be enough to answer "is it working, how fast, and if not, which part broke?" without saying who asked or what they were looking for.

There is no OpenTelemetry SDK, collector or hosted tracing for now, because there is one process on one server and nothing to follow between services. Where OpenTelemetry already has a name for a field (`service.version`, `mcp.method.name`, `gen_ai.tool.name`, `error.type`) we use it, so those need no renaming if we move. The names for MCP come from [conventions still marked Development](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/mcp/README.md), so they may change. The rest (`outcome`, `homes.*`, the `fetch.task` fields) are ours. One unit would change: OpenTelemetry records MCP durations in seconds, and we log milliseconds.

**Add OpenTelemetry when** any of these is true:

- a request crosses a second service or process, so one line can no longer tell its story
- we often need to know which fetches made one particular search slow, which takes linked spans
- somebody is on call and needs dashboards and alerts rather than a query

DuckDB can still be the reader then: its community extension [`otlp`](https://duckdb.org/community_extensions/extensions/otlp) queries OpenTelemetry logs, traces and metrics from files.

## What makes a good line

| Bad | Good | Why |
|---|---|---|
| `page\|https://site.example/austin-tx?beds=2: the site answered 502` | `{"event_name":"fetch.task","source":"xome","kind":"page","state":"failed","error":"the site answered 502",…}` | The bad line cannot be counted without picking text apart, and its address holds the search |
| `Searching homes…` then `done` | One `mcp.tool_call` when the call ends, with `outcome` and `duration_ms` | Two lines must be matched up, and a crash leaves half a story |
| `"error": "it broke"` | `"error.type": "TypeError"` | A short, fixed set of values can be grouped |
| `"args": {"city":"Austin","max_price_usd":2400}` | `"homes.asked": ["city","must_have"]` | Shows which inputs get used, and nothing about the person |
| `"homes": [ …12 homes… ]` | `"homes.returned": 12` | A count answers the health question; the homes only add size and risk |

`plugin/src/log.ts` writes the good ones, and `plugin/test/log.test.ts` checks that nothing asked for gets into them. When a fetch fails, the whole error and the page's address stay in `fetch_tasks`, on the server.

## Levels

| `severity_text` | Use it when | Examples |
|---|---|---|
| `INFO` | It did what it should | A call that answered, a page read, a person who closed the chat |
| `WARN` | Something was lost but the person still got an answer | A site refused, a page failed, a tool told ChatGPT its input was not usable |
| `ERROR` | Our code broke | An exception inside a tool |

A site failing is a `WARN`, because the other sites still answer. Keep `ERROR` for what somebody should fix, or people stop reading it.

## The events

Every line has `timestamp` (ISO 8601, UTC), `severity_text`, `event_name` and `service.version`.

**`mcp.tool_call`**: one per tool call, when it ends.

| Field | Meaning |
|---|---|
| `mcp.method.name` | Always `tools/call` |
| `gen_ai.tool.name` | The tool, such as `search_homes` |
| `duration_ms` | From call to answer. For `homes_updates` this is mostly waiting, by design: it answers when the next page lands |
| `outcome` | `ok`; `tool_error` (we answered with a message saying what to fix); `exception` (our code threw); `cancelled` (the caller left) |
| `error.type` | Only on failure. The class of the exception; `-32602` when the input did not match the tool's schema or there is no such tool; else a fixed word for why we turned it down, such as `city_misspelt`, `county_for_city`, `nowhere_named`, `too_many_cities` or `not_on_file`; for `query_places`, `bad_query` when the query was wrong and `map_stopped`, `out_of_memory`, `query_too_long` or `answer_too_large` when the map could not do it |
| `client.name` | Which program called: the first word of its user agent, so that ChatGPT can be told from our own tests |
| `request_id` | Ties together the lines of one request. It does not identify a conversation or a person |
| `homes.asked` | Names of the argument fields used, never their values |
| `homes.refused` | With `-32602`: names of the fields that were missing or wrong, never what was in them |
| `homes.returned`, `homes.total_matches` | Homes sent back, and homes that fit |
| `homes.still_loading` | How many things were still on their way when we answered |
| `homes.could_not_read` | How many sources failed for this answer |
| `homes.partial` | True when the answer is not everything there is. Also true while pages are loading |
| `homes.zip_codes_fitting` | `find_areas` only: how many ZIP codes fit |
| `memory_mb` | What the whole container held in memory when the call ended, all its processes together. Left out where there is no container |
| `memory_homes_mb`, `memory_sql_mb`, `memory_front_mb` | The same by part: the homes' process, the one for ChatGPT's SQL (until 2026-12-30 `memory_map_mb`, two processes together), and the server itself |

A number is left out when the tool's answer has no such number.

**`mcp.request`**: one per request that is not a tool call, such as `initialize` or `tools/list`, with `mcp.method.name`, `duration_ms`, `outcome` (`ok`, `error`, `cancelled`) and `client.name`. A burst of `initialize` with no tool call after it means ChatGPT connects but never uses us.

**`fetch.task`**: one per fetch, when it ends.

| Field | Meaning |
|---|---|
| `source` | The site, `realestatedataset` or `census` |
| `kind` | `page` (a listing page), `zip` (one ZIP code's home records), `locate` (looking up addresses) |
| `state` | `done` or `failed` |
| `waited_ms` | From asked to started. High means our own limit for that site is the bottleneck |
| `duration_ms` | From started to finished. High means the site is slow. Empty if it never started |
| `refused` | The site said no, so we leave it alone for a while |
| `error` | Why it failed, in our own words, with no web address in it |

A site that is already closed to us is not asked, so it leaves no line; `homes.could_not_read` counts it. The control table `fetch_tasks` holds the same facts, but only the latest try of each task: asking again overwrites the row. The log keeps the history.

### The flight recorder: what a process was doing when it died

`plugin/src/recorder.ts` writes these. Two sources feed it. [DuckDB's own logger](https://duckdb.org/docs/2.0/operations_manual/logging/overview) is switched on by `db/log.sql`: `QueryLog` has a line as a statement begins, and `Metrics` has its time and its error as it ends, which [Quack API adds](https://github.com/asubbarao/quackapi/blob/main/QUERY_LOGGING.md). It writes to standard output without a buffer, so the last lines are there when the process is killed in the middle of a statement. The other source is the system: `/proc` and the container's `memory.events`.

| Event | Meaning |
|---|---|
| `data.question` | One question to a database that took 250 ms, failed, or left its process 20 MB larger: `part`, `route`, `duration_ms`, how long it waited for its turn before that (`waited_ms`, of the [heavy ones](speed.md#heavy-questions-two-at-a-time-and-a-lower-ceiling)), `status`, `error.type`, the memory of that process before, after and at most, how many others the process was answering when it began (`beside`) and how many of those were of the same route (`same_beside`) |
| `data.questions` | All the quicker ones of ten seconds, by route: how many, how long together, the longest. So every question is counted, and a city's hundreds do not push everything else out of the log |
| `data.statement` | A DuckDB statement that took 250 ms or failed: its `duration_ms`, `error.type` and shape |
| `memory.high` | While anything is under way, the memory is looked at four times a second and told each time it is 50 MB higher: the whole, by part, each database process by itself (`processes`) and the routes `under_way` with how long so far |
| `data.memory` | At the same moments, DuckDB's own view: what its memory is `used_for` ([`duckdb_memory()`](https://duckdb.org/docs/2.0/sql/meta/duckdb_table_functions)), how much each of the `statements` took and wrote to disk ([`duckdb_live_query_metrics()`](https://duckdb.org/docs/2.0/dev/metrics)), the merged tables it keeps, and `uncounted_mb`: what the process holds that DuckDB does not count, so that `memory_limit` cannot keep it down |
| `data.out_of_memory` | An `ERROR` with the same fields, at the moment a question ran out of DuckDB's own limit |
| `data.ended` | See below. It now also has the routes `under_way`, the `statements` that had begun and not ended, the last and the most memory seen, and the kind of trouble in its `last_words` |
| `data.start` | A database process started: how long it took, the versions of DuckDB and Quack API, its settings and, of the one for ChatGPT's SQL, the addresses it stood at (`addresses_mb`) |
| `server.exit` | The server ended: its exit `code`, for how long it had been up, and the memory held |
| `server.vanished` | Told by the next start, because a server the system kills cannot say so. A small file beside the homes says when it was last seen, with how much memory and what under way; a server that ends in order takes it away. An `ERROR` if something was under way, else a `WARN`. A deploy starts with a new disk, so it finds no such file |

A statement's shape is its SQL with every text, number, quoted name and comment taken out, cut at 160 characters. SQL that ChatGPT wrote is not told at all, only its time and its kind of error.

**What killed it?** Read the lines before the end, newest last:

```sql
SELECT "timestamp", event_name, coalesce(why, signal, route, "error.type") AS what, memory_mb, under_way, used_for, statements
FROM read_json('logs/*.jsonl', format = 'newline_delimited', ignore_errors = true, columns = {
  'timestamp': 'TIMESTAMPTZ', 'event_name': 'VARCHAR', 'why': 'VARCHAR', 'signal': 'VARCHAR', 'route': 'VARCHAR', 'error.type': 'VARCHAR',
  'memory_mb': 'INTEGER', 'under_way': 'VARCHAR[]', 'used_for': 'VARCHAR[]', 'statements': 'VARCHAR[]'})
WHERE event_name IN ('memory.high', 'data.memory', 'data.question', 'data.out_of_memory', 'data.ended', 'server.vanished', 'server.exit')
ORDER BY "timestamp";
```

`npx tsx evals/health.ts` names each death and what was under way by itself, and so does `sh deploy/status.sh`.

**Looked at and not used.** DuckDB's `HTTP` and `FileSystem` log types hold web addresses and file names. Its log files (`storage = 'file'`) would be on a disk that a deploy throws away. The community extensions [`otlp`](https://duckdb.org/community_extensions/extensions/otlp) (reads OpenTelemetry, does not send DuckDB's own), [`quack_metrics`](https://duckdb.org/community_extensions/extensions/quack_metrics) (counts and times, no memory) and [`system_stats`](https://duckdb.org/community_extensions/extensions/system_stats) (the machine's memory, not a process's) say less than the above about why a process died.

**`places.walk`**: only when what is outside the homes' doors could not be looked up, always a `WARN`.

**`server.start`**: `duration_ms`, how long until the server could answer. **`control_table`**: only when the control table itself fails, always an `ERROR`.

These say that something broke outside a tool, and each is an `ERROR`:

| Event | Meaning |
|---|---|
| `data.ended` | A DuckDB process ended by itself: which one (`serve`), its `exit_code` and `signal`. With `why` = `fatal fault` the server ended it, because DuckDB refuses every question after such a fault. With `why` = `out of memory: the system ended it` the container's own count of such ends went up. The next question starts it again |
| `data.give_back` | A `WARN`: the homes' process could not hand back the memory it keeps in case, or ended meanwhile. Now and then it does no harm; every time, memory climbs with each city again |
| `homes.saved` | At a start on Railway: whether the homes of before are still there, and how many MB. `too large, begun afresh` after about ten cities is meant to be; `read by other SQL, begun afresh` belongs to a deploy that changed the SQL; `none yet` at each start means that the volume is not where it was |
| `data.set_aside` | The file of homes could not be opened and an empty one took its place. The old one is beside it, ending in `.broken`; on Railway's volume only until the next start, for want of room |
| `server.crash` | Nobody caught an error and the server ended: its class, and the file and line of ours it came from (`at`). The host starts it again |
| `health` | `/health` found a part that does not answer within 15 seconds: `homes`, `map`, or `questions` (ChatGPT's own SQL) |

## Never log

| Never | Why |
|---|---|
| What the person typed | We never receive the chat itself, but `other_wishes` and place labels arrive in the person's own words |
| Argument values: cities, ZIP codes, coordinates, budgets | A place somebody searches near can be their work, their child's school or a relative's home |
| Addresses, `home_id`s | They show which home somebody looked at |
| Web addresses of pages we fetch, and task names | They contain the city, ZIP code and price range |
| IP addresses, ChatGPT's conversation id, tokens | They identify a person or a chat, or give access |
| Raw error text from a library | Input checks and DuckDB can quote the value or address they failed on |

OpenAI's [security guide](https://developers.openai.com/plugins/guides/security-privacy) asks for the same: redact personal data before logging, and avoid raw prompt text.

## Getting the lines into DuckDB

On Railway, `railway logs --deployment --since 24h --lines 5000 --json > logs/today.jsonl` saves them, where Railway's command line is signed in. Without `--json` they are not JSON, and without `--lines` they stop at 500. They cover only the version now running, so `deploy/railway.sh` saves them in `logs/` before each deploy. `plugin/evals/health.ts` holds the limits below and prints what it finds. `sh deploy/status.sh` does all of it at once: health, the last deploys, memory and processor of the last 12 hours, the bill, and what the logs of the last day say.

Run this once per session. Naming the columns means a field nobody has logged yet is empty rather than an error, and lines that are not JSON are skipped.

```sql
CREATE OR REPLACE TEMP VIEW log AS
FROM read_json('logs/*.jsonl', format = 'newline_delimited', ignore_errors = true, columns = {
  'timestamp': 'TIMESTAMPTZ', 'severity_text': 'VARCHAR', 'event_name': 'VARCHAR', 'service.version': 'VARCHAR',
  'duration_ms': 'DOUBLE', 'gen_ai.tool.name': 'VARCHAR', 'outcome': 'VARCHAR', 'error.type': 'VARCHAR', 'request_id': 'VARCHAR', 'client.name': 'VARCHAR', 'mcp.method.name': 'VARCHAR',
  'homes.asked': 'VARCHAR[]', 'homes.returned': 'INTEGER', 'homes.total_matches': 'INTEGER', 'homes.still_loading': 'INTEGER',
  'homes.could_not_read': 'INTEGER', 'homes.partial': 'BOOLEAN', 'homes.zip_codes_fitting': 'INTEGER',
  'source': 'VARCHAR', 'kind': 'VARCHAR', 'state': 'VARCHAR', 'waited_ms': 'DOUBLE', 'refused': 'BOOLEAN', 'error': 'VARCHAR'})
WHERE event_name IS NOT NULL;
```

## The health questions

**1. Are the tools working?** Failures per tool, leaving out people who left.

```sql
SELECT "gen_ai.tool.name" AS tool, count(*) AS calls,
       count(*) FILTER (outcome = 'tool_error') AS tool_errors,
       count(*) FILTER (outcome = 'exception') AS exceptions,
       round(100 * avg((outcome IN ('tool_error', 'exception'))::INT), 1) AS failed_pct
FROM log WHERE event_name = 'mcp.tool_call' AND outcome <> 'cancelled'
GROUP BY ALL ORDER BY failed_pct DESC, calls DESC;
```

**2. Are they fast enough?** Half of calls are quicker than `p50_ms`, and 95 in 100 are quicker than `p95_ms`. `homes_updates` is left out because it waits on purpose.

```sql
SELECT "gen_ai.tool.name" AS tool, count(*) AS calls,
       round(quantile_cont(duration_ms, 0.5)) AS p50_ms, round(quantile_cont(duration_ms, 0.95)) AS p95_ms
FROM log WHERE event_name = 'mcp.tool_call' AND outcome = 'ok' AND "gen_ai.tool.name" <> 'homes_updates'
GROUP BY ALL ORDER BY p95_ms DESC;
```

**3. Which site is failing, and is the delay theirs or ours?** A high `p95_wait_ms` is our limit; a high `p95_ms` is their speed.

```sql
SELECT source, kind, count(*) AS tasks,
       round(100 * avg((state = 'failed')::INT), 1) AS failed_pct, count(*) FILTER (refused) AS refusals,
       round(quantile_cont(duration_ms, 0.95)) AS p95_ms, round(quantile_cont(waited_ms, 0.95)) AS p95_wait_ms
FROM log WHERE event_name = 'fetch.task'
GROUP BY ALL ORDER BY failed_pct DESC, tasks DESC;
```

**4. Do searches find homes?** `short_pct` counts only answers that are still partial with nothing left to load.

```sql
SELECT count(*) AS searches,
       round(100 * avg(("homes.total_matches" = 0)::INT), 1) AS nothing_fits_pct,
       round(100 * avg(("homes.partial" AND "homes.still_loading" = 0)::INT), 1) AS short_pct,
       round(100 * avg(("homes.could_not_read" > 0)::INT), 1) AS source_missing_pct
FROM log WHERE event_name = 'mcp.tool_call' AND "gen_ai.tool.name" = 'search_homes' AND outcome = 'ok';
```

**5. Did the last release make it worse?**

```sql
SELECT "service.version" AS version, min("timestamp") AS first_seen,
       count(*) FILTER (event_name = 'server.start') AS starts,
       round(max(duration_ms) FILTER (event_name = 'server.start')) AS slowest_start_ms,
       count(*) FILTER (event_name = 'mcp.tool_call') AS calls,
       count(*) FILTER (outcome = 'exception') AS exceptions
FROM log GROUP BY ALL ORDER BY first_seen;
```

**6. Which inputs does ChatGPT use?** A field that is never used may have an unclear description.

```sql
SELECT "gen_ai.tool.name" AS tool, field, count(*) AS calls
FROM (SELECT "gen_ai.tool.name", unnest("homes.asked") AS field FROM log WHERE event_name = 'mcp.tool_call')
GROUP BY ALL ORDER BY tool, calls DESC;
```

## When someone acts

These are **starting guesses**. Replace them after a week of real lines. Ignore a percentage built on fewer than 20 calls.

| Watch | Act when | First thing to do |
|---|---|---|
| Exceptions | Any | Read `error.type`, find the tool, write a failing test |
| Tool errors | Over 5% of a tool's calls in a day | See which fields were used (query 6); fix the description |
| `show_homes`, `get_home`, `find_areas` p95 | Over 500 ms | Look at the query. OpenAI says a widget [feels sluggish](https://developers.openai.com/plugins/deploy/troubleshooting) beyond a few hundred ms |
| `search_homes` p95 | Over 15 s | Query 3 says whether it is a site or our limit |
| A site's failed fetches | Over 20% in a day | Open its page; its parser or limit in `fetch_sources` may need a change |
| Refusals | Any | Leave it closed. Do not retry or work around it |
| Searches where nothing fits | Over 25% in a day | Run the same kinds of search by hand; a parser may be reading nothing |
| `memory_mb` | Over 900 of 1,000 | Lower `HOMES_MEMORY`, or find the search that takes it |
| A process died, or a database ran out of memory | Any | The query under "What killed it?" |
| Server start | Over 10 s, or over 20 starts in a day | Starts after 15 idle minutes are normal; others mean a crash |

A server that is down logs nothing, so the Loop workflow asks `/health` from outside every Monday. Not more often: each time wakes the server, and a monitor that asks every few minutes would keep it awake and use up the free credit in about three weeks.

## What the server cannot know

The server sees tool calls and nothing else. It cannot know:

- what the person asked, or whether ChatGPT understood it
- that ChatGPT should have called a tool and did not
- what ChatGPT then told the person, and whether it was true
- whether the list showed up on screen, or whether the person was happy
- which calls belong to one conversation, because we keep no conversation id
- calls that never reached a tool, such as a wrong address or a tool name that does not exist

[agentic.md](agentic.md) covers the first three.
