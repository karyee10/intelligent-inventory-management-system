"""Pydantic models for the suppliers collection."""

import re
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field, model_validator

from app.models.common import ImageData, Required, UtcDatetime, refuse_nulls


def _email(value: str | None) -> str | None:
    """A plausible email address, or nothing."""
    if value is None or not value.strip():
        return None
    value = value.strip()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
        raise ValueError("enter a valid email address, such as sales@example.com")
    return value


Email = Annotated[str | None, Field(max_length=200), AfterValidator(_email)]


class SupplierCreate(BaseModel):
    """What the frontend sends when adding a supplier."""

    name: Required(150)
    contact_person: str | None = Field(default=None, max_length=100)
    email: Email = None
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=500)
    lead_time_days: int = Field(default=3, ge=0, le=365)
    notes: str | None = Field(default=None, max_length=1000)
    image_url: ImageData = None


class SupplierUpdate(BaseModel):
    """Every field optional, so the frontend can send only what changed."""

    name: Required(150) | None = None
    contact_person: str | None = Field(default=None, max_length=100)
    email: Email = None
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=500)
    lead_time_days: int | None = Field(default=None, ge=0, le=365)
    notes: str | None = Field(default=None, max_length=1000)
    image_url: ImageData = None
    is_active: bool | None = None

    @model_validator(mode="after")
    def _no_empty_required_fields(self):
        return refuse_nulls(self, {"name": "The name", "lead_time_days": "The lead time", "is_active": "Whether it is active"})


class SupplierResponse(BaseModel):
    """What the backend returns."""

    id: str
    name: str
    contact_person: str | None = None
    email: str | None = None
    phone: str | None = None
    address: str | None = None
    lead_time_days: int
    notes: str | None = None
    is_active: bool
    image_url: str | None = None
    product_count: int = 0
    created_at: UtcDatetime
    updated_at: UtcDatetime
