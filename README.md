# ChatGPT Home Search

> The TypeScript plugin in [`plugin/`](plugin/) replaces the Python prototype described below. Design and status: [docs/design.md](docs/design.md). To run it: `cd plugin && npm install && npm test && npm start`, then connect to `http://127.0.0.1:3000/mcp`.
>
> Every push is checked by [GitHub Actions](.github/workflows/ci.yml): types, lint, tests, and the MCP contract against a running server. A push to `main` or a `v*` tag is then deployed to Modal and the live server checked.

Search US residential property records in ChatGPT, including homes that are off the market. Sort the returned homes, compare two side by side, open a location in Google Maps, or load another page. Each Philadelphia result links to the city's property record.

## Run locally

Install [uv](https://docs.astral.sh/uv/), then run `uv run --locked python server.py`. The first run downloads DuckDB 2.0.0 and the signed `quackapi` and `duckdb_mcp` extensions from DuckDB Community. Connect an MCP client over Streamable HTTP to `http://127.0.0.1:3000/mcp`. Clients that support MCP Apps render the interactive view. Other clients receive the same structured records.

For ChatGPT developer mode, put the server behind a reachable HTTPS endpoint that forwards requests with the local Host header. Register its `/mcp` URL as an app and select it in a chat. [Apps SDK connection guide](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/)

## Try a search

> Find single-family homes in Austin, Texas with a building footprint of at least 1,500 square feet.

This calls `search_homes` with `{"city":"Austin","state":"TX","property_type":"single-family","min_footprint_sqft":1500}`. Select two results to compare them. Try the same search in Seattle.

For more detailed filters, try the Philadelphia assessor data.

> Find single-family homes in Philadelphia ZIP 19128 with at least three bedrooms, two bathrooms, 1,300 sq ft, a garage and central air. Limit the assessed value to $650,000.

> Keep those requirements and only show homes built since 1950.

The second search calls `search_homes` with these arguments.

```json
{
  "zip_code": "19128",
  "property_type": "single-family",
  "min_bedrooms": 3,
  "min_bathrooms": 2,
  "min_sqft": 1300,
  "min_year_built": 1950,
  "max_value_usd": 650000,
  "required_features": ["garage", "central air"],
  "limit": 5
}
```

## Coverage and interpretation

- **National public data** comes from [USA Structures](https://www.arcgis.com/home/item.html?id=0ec8512ad21e4bb987d7e848d14e7e24). Search by city and state or ZIP, single-family or multi-family occupancy, and minimum building footprint. Results require mapped addresses. Some areas have missing addresses or classifications. Footprint measures ground coverage and can differ substantially from total living area. A footprint request always uses this source.
- **Philadelphia, PA** uses the [Office of Property Assessment](https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/) via the city's CARTO SQL API. No key is required. The query selects residential building types with usable addresses, coordinates and living area. OPA reports whole bathrooms. A request for at least 1.5 requires two recorded bathrooms.
- **Other US areas** use [RentCast property records](https://developers.rentcast.io/reference/property-records) when the server has the `RENTCAST_API_KEY` environment variable. Supply a ZIP or a correctly capitalized city and two-letter state. Each tool call sends one request and checks up to 100 candidates for required features and assessed value. A sparse page may have more records to search.
- **Values** are municipal assessments in Philadelphia and the latest reported tax assessments from RentCast elsewhere. These records establish neither current asking price nor availability. Multi-family records can describe entire buildings.
- **Filters** include single-family, multi-family or condo, plus garage, central air, fireplace, single story and off-street parking. Every requested feature must be documented. RentCast uses confirmed garages for off-street parking.
- **Pagination** returns up to 20 homes per call. The widget sends back the original query with `offset` set to `next_offset` when more records are available. Sorting applies to loaded homes.

## Request path

1. The Python MCP SDK handles Streamable HTTP and attaches the ChatGPT widget resource and input schema to the published tool.
2. The [DuckDB MCP extension](https://duckdb.org/community_extensions/extensions/duckdb_mcp) runs in memory with its built-in tools disabled. Its `search_homes` SQL tool calls the [QuackAPI](https://duckdb.org/community_extensions/extensions/quackapi) route `POST /homes` through `quackapi_request` in the same DuckDB process.
3. The route invokes a Python function that selects the provider and sends a filtered HTTPS request. The provider supplies the property records on demand. The adapter converts DuckDB MCP's text result to structured content for the widget.

Only `/mcp` is exposed over HTTP. The search route is internal. Queries requiring details absent from a provider return a coverage explanation so the user can decide which requirements to keep.
