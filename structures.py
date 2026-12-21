"""Addressed residential buildings from the FEMA and ORNL USA Structures layer."""

import httpx

from models import Home, SearchQuery, SearchResults


LAYER = (
    "https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/"
    "USA_Structures_View/FeatureServer/0"
)
SOURCE_URL = "https://www.arcgis.com/home/item.html?id=0ec8512ad21e4bb987d7e848d14e7e24"
STATES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas",
    "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii",
    "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas",
    "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland",
    "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi",
    "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma",
    "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina",
    "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas", "UT": "Utah",
    "VT": "Vermont", "VA": "Virginia", "WA": "Washington", "WV": "West Virginia",
    "WI": "Wisconsin", "WY": "Wyoming", "PR": "Puerto Rico", "GU": "Guam",
    "VI": "United States Virgin Islands", "AS": "American Samoa",
    "MP": "Northern Mariana Islands",
}
ABBREVIATIONS = {state: code for code, state in STATES.items()}
OCCUPANCY = {
    "Single Family Dwelling": "single-family",
    "Multi - Family Dwelling": "multi-family",
}


def _where(query: SearchQuery) -> str:
    if not query.zip_code and not (query.city and query.state):
        raise ValueError("Specify a US city and state or a five-digit ZIP code.")
    if query.state and query.state not in STATES:
        raise ValueError("Use a two-letter US state code.")
    if (
        query.min_bedrooms or query.min_bathrooms or query.min_sqft or query.min_year_built
        or query.max_value_usd is not None or query.required_features or query.property_type == "condo"
    ):
        raise ValueError(
            "USA Structures supports location, single-family or multi-family buildings and "
            "minimum footprint only. For additional property details outside Philadelphia, "
            "configure RENTCAST_API_KEY on the server and omit the footprint filter."
        )
    types = [name for name, kind in OCCUPANCY.items() if query.property_type in (None, kind)]
    clauses = [
        "OCC_CLS = 'Residential'",
        "PRIM_OCC IN (" + ", ".join(f"'{name}'" for name in types) + ")",
        "OUTBLDG IS NULL",
        "PROP_ADDR IS NOT NULL",
        "PROP_CITY IS NOT NULL",
        "PROP_ZIP IS NOT NULL",
        "SQFEET > 0",
    ]
    if query.zip_code:
        clauses.append(f"PROP_ZIP = '{query.zip_code}'")
    if query.city:
        city = query.city.upper().replace("'", "''")
        clauses.append(f"PROP_CITY = '{city}'")
    if query.state:
        clauses.append(f"PROP_ST = '{STATES[query.state]}'")
    if query.min_footprint_sqft:
        clauses.append(f"SQFEET >= {query.min_footprint_sqft}")
    return " AND ".join(clauses)


def _home(record: dict) -> Home:
    city = record["PROP_CITY"].title()
    state = ABBREVIATIONS.get(record["PROP_ST"], record["PROP_ST"])
    return Home(
        id=record["UUID"],
        address=f"{record['PROP_ADDR']}, {city}, {state} {record['PROP_ZIP']}",
        city=city,
        state=state,
        zip_code=record["PROP_ZIP"],
        property_type=OCCUPANCY[record["PRIM_OCC"]],
        footprint_sqft=round(record["SQFEET"]),
        latitude=record["LATITUDE"],
        longitude=record["LONGITUDE"],
        source_url=f"{LAYER}/{record['OBJECTID']}",
    )


async def search_structures(client: httpx.AsyncClient, query: SearchQuery) -> SearchResults:
    response = await client.get(
        f"{LAYER}/query",
        params={
            "f": "json",
            "where": _where(query),
            "outFields": "OBJECTID,UUID,PROP_ADDR,PROP_CITY,PROP_ST,PROP_ZIP,PRIM_OCC,SQFEET,LATITUDE,LONGITUDE",
            "returnGeometry": "false",
            "orderByFields": "OBJECTID ASC",
            "resultOffset": query.offset,
            "resultRecordCount": query.limit + 1,
        },
    )
    response.raise_for_status()
    payload = response.json()
    if "error" in payload:
        raise ValueError("USA Structures could not run this search. Try a specific ZIP code.")
    rows = payload["features"]
    notes = [
        "These are residential buildings with mapped addresses. Sale status is unknown.",
        "Footprint measures ground coverage. Living area and individual units are unknown.",
    ]
    if not rows:
        notes.append("Address coverage varies by area. An empty page can reflect missing addresses.")
    return SearchResults(
        source="USA Structures (FEMA and Oak Ridge National Laboratory)",
        source_url=SOURCE_URL,
        matches=[_home(row["attributes"]) for row in rows[:query.limit]],
        notes=notes,
        next_offset=query.offset + query.limit if len(rows) > query.limit else None,
        query=query,
    )
