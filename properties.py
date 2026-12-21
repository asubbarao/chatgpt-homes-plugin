"""Search Philadelphia's Office of Property Assessment records via its CARTO API."""

import math
import re

import httpx

from models import Home, SearchQuery, SearchResults


API_URL = "https://phl.carto.com/api/v2/sql"
SOURCE_URL = "https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/"
FEATURES = {
    "garage": "garage_spaces > 0",
    "central air": "central_air = 'Y'",
    "fireplace": "fireplaces > 0",
    "single story": "number_stories = 1",
    "off-street parking": "(off_street_open > 0 OR garage_spaces > 0)",
}


def _search_sql(query: SearchQuery) -> str:
    # CARTO accepts SQL in a GET parameter. Only fixed clauses, validated ZIP
    # digits, allowlisted labels and numeric literals can enter the statement.
    filters = [
        "category_code IN ('1', '2')",
        "location IS NOT NULL",
        "zip_code IS NOT NULL",
        "the_geom IS NOT NULL",
        "total_livable_area > 0",
        "(year_built IS NULL OR year_built <= to_char(current_date, 'YYYY'))",
        # OPA category 1 also contains standalone garages and parking spaces.
        "building_style ~ '^(ROW |TWIN |APTS |APARTMENTS |CONVENTIONAL|CAPE|SPLIT |COLONIAL|"
        "RANCH|OLD STYLE|CONTEMPORARY|BI LEVEL|CONDO |RES CONDO|LOG HOME|MODERN|BUNGALOW|"
        "DOWNTOWN ROW|TUDOR|MANUFACTURED)'",
    ]
    if query.city and query.city.strip().casefold() not in {"philadelphia", "philly"}:
        raise ValueError("Public records cover Philadelphia, PA only.")
    if query.state and query.state != "PA":
        raise ValueError("Public records cover Philadelphia, PA only.")
    if query.zip_code:
        if not re.fullmatch(r"191[0-9]{2}", query.zip_code):
            raise ValueError("Philadelphia property searches require a 191xx ZIP code.")
        filters.append(f"zip_code = '{query.zip_code}'")

    for column, minimum in (
        ("number_of_bedrooms", query.min_bedrooms),
        ("number_of_bathrooms", query.min_bathrooms),
        ("total_livable_area", query.min_sqft),
    ):
        if minimum:
            filters.append(f"{column} >= {math.ceil(minimum)}")
    if query.min_year_built is not None:
        filters.append(f"year_built >= '{int(query.min_year_built):04d}'")
    if query.max_value_usd is not None:
        filters.append(f"market_value BETWEEN 1 AND {int(query.max_value_usd)}")
    if query.property_type:
        filters.append(f"property_type = '{query.property_type}'")
    for feature in query.required_features:
        filters.append(FEATURES[feature])

    # Use the same predicates for filtering and for the facts shown to users.
    features = ", ".join(
        f"CASE WHEN {condition} THEN '{name}' END" for name, condition in FEATURES.items()
    )
    return f"""
        SELECT parcel_number AS id, location, unit, zip_code, property_type,
               NULLIF(number_of_bedrooms, 0) AS bedrooms,
               NULLIF(number_of_bathrooms, 0) AS bathrooms,
               total_livable_area AS sqft, NULLIF(total_area, 0) AS lot_sqft,
               NULLIF(year_built, '0') AS year_built,
               ST_Y(the_geom) AS latitude, ST_X(the_geom) AS longitude,
               NULLIF(market_value, 0) AS assessed_value_usd,
               array_remove(ARRAY[{features}], NULL) AS features
        FROM opa_properties_public
        CROSS JOIN LATERAL (
            SELECT coalesce(building_code_description_new, building_code_description) AS building_style
        ) AS style
        CROSS JOIN LATERAL (
            SELECT CASE WHEN category_code = '2' THEN 'multi-family'
                        WHEN building_style LIKE '%CONDO%' THEN 'condo'
                        ELSE 'single-family' END AS property_type
        ) AS classified
        WHERE {" AND ".join(filters)}
        ORDER BY parcel_number
        LIMIT {int(query.limit) + 1} OFFSET {int(query.offset)}
    """


def _home(row: dict) -> Home:
    street = row.pop("location")
    unit = row.pop("unit")
    if unit:
        street += f" Unit {unit}"
    return Home(
        **row,
        address=f"{street}, Philadelphia, PA {row['zip_code']}",
        city="Philadelphia",
        state="PA",
        source_url=f"https://property.phila.gov/?p={row['id']}",
    )


async def search_public(client: httpx.AsyncClient, query: SearchQuery) -> SearchResults:
    response = await client.get(API_URL, params={"q": _search_sql(query)})
    response.raise_for_status()
    rows = response.json()["rows"]
    notes = [
        "Philadelphia OPA market values are city assessments. Sale status is unknown.",
        "The assessor reports whole bathrooms. Missing and zero room counts are unknown.",
    ]
    matches = [_home(row) for row in rows[:query.limit]]
    if any(home.property_type == "multi-family" for home in matches):
        notes.append("Multi-family measurements apply to the entire property.")
    return SearchResults(
        source="Philadelphia Office of Property Assessment",
        source_url=SOURCE_URL,
        matches=matches,
        query=query,
        notes=notes,
        next_offset=query.offset + query.limit if len(rows) > query.limit else None,
    )
