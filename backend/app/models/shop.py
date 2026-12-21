"""Pydantic models for the shop's own details, entered on the Settings page."""

from pydantic import BaseModel, Field

from app.models.common import Required, UtcDatetime
from app.models.supplier import Email


class ShopDetailsUpdate(BaseModel):
    """The shop's details as typed on the Settings page."""

    name: Required(150)
    registration_number: str | None = Field(default=None, max_length=50)
    address: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=40)
    email: Email = None


class ShopDetailsResponse(BaseModel):
    """The shop's details, every field empty until they are first saved."""

    name: str | None = None
    registration_number: str | None = None
    address: str | None = None
    phone: str | None = None
    email: str | None = None
    updated_at: UtcDatetime | None = None
