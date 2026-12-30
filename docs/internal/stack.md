# What this is built with

Each piece was chosen by alok for a job, and this page says whether the running product uses it for that job. `npm run review -- architecture` looks for every piece in the product's own code on each review (`plugin/review/checks/architecture.ts`). Only alok drops a piece: one that nothing calls is put to its job.

Checked 2026-12-23.

| Piece | Its job here | State |
|---|---|---|
| Quack API (`quackapi`) | The data server: the SQL routes the plugin reads through | **In use, for everything.** The plugin asks DuckDB for homes, places, fetching, the map and the SQL ChatGPT writes through its routes, and has no DuckDB library of its own ([architecture-quack.md](../architecture-quack.md)) |
| DuckDB | All data | Used, always as a server of its own, never as a library in Node |
| `webbed` | Links, fields and text out of HTML and XML | Used for Apartment List, FSBO.com, Coldwell Banker, Xome and the sites' sitemaps: no home lost, 261 addresses and 943 ZIP codes gained on about 1,500 saved pages. Rentable keeps its text cuts, because its markup is not valid XML and webbed took twice the time for the same homes ([what was measured](../research/extensions-trial.md)) |
| `sitemap` | Finding a site's pages from its own sitemap | **The job is done, the extension waits.** Sitemaps tell a search which town a site files a ZIP code under (`db/sitemap.sql`). The extension finds nothing on the live sites with DuckDB 2.0.1, because it needs two headers they do not send, so curl fetches the files and `webbed` reads them until that is mended ([measured](../research/extensions-trial.md)) |
| `netquack` | Taking web addresses apart | Used in `rentable.sql` (`parse_uri`): no difference on 71,625 addresses. `extract_path` and `normalize_url` are not used, because they change addresses that must stay as they are ([measured](../research/extensions-trial.md)) |
| Official TypeScript MCP SDK | The MCP server | Used |
| `us_address_standardizer` | One spelling for an address | A checker: a key made from it matches 81 of 98 known pairs of addresses, ours 95. What it did better showed gaps in our rules, now fixed in `db/addresses.sql` ([measured](../research/extensions-trial.md)) |
| FineType | Telling what kind of value a column holds | Tried: it goes by the column's name and calls prices in a column named address an address. A second opinion in tests, not built yet ([measured](../research/extensions-trial.md)) |
| `duckdb_mcp` | None yet | Kept for later. Tried on 2026-12-30 with one small tool, as a stand-in for the plugin's MCP server: it answers in text only and a tool cannot name the page that draws its answer, so the official SDK keeps that job ([compared](../architecture-quack.md#why-mcp-is-not-a-quack-api-route)) |

What this page taught: a review once listed "the server loads `quackapi` and calls nothing in it" as a fault of the loading. It should have asked why nothing called it. A review that checks the code only against itself cannot see a piece that is missing, so every review now also checks it against this list.
