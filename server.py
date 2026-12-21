from typing import Annotated

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field


class Home(BaseModel):
    name: str
    city: str
    state: str
    bedrooms: int
    estimated_value_usd: int
    features: list[str]


DEMO_HOMES = [
    Home(
        name="Maple Cottage", city="Portland", state="OR",
        bedrooms=3, estimated_value_usd=475_000,
        features=["fenced yard", "garage"],
    ),
    Home(
        name="Alder Townhouse", city="Portland", state="OR",
        bedrooms=2, estimated_value_usd=395_000,
        features=["garage", "roof deck"],
    ),
    Home(
        name="Juniper Bungalow", city="Portland", state="ME",
        bedrooms=3, estimated_value_usd=450_000,
        features=["fenced yard", "single story"],
    ),
]


class SearchResults(BaseModel):
    source: str = "Fictional demo homes. Values are illustrative and availability is unknown."
    matches: list[Home]


app = FastMCP("US Home Search", stateless_http=True, json_response=True, port=3000)


@app.tool(annotations=ToolAnnotations(readOnlyHint=True))
def search_homes(
    city: str | None = None,
    state: Annotated[str, Field(description="Two-letter US state code")] | None = None,
    min_bedrooms: Annotated[int, Field(ge=0)] = 0,
    max_value_usd: Annotated[int, Field(ge=0)] | None = None,
    required_features: list[str] | None = None,
) -> SearchResults:
    """Search fictional US homes. Tell users these are examples and explain why each fits.

    Use exact features such as garage, fenced yard, single story, or roof deck.
    Preserve prior constraints on follow-up searches unless the user changes them.
    Ask before relaxing a constraint when no homes match.
    """
    features = {feature.strip().casefold() for feature in required_features or []}
    matches = []
    for home in DEMO_HOMES:
        if city and home.city.casefold() != city.strip().casefold():
            continue
        if state and home.state != state.strip().upper():
            continue
        if home.bedrooms < min_bedrooms:
            continue
        if max_value_usd is not None and home.estimated_value_usd > max_value_usd:
            continue
        if features.issubset(home.features):
            matches.append(home)
    return SearchResults(matches=matches)


if __name__ == "__main__":
    app.run(transport="streamable-http")
