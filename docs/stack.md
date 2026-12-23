# What alok chose to build this with

alok decides the stack. This page keeps each choice in their words, the job it was chosen for and whether the running product does that job with it. `npm run review -- architecture` looks for every piece in the product's own code on each review (`plugin/review/checks/architecture.ts`). A session may not drop a piece for a reason of its own.

Checked 2026-12-22.

| Piece | In alok's words | Its job here | State |
|---|---|---|---|
| Quack API (`quackapi`) | "DuckDB, Quack API, DNS, sitemap, webbed. Like we're gonna use a lot of all those things" (12-21); "You should never call DuckDB directly" (12-22) | The data server: SQL routes the plugin reads through, and the map's refresh | **In use, for everything.** Since 12-22 the plugin asks DuckDB for homes, places, fetching, the map and the SQL ChatGPT writes through its routes, and no longer has a DuckDB library ([architecture-quack.md](architecture-quack.md)). The first routes had been deleted on 12-21, and the server stopped loading it on 12-22, both without asking |
| DuckDB | the same | All data | Used, always as a server of its own, never as a library in Node |
| `webbed` | "scrapes it out clean" with "WEBBED and others" (12-21) | Links, fields and text out of HTML | Used since 12-22 for Apartment List, FSBO.com, Coldwell Banker and Xome: no home lost, 261 addresses and 943 ZIP codes gained on about 1,500 saved pages. Rentable keeps its text cuts, because its markup is not valid XML and webbed took twice the time for the same homes ([what was measured](research/extensions-trial.md)) |
| `sitemap` | "use also netquack and or sitemap, hit that webpage, get all the links" (12-21) | Finding a site's pages from its own sitemap | Tried on 12-22, **not in the product yet**: in that trial many pages that show homes were missing from the sitemaps (44 of 47 for Rentable). alok doubts it (12-22: "something is wrong in how the query was written"), so it is being tried again. The extension also asks guessed addresses under its own name, which our rules for listing sites do not allow ([measured](research/extensions-trial.md)). The documentation crawl uses it |
| `netquack` | the same | Taking web addresses apart | Tried on 12-22, **not in the product yet**: it takes web addresses apart, we build them, and it reads no street address ([measured](research/extensions-trial.md)). alok doubts this too, and it is being tried again |
| Official TypeScript MCP SDK | "We use the TypeScript MCP, the official one" (12-21) | The MCP server | Used |
| `us_address_standardizer` | asked for in the project | One spelling for an address | Partly: set up and tested in `db/static/standardize.sql`; matching homes uses our own key |
| `duckdb_mcp` | "We can use DuckDB MCP later if we want to" (12-21) | None yet | Not used, as said |

How the drift got through: the review of 12-22 listed "the server loads `quackapi` and calls nothing in it" as a fault of the loading. It should have asked why nothing called it. The third review checked the code against itself and not against this list, which did not exist.
