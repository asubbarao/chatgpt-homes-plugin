# Doorstep Homes

A ChatGPT plugin that finds US homes by whatever matters to you, and tells you what is outside each door.

> "A 3-bedroom house under $450,000, near a public elementary school and a park."

![ChatGPT with its answer on the left and, beside it, 99 homes for sale around Austin that fit, each with its school and park, and a map of them with the photo and price of the one pointed at](docs/images/a-search-to-buy.jpg)

*This search in ChatGPT on December 23, 2026. "Open map" on the card in the chat opens the panel on the right.*

## What it does

- **Finds homes for rent or sale, today.** Listings are read live from the listing sites, merged so that each home appears once, and joined with its public record. A home need not be for sale: a switch above the list shows the homes for sale, for rent, or not for sale, with everything else asked for kept, and the large map can show the ones not for sale beside the others.
- **Knows the country.** A map of 2.7 million places and 33,748 ZIP codes ships with the server: schools, trains, parks, groceries, rent, taxes, commute, walkability, flood and climate. ChatGPT can question it directly, so "like 78704, but cheaper" has an answer.
- **Works out the money.** "$2,900 a month and $30,000 saved" becomes the highest price to look at. For any home for sale it gives the monthly cost and the cash to buy, what letting it out would leave, and whether renting is the better deal, with everything it assumed.
- **Says how each home did.** Every wish is met, missed or not known. Not known is never shown as met.
- **Shows what living there is like.** Each home has a line with the nearest coffee, park, train and grocery by distance. Open one and they appear on the map around it.
- **Finds homes around a place.** Press a school, a park or a station on the large map, or write down an address, and the list holds the homes within a quarter mile to ten miles of it. All homes that fit are on that map, not only the ones on the list.
- **Stays in the conversation.** Compare homes, ask for more like one, give up a wish or start a new search inside the view, and ChatGPT knows what is on screen. Recent searches are kept in your browser, so going back to one is quick.

More examples, and what each one does, are in [docs/design.md](docs/design.md).

## Try it in ChatGPT

It is not in ChatGPT's plugin directory, so a search there does not find it. It is added by its address, once, in a browser on a computer:

1. Open [chatgpt.com/plugins](https://chatgpt.com/plugins), press **Add** (a **+** on some accounts) and choose **Add custom MCP server**.
2. Name: `Doorstep Homes`.
3. Connection, Server URL: `https://homes-production-4ce59832.up.railway.app/mcp`
4. Authentication: change **OAuth** to **No authentication**.
5. Tick **I understand and want to continue** and press **Create as a plugin**. If it then offers **Connect**, press that too.
6. Start a **new chat**, type `@Doorstep Homes`, pick it from the list and write what you are looking for. Without the `@`, ChatGPT may search the web instead.

Good first messages:

- Find a 3 bedroom house in Austin under $450,000 near a public elementary school and a park
- Where in Denver should I live, near a train and a park, with rent under $2,000?
- Find a 2 bedroom rental in Austin under $2,500 that allows pets

OpenAI's [help page](https://help.openai.com/articles/12584461) names Business, Enterprise and Edu for this, and Pro for servers that only read, as this one does. A Free account could add it in our own tests, on the web.

A city nobody has asked for yet is read from the listing sites while you wait, so its first homes take some seconds. The same city again is quick. The server sleeps when nobody uses it, so the very first answer can take a few seconds more. If a card in the chat stays empty, reload the page: ChatGPT sometimes [does not hand a card its content](https://community.openai.com/t/1436818) the first time.

The repository is a plugin marketplace too, laid out like [openai/plugins](https://github.com/openai/plugins). With OpenAI's Codex command line, this installs the whole package, with the skill:

```sh
codex plugin marketplace add asubbarao/chatgpt-homes-plugin --sparse .agents/plugins --sparse plugins/homes
codex plugin add homes@doorstep-homes
```

## Run it yourself

You need Node 22 and DuckDB 2.0.1, which serves the data over HTTP with [Quack API](https://github.com/asubbarao/quackapi).

```sh
git clone --depth 1 https://github.com/asubbarao/chatgpt-homes-plugin   # 760 MB; without --depth 1 it is 2.7 GB, and works too
cd chatgpt-homes-plugin
sudo sh deploy/install_duckdb.sh   # or put duckdb 2.0.1 on your PATH yourself
cd plugin
npm ci
npm run extensions # once: downloads Quack API and the other DuckDB extensions
npm start          # http://127.0.0.1:3000/mcp
npm run view       # the view in a stand-in for ChatGPT: http://127.0.0.1:3200/?scene=list
```

Check it:

```sh
npm run check && npm run lint
npm test           # the server, the SQL and the tools
npm run test:view  # the view and whole chats in a real browser, on a computer and a phone
npm run test:iphone  # the same view in the iPhone Simulator's Safari (a Mac with Xcode)
```

## How it is built

A TypeScript server on the official [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) talks to ChatGPT. Fetching, merging, ranking and the map are SQL in DuckDB processes of their own, reached over HTTP, so that one heavy question cannot take the rest down ([how it holds up](docs/architecture-quack.md)). It runs no language model: ChatGPT does the understanding, the server supplies facts and a view to look at them.

A search narrows the place on the map first and reads the listing sites last, only for the ZIP codes that can fit. The list appears with the first homes and fills in while more arrive.

| Folder | What is in it |
|---|---|
| [`plugin/src`](plugin/src) | the server: tools, fetching, search |
| [`plugin/web`](plugin/web) | the view ChatGPT draws |
| [`db`](db) | the SQL: site adapters, merging, distances |
| [`db/static`](db/static) | the map of the country: sources, terms, how to rebuild it |
| [`plugins/homes`](plugins/homes) | the package ChatGPT installs, with the skill; [`.agents/plugins`](.agents/plugins/marketplace.json) lists it |
| [`evals`](evals), [`docs/evaluation`](docs/evaluation) | golden sets, and how every part is measured |
| [`deploy`](deploy) | hosting: `railway.sh` puts the last commit live, `mac.sh` runs the same server on a Mac |

Read next: [fast, comprehensive, honest, useful: how it measures up](docs/for-hiringcafe.md), [architecture](docs/design.md), [how it did in real ChatGPT, step by step](docs/evaluation/in-chatgpt.md), [how it was made](docs/how-it-was-made.md), [the plan](docs/plan.md). Working notes are in [docs/internal](docs/internal).

`npm run verify` in `plugin/` runs every check: types, lint, tests, the view in a browser and the map's questions. Run it before merging. A push runs nothing on GitHub; a `v*` tag, or Actions > CI > Run workflow, runs the same checks there.

## Where the homes come from

Listings are read from Apartment List, Rentable, Xome, Coldwell Banker and FSBO.com, and home records from RealEstateDataset.com. The live server leaves out Apartment List, which turned down requests from a cloud server, so rentals there come from Rentable alone; every answer says so. Run on your own computer, it reads all five. Most of the listing sites forbid automated reading in their terms. Reading a few pages of them when somebody asks is a choice for this demo. A product would use a licensed feed: each site is one file in [`db/sources`](db/sources), so a feed replaces a file and nothing else changes. The home records are licensed for non-commercial use.

## Good to know

- It only reads. It books nothing, sends nothing and keeps no account.
- Sites that refuse automatic reading are left alone, so a list is never everything there is, and the view says so.
- It does not search or rank places by who lives there.
- Distances are straight lines, and area facts are typical of the area, not measured at one home.

Data: RealEstateDataset.com (CC BY-NC 4.0), © OpenStreetMap contributors, Overture Maps Foundation, US public data. Street map: OpenFreeMap, © OpenMapTiles.
