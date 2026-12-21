"""Pydantic models for the movements collection."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.common import UtcDatetime


class MovementCreate(BaseModel):
    """What the frontend sends to record a movement."""

    product_id: str
    movement_type: Literal["stock_in", "stock_out", "adjustment"]
    quantity: int = Field(ge=-1_000_000, le=1_000_000)
    supplier_id: str | None = None
    unit_cost: float | None = Field(default=None, ge=0)
    reference: str | None = Field(default=None, max_length=100)
    reason: str | None = Field(default=None, max_length=300)
    note: str | None = Field(default=None, max_length=1000)
    expiry_date: datetime | None = None
    manufacturing_date: datetime | None = None
    batch_id: str | None = None


class Allocation(BaseModel):
    """How much of one batch a movement took or added."""

    batch_id: str
    quantity: int
    expiry_date: datetime | None = None


class MovementResponse(BaseModel):
    """What the backend returns."""

    id: str
    product_id: str
    product_sku: str
    product_name: str
    movement_type: str
    quantity: int
    quantity_before: int
    quantity_after: int
    supplier_id: str | None = None
    unit_cost: float | None = None
    reference: str | None = None
    reason: str | None = None
    note: str | None = None
    batch_id: str | None = None
    manufacturing_date: datetime | None = None
    expiry_date: datetime | None = None
    allocations: list[Allocation] = []
    delivery_order_id: str | None = None
    created_at: UtcDatetime
