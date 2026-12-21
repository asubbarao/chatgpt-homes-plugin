"""Query a bounded page of national property records, excluding owner information."""

import httpx

from models import Home, SearchQuery, SearchResults


PROPERTY_TYPES = {
    "single-family": "Single Family",
    "multi-family": "Multi-Family",
    "condo": "Condo",
}
RESIDENTIAL_TYPES = [*PROPERTY_TYPES.values(), "Townhouse", "Manufactured"]
PAGE_SIZE = 100


def _parameters(query: SearchQuery) -> dict:
    types = [PROPERTY_TYPES[query.property_type]] if query.property_type else RESIDENTIAL_TYPES
    params = {
        "propertyType": "|".join(types),
        "offset": query.offset,
        "limit": PAGE_SIZE,
        "includeTotalCount": "true",
    }
    if query.city:
        params["city"] = query.city.title() if query.city.islower() or query.city.isupper() else query.city
    if query.state:
        params["state"] = query.state
    if query.zip_code:
        params["zipCode"] = query.zip_code
    minimums = {
        "bedrooms": query.min_bedrooms,
        "bathrooms": query.min_bathrooms,
        "squareFootage": query.min_sqft,
        "yearBuilt": query.min_year_built,
    }
    for field, minimum in minimums.items():
        if minimum:
            params[field] = f"{minimum}:*"
    return params


def _features(record: dict) -> list[str]:
    details = record.get("features") or {}
    flags = {
        "garage": details.get("garage") is True,
        "central air": details.get("coolingType") == "Central",
        "fireplace": details.get("fireplace") is True,
        "single story": details.get("floorCount") == 1,
        "off-street parking": details.get("garage") is True,
        "pool": details.get("pool") is True,
    }
    return [name for name, present in flags.items() if present]


def _match(record: dict, query: SearchQuery) -> Home | None:
    if not record.get("formattedAddress") or record.get("propertyType") not in RESIDENTIAL_TYPES:
        return None
    features = _features(record)
    if not set(query.required_features).issubset(features):
        return None
    assessments = record.get("taxAssessments") or {}
    latest = assessments[max(assessments)] if assessments else {}
    value = latest.get("value") or None
    if query.max_value_usd is not None and (value is None or value > query.max_value_usd):
        return None
    return Home(
        id=record.get("id"),
        address=record["formattedAddress"],
        city=record.get("city"),
        state=record.get("state"),
        zip_code=record.get("zipCode"),
        property_type=record["propertyType"],
        bedrooms=record.get("bedrooms"),
        bathrooms=record.get("bathrooms"),
        sqft=record.get("squareFootage"),
        lot_sqft=record.get("lotSize"),
        year_built=record.get("yearBuilt"),
        latitude=record.get("latitude"),
        longitude=record.get("longitude"),
        assessed_value_usd=value,
        features=features,
    )


async def search_national(
    client: httpx.AsyncClient, query: SearchQuery, api_key: str
) -> SearchResults:
    response = await client.get(
        "https://api.rentcast.io/v1/properties",
        headers={"X-Api-Key": api_key},
        params=_parameters(query),
    )
    if response.status_code in (401, 403):
        raise ValueError("RentCast rejected the server's API key. Check its access and quota.")
    response.raise_for_status()
    records = response.json()
    if not isinstance(records, list):
        raise ValueError("RentCast returned an unexpected response. Retry the search.")

    matches = []
    scanned = 0
    for scanned, record in enumerate(records, start=1):
        home = _match(record, query)
        if home:
            matches.append(home)
        if len(matches) == query.limit:
            break

    # A page can be sparse because RentCast does not filter on assessment or amenities.
    offset = query.offset + scanned
    total = response.headers.get("X-Total-Count")
    more = offset < int(total) if total and total.isdigit() else len(records) == PAGE_SIZE
    more = scanned < len(records) or (scanned > 0 and more)
    notes = ["Values are the latest reported tax assessments. Sale availability is unknown."]
    if "off-street parking" in query.required_features:
        notes.append("Only confirmed garages qualify as off-street parking here.")
    if more:
        notes.append(f"Checked {scanned} records on this page. More records remain to search.")
    return SearchResults(
        source="RentCast property records",
        source_url="https://developers.rentcast.io/reference/property-data",
        matches=matches,
        notes=notes,
        next_offset=offset if more else None,
    )
