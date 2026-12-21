import os
from json import JSONDecodeError
from pathlib import Path
from typing import Annotated

import httpx
from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations
from pydantic import Field, ValidationError

from models import Feature, PropertyType, SearchQuery, SearchResults
from properties import search_public
from rentcast import search_national


app = FastMCP(
    "US Home Search", stateless_http=True, json_response=True, port=3000, log_level="WARNING"
)
WIDGET_URI = "ui://homes/results.html"


@app.resource(
    WIDGET_URI,
    mime_type="text/html;profile=mcp-app",
    meta={"ui": {"prefersBorder": True}},
)
def home_results() -> str:
    """Interactive property results and comparison view."""
    return Path(__file__).with_name("widget.html").read_text(encoding="utf-8")


async def search_records(client: httpx.AsyncClient, query: SearchQuery) -> SearchResults:
    city = (query.city or "").casefold()
    philadelphia = city in {"philadelphia", "philly"} and query.state in (None, "PA")
    local_zip = not city and (query.zip_code or "").startswith("191")
    if philadelphia or local_zip:
        return await search_public(client, query)

    if not query.zip_code and not (query.city and query.state):
        raise ValueError("Ask for a city and two-letter state code or a five-digit ZIP code.")
    api_key = os.getenv("RENTCAST_API_KEY")
    if not api_key:
        raise ValueError(
            "This server covers Philadelphia, PA. Other US locations require a "
            "RENTCAST_API_KEY configured on the server. This is a coverage limit."
        )
    return await search_national(client, query, api_key)


@app.tool(
    title="Search US homes",
    annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=True),
    meta={
        "ui": {"resourceUri": WIDGET_URI},
        "openai/outputTemplate": WIDGET_URI,
        "openai/widgetAccessible": True,
        "openai/toolInvocation/invoking": "Searching property records",
        "openai/toolInvocation/invoked": "Property search complete",
    },
)
async def search_homes(
    city: str | None = None,
    state: Annotated[str | None, Field(description="Two-letter US state code")] = None,
    zip_code: Annotated[str | None, Field(description="Five-digit US ZIP code")] = None,
    min_bedrooms: Annotated[int, Field(ge=0)] = 0,
    min_bathrooms: Annotated[float | None, Field(ge=0)] = None,
    min_sqft: Annotated[int | None, Field(ge=0)] = None,
    min_year_built: Annotated[int | None, Field(ge=1, le=9999)] = None,
    property_type: PropertyType | None = None,
    max_value_usd: Annotated[int | None, Field(ge=0, description="Maximum tax assessment in USD")] = None,
    required_features: list[Feature] | None = None,
    limit: Annotated[int, Field(ge=1, le=20)] = 10,
    offset: Annotated[int, Field(ge=0)] = 0,
) -> SearchResults:
    """Find residential properties by city and state or ZIP, regardless of sale status.

    Philadelphia uses public records. Other US locations require server-side RentCast access.
    Assessments do not establish asking prices or availability. Explain unsupported criteria
    and ask before substituting an assessment for a purchase budget. Keep all prior constraints
    on follow-ups unless changed. Use next_offset with identical filters to see more records.
    """
    query = SearchQuery(
        city=city,
        state=state,
        zip_code=zip_code,
        min_bedrooms=min_bedrooms,
        min_bathrooms=min_bathrooms,
        min_sqft=min_sqft,
        min_year_built=min_year_built,
        property_type=property_type,
        max_value_usd=max_value_usd,
        required_features=required_features or [],
        limit=limit,
        offset=offset,
    )
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            result = await search_records(client, query)
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        raise ValueError(f"Property service returned HTTP {status}. Please retry later.") from exc
    except httpx.RequestError as exc:
        raise ValueError("Could not reach the property service. Please retry later.") from exc
    except (ValidationError, KeyError, JSONDecodeError) as exc:
        raise ValueError("The property service returned incomplete or invalid records.") from exc
    result.query = query
    return result


if __name__ == "__main__":
    app.run(transport="streamable-http")
