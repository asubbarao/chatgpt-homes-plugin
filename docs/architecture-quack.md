# Architecture

A person asks ChatGPT for a home. The plugin reads listing sites while they wait, puts what it finds together with a map of the country, and shows the first homes in seconds and the rest as they arrive. The design is there to do that well when many people ask at once and when something goes wrong.

Three kinds of process, each with one job. A database process can fail or be replaced without the others:

```mermaid
flowchart LR
  C([ChatGPT]) -->|MCP| N["Node<br/>MCP protocol, the view, the words"]
  N -->|HTTP, typed routes| H["Quack API: homes<br/>map, homes, fetching"]
  N -->|"HTTP, /map/ask"| M["Quack API: the map alone<br/>SQL that ChatGPT wrote"]
  H <-->|curl| L[Listing sites, records, Census]
```

## What each piece is

| Piece | Its job | Why it is this |
|---|---|---|
| **Node** | Talks to ChatGPT: the tools, the page drawn in the chat, the wording. Decides what to ask for and when a search is done | The official MCP SDK is TypeScript, and waiting for many things at once is what Node is good at |
| **The homes process** | Fetches pages, keeps them, merges homes, ranks them. DuckDB, served by Quack API | All of it is SQL over pages, Parquet files and a map: work for a database, next to its data |
| **The map process** | Answers the SQL that ChatGPT writes, over ten read-only files | It is the one place where text from outside is run, so it can touch nothing else and may fail alone. It runs twice, so that ChatGPT's questions never hold up what is said about a home's surroundings |

DuckDB is a library, not a server, and Node never opens it. Called from inside Node, one question that eats the memory ends the whole program. Behind a server it has its own process, its own memory limit and typed requests.

## Holding up

| When this goes wrong | This happens |
|---|---|
| A site refuses, or asks for proof of a browser | It is asked nothing more until the time it names. The answer says which site is missing |
| A site or the Census Bureau does not answer | That one task fails after 30 seconds and may be asked for again ten minutes later. The other sites carry on |
| A site changes its pages | The number of homes it says it has is kept beside the number read, and the answer says when they do not match |
| A question asks for too much | It ends at its time, size or memory limit. The process goes on, and takes back the room it used |
| The map's process is stuck | `/health` asks both copies a question and says 503. One that cannot answer `SELECT 1` after running out of memory is ended and started again. So is the homes' process after a fault DuckDB calls fatal: until then it refuses every question |
| A database process ends | It is started again at the next request. Tasks that were half done go back in the list |
| The file of homes cannot be opened | It is put aside and an empty one takes its place, so the server always starts |
| A new version does not start | The image is started once while it is built, and one that is not healthy never goes live. One that turns out unhealthy once it is live is taken back by `deploy/railway.sh` |
| Two people search the same city | They share the pages, the merged homes and the ranking |
| The server stops half way | What had landed is in the database file, and the rest is asked for again |

## Where Quack API earns its place

