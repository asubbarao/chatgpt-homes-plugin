"""Publish the QuackAPI search route through DuckDB's community MCP extension."""

import asyncio
import json
import os

import duckdb
import httpx
from pydantic import ValidationError

from models import SearchQuery, SearchResults
from properties import search_public
from rentcast import search_national
from structures import search_structures


async def search_records(client: httpx.AsyncClient, query: SearchQuery) -> SearchResults:
    city = (query.city or "").casefold()
    philadelphia = city in {"philadelphia", "philly"} and query.state in (None, "PA")
    local_zip = not city and (query.zip_code or "").startswith("191")
    if (philadelphia or local_zip) and query.min_footprint_sqft is None:
        return await search_public(client, query)

    if not query.zip_code and not (query.city and query.state):
        raise ValueError("Ask for a city and two-letter state code or a five-digit ZIP code.")
    api_key = os.getenv("RENTCAST_API_KEY")
    if api_key and query.min_footprint_sqft is None:
        return await search_national(client, query, api_key)
    return await search_structures(client, query)


async def search_homes(query: SearchQuery) -> SearchResults:
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            result = await search_records(client, query)
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        raise ValueError(f"Property service returned HTTP {status}. Please retry later.") from exc
    except httpx.RequestError as exc:
        raise ValueError("Could not reach the property service. Please retry later.") from exc
    except (ValidationError, KeyError, json.JSONDecodeError) as exc:
        raise ValueError("The property service returned incomplete or invalid records.") from exc
    result.query = query
    return result


def _provider_request(body: str) -> str:
    # DuckDB invokes this function on a worker thread. Pass only validated filters
    # to the providers and keep expected coverage errors separate from empty pages.
    try:
        query = SearchQuery.model_validate_json(body)
        return asyncio.run(search_homes(query)).model_dump_json()
    except ValueError as exc:
        return json.dumps({"error": str(exc)})


def open_backend() -> duckdb.DuckDBPyConnection:
    db = duckdb.connect()
    try:
        db.execute("INSTALL quackapi FROM community")
        db.execute("INSTALL duckdb_mcp FROM community")
        db.execute("LOAD quackapi")
        db.execute("LOAD duckdb_mcp")
        db.create_function("provider_search", _provider_request, side_effects=True)
        db.execute("""
            CREATE ROUTE homes POST '/homes'
            AS SELECT provider_search($body::VARCHAR) AS text
        """)
        db.execute("""
            SELECT mcp_server_start('memory', 'localhost', 0, '{"builtin_tools":false}')
        """)
        db.execute("""
            SELECT mcp_publish_tool(
                'search_homes',
                'Find US homes by city and state or ZIP code, regardless of sale status.',
                'SELECT decode(body) AS page FROM quackapi_request(''POST'', ''/homes'', $filters)',
                '{"filters":{"type":"string"}}', '["filters"]'
            )
        """)
        return db
    except Exception:
        db.close()
        raise


def mcp_request(db: duckdb.DuckDBPyConnection, method: str, params: dict) -> dict:
    request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    with db.cursor() as cursor:
        raw = cursor.execute("SELECT mcp_server_send_request(?)", [json.dumps(request)]).fetchone()[0]
    response = json.loads(raw)
    if "error" in response or response["result"].get("isError"):
        raise RuntimeError("DuckDB could not complete the property search.")
    return response["result"]


def call_search(db: duckdb.DuckDBPyConnection, query: SearchQuery) -> dict:
    result = mcp_request(db, "tools/call", {
        "name": "search_homes",
        "arguments": {"filters": query.model_dump_json()},
    })
    # duckdb_mcp serializes the SQL result set as a JSON array in a text block.
    row, = json.loads(result["content"][0]["text"])
    page = json.loads(row["page"])
    if "error" in page:
        raise ValueError(page["error"])
    return page
