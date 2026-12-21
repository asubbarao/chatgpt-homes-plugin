from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


PropertyType = Literal["single-family", "multi-family", "condo"]
Feature = Literal["garage", "central air", "fireplace", "single story", "off-street parking"]


class SearchQuery(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    city: str | None = Field(default=None, min_length=1, max_length=100)
    state: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")
    zip_code: str | None = Field(default=None, pattern=r"^[0-9]{5}$")
    property_type: PropertyType | None = None
    min_bedrooms: int = Field(default=0, ge=0)
    min_bathrooms: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    min_sqft: int | None = Field(default=None, ge=0)
    min_footprint_sqft: int | None = Field(
        default=None, ge=0, description="Minimum building footprint in square feet, distinct from living area"
    )
    min_year_built: int | None = Field(default=None, ge=1, le=9999)
    max_value_usd: int | None = Field(default=None, ge=0, description="Maximum tax assessment in USD")
    required_features: list[Feature] = Field(default_factory=list)
    limit: int = Field(default=10, ge=1, le=20)
    offset: int = Field(default=0, ge=0)

    @field_validator("state")
    @classmethod
    def normalize_state(cls, state: str | None) -> str | None:
        return state.upper() if state else None


class Home(BaseModel):
    address: str
    id: str | None = None
    city: str | None = None
    state: str | None = None
    zip_code: str | None = None
    property_type: str | None = None
    bedrooms: int | None = None
    bathrooms: float | None = None
    sqft: int | None = None
    footprint_sqft: int | None = None
    lot_sqft: int | None = None
    year_built: int | None = None
    latitude: float | None = None
    longitude: float | None = None
    assessed_value_usd: int | None = None
    estimated_value_usd: int | None = None
    features: list[str] = Field(default_factory=list)
    source_url: str | None = None


class SearchResults(BaseModel):
    source: str
    source_url: str
    matches: list[Home]
    notes: list[str] = Field(default_factory=list)
    next_offset: int | None = None
    query: SearchQuery | None = None