[Quack API](https://github.com/asubbarao/quackapi) turns DuckDB into a web server: a route is one SQL statement with typed inputs. A small server written by hand around the DuckDB library could also pass rows along. These are the things it would have to build, and here does not:

- **A route can do the work, not only read the result.** `/fetch/page` runs `curl`, writes the page to a Parquet file and reads it back, in the database. The page never passes through Node.
- **Several statements as one step.** `quackapi_selfdispatch` lets a route create a table, copy a file or run a transaction, and fail as a whole. Landing a page and making a merge both need it.
- **Many at once.** As many fetches may be open as `fetch_sources` allows, each a request on a worker of its own, with 16 more for questions and nothing in Node holding their data. The workers are counted from that table, because each one keeps some memory of its own.
- **Types and limits.** A wrong type is answered 422 before any SQL runs. Time and size limits are settings of the server.

Where it adds nothing it is not used: MCP, the page in the chat, and deciding what to fetch next are plain TypeScript. The control table that says what is running is plain SQL.

A DTO (data transfer object) is the agreed shape of what crosses between two programs. In FastAPI it is a Pydantic model; here it is a route's `BODY TYPE` going in and its `SELECT` list coming out. A wrong type is answered 422 before any SQL runs, so nothing repeats the check in Node.

```sql
CREATE ROUTE map_areas POST '/areas' GROUP map BODY TYPE '{"areas":["VARCHAR"]}' AS SELECT …;
```

There is no Fastify. It would add a second web server between ChatGPT and the first one, with nothing to do: the MCP SDK already speaks HTTP to ChatGPT, and Quack API speaks it to the database.

## Why MCP is not a Quack API route

DuckDB can speak MCP by itself in two ways, and there is a ready-made server beside it. On 2026-12-30 one small tool, homes under a price, was served in the first two ways and by the official SDK, and the official MCP client asked each. MotherDuck's server was read, not run.

| | Structured answer | The page in the chat | Data only through Quack API |
|---|---|---|---|
| **Node with the official SDK**, as here | yes | yes | yes |
| **Quack API's own `MCP TOOL`** on a route (its main branch at `4dcafcc`, not in a release yet) | no, one block of text | no: `resources/read` is "Method not found" | yes |
| **`duckdb_mcp`**, a community extension (`c348158`, after 2.5.0) | no, one block of text | it serves the page, but a tool cannot say which page draws its answer, nor the page which hosts it may load from | no: its own server and port |
| **MotherDuck's server** (1.1.1) | JSON inside one string | no | no: it opens the file itself, with DuckDB 1.5.6, for any SQL, read-only by default |

ChatGPT needs the first two columns: `structuredContent` for the model, and `_meta.ui.resourceUri` on a tool to draw the list and the map ([reference](https://developers.openai.com/apps-sdk/reference)). So MCP stays in Node. It would stay even with both filled in: `search_homes` starts fetches, waits for them, reports progress and words the answer, which is more than one SQL statement.

Look again when Quack API's tools return `structuredContent` and carry `_meta`, and it serves resources. The tools that are little more than one route (`describe_places`, `map_places`) could then move first.

## What calling DuckDB directly had cost

Before these changes DuckDB was a library loaded into the Node process (`@duckdb/node-api`), used in six source files: `homes.ts`, `fetch.ts`, `runner.ts`, `query.ts`, `query-worker.ts`, `extensions.ts`. A server does these things by itself. Without one, each had been built by hand:

| Built by hand | Because | Now |
|---|---|---|
| `UV_THREADPOOL_SIZE=128` | The library runs each query on one of Node's four shared threads, so fetches went four at a time | The database has its own workers (`worker_threads`) |
| A child process per map, watched through `/proc` every 25 ms and killed above 1.2 GB | `SELECT len(range(100000000))` takes 7 GB whatever DuckDB's limit says, and it would have taken the homes with it | The map's Quack API process has a ceiling set by the system. The question fails, the map goes on |
| A timer that interrupts a query, and a second that kills the process if it did not listen | No time limit on a call into a library | `query_timeout_ms`: 504 |
| Every answer copied to a temporary table and measured | A few rows can be hundreds of megabytes inside Node | `max_response_bytes`: 507 |
| A protocol of messages between the two processes, with ids and a list of who is waiting | The child process has no address | HTTP |
| A merged-homes database attached in memory, kept in a map keyed by the open database, dropped by timers | Nobody else could hold what several requests share | The process holds them. `/homes/merge` makes one, `/homes/rank` reads it, and all of them go when the process does |
| A chain of promises so that two address lookups do not take the same rows | Two transactions on one library conflict | One statement (`POST /fetch/take`) takes the rows and marks them. Node still sends the few routes that write to the same table one after the other |

## Which route answers which tool

| Tool | Routes |
|---|---|
| `describe_places` | `GET /map/dictionary`, read once at start |
| `query_places` | `POST /map/ask` |
| `show_areas` | `GET /map/tags`, `POST /map/areas` |
| `show_homes`, `compare_homes`, `search_homes` (what is outside the door) | `POST /map/walks` |
| `map_places` (the view's map) | `POST /map/places`, `/map/called` for a name written down |
| `homes_on_map` (the view's map) | `POST /homes/on_map`: where every home that fits is, and how many each further wish leaves |
| `find_areas` | `POST /places/areas` |
| `search_homes`, `homes_updates`: what the place is | `POST /places/named`, `/areas`, `/zips`, `/extent`, `/address` |
| the same: what to read, and what was read | `POST /fetch/first_pages`, `/ask`, `/claim`, `/page`, `/land`, `/end`, `/state`, `/coverage` |
| the same: which homes, in which order | `POST /homes/stamps`, `/merge`, `/nearest`, `/rank`, and `/rank_unlisted` for homes not for sale |
| `get_home`, `show_homes`, `compare_homes` | `POST /homes/by_id` |

## How a search goes

1. Node asks which ZIP codes the place is, and which pages answer the question. Both are SELECTs over the map and the list of sites.
2. `/fetch/ask` writes those pages down as tasks and leaves out what is running or still fresh. `/fetch/claim` hands them out up to what each site may have open.
3. Each task is one request to `/fetch/page`, which reads the page with `curl` and lands its homes. Requests under way at the same time are each on a worker of the database. Node waits for them and holds none of what they read.
   Of a big city only a part is read at first: `/fetch/unread` gives the first few pages of each list. A site puts its list in no order that says which home is better, so these are a fair sample. The next round, three times as deep, is read when fewer than 48 homes fit, when somebody asks for more (`round`), or at once for an order by price or age. No round is started by a clock. The answer says how many pages of how many were read.
4. Homes without a point on the map are looked up at the Census Bureau, up to 300 addresses in one request. Every page asks, one lookup takes the addresses of all of them, and those still in line end when none is left.
5. `/homes/merge` makes one table of the homes on the market in those ZIP codes, shared by everybody who looks there, and `/homes/rank` answers the question from it. At a landing `/homes/stamps` says which ZIP codes changed; only those are merged again and the rest is taken from the table before. A list whose homes did not change is not ranked again.
   Homes that no site lists are not in that table. A ZIP code has up to 45,000 of them, they are the same for every search, and each is a place of its own, so there is nothing to put together. `/homes/rank_unlisted` judges and counts them while it reads them from the saved records, and keeps only the best few; the map and an opened home read them there too. What their features name is worked out once, when they land: a trigger on `records` writes it into the small table `record_features`. Node puts the two lists together. Copying them into every search's table is what ran the server out of memory on 2026-12-29 ([measured](evaluation/speed.md#homes-not-for-sale-several-people-at-once)).

What a home must have goes to `/homes/rank` as typed rows (`{"what":"max_price","most":2000}`) and is judged by one macro, `home_meets` in `db/7_criteria.sql`. Before, Node wrote that part of the SQL as text for every question.

## SQL that ChatGPT writes

`query_places` is the one place where SQL comes from outside. It has a process to itself, so the worst question cannot touch a home:

- DuckDB's own parser reads the text. It must be one `SELECT`, and may not call `query()` or any `quackapi_` function, since those run other SQL or stop the server.
- The process can open the ten files of the map and nothing else: no network, no other file, no setting, no environment.
- 200 rows, 200 thousand characters, 10 seconds, and 3 GB of address space.

## Running it

`npm start` starts Node, which starts the Quack API processes (`plugin/src/quack.ts`), each on a free port of `127.0.0.1` with a key made for that start. A process ends when Node does, and one that ends by itself is started at the next request. On Modal it is the same, in **one container**: the list on a screen must ask the server that is reading for it, and a second container would add a network hop and a second cold start for nothing. The routes are the boundary, so moving the database to a container of its own later changes an address and nothing else.

Found on the way, and kept here because it is easy to write: `quackapi_serve(threads := 2)` ended the process in 12 of 60 starts ("Resource deadlock avoided"), because it changes the number of threads from one of them. `SET threads = 2` before serving did not, in 120 starts. The fix is [quackapi 75](https://github.com/asubbarao/quackapi/pull/75); until it is released the plugin sets the number first.

Two things to know when writing a route: a variable (`SET VARIABLE`) is seen only by the connection that set it, so a route must read a table instead; and a statement a route cannot hold (`CREATE TABLE`, `COPY`, a transaction) goes through `quackapi_selfdispatch`, whose failure must be passed on (`answered` in `db/routes/plugin.sql`).
