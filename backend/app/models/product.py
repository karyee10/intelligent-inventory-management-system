"""Pydantic models for the products collection."""

from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from app.models.common import ImageData, Required, UtcDatetime, refuse_nulls


MAX_QUANTITY = 1_000_000


class ProductCreate(BaseModel):
    """What the frontend sends when adding a product."""

    sku: Required(50)
    name: Required(200)
    description: str | None = Field(default=None, max_length=1000)
    category_id: Required(24)
    supplier_id: Required(24)
    unit: Required(30) = "piece"
    unit_cost: float = Field(ge=0)
    unit_price: float = Field(ge=0)
    quantity: int = Field(default=0, ge=0, le=MAX_QUANTITY)
    min_stock_level: int = Field(default=0, ge=0, le=MAX_QUANTITY)
    max_stock_level: int = Field(default=0, ge=0, le=MAX_QUANTITY)
    manufacturing_date: datetime | None = None
    expiry_date: datetime | None = None
    location: str | None = Field(default=None, max_length=100)
    image_url: ImageData = None

    @model_validator(mode="after")
    def _levels_in_order(self):
        if self.max_stock_level and self.max_stock_level <= self.min_stock_level:
            raise ValueError(
                f"the maximum level ({self.max_stock_level}) must be above the minimum ({self.min_stock_level})"
            )
        return self


class ProductUpdate(BaseModel):
    """Every field optional."""

    sku: Required(50) | None = None
    name: Required(200) | None = None
    description: str | None = Field(default=None, max_length=1000)
    category_id: Required(24) | None = None
    supplier_id: Required(24) | None = None
    unit: Required(30) | None = None
    unit_cost: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)
    min_stock_level: int | None = Field(default=None, ge=0, le=MAX_QUANTITY)
    max_stock_level: int | None = Field(default=None, ge=0, le=MAX_QUANTITY)
    location: str | None = Field(default=None, max_length=100)
    image_url: ImageData = None
    is_active: bool | None = None

    @model_validator(mode="after")
    def _no_empty_required_fields(self):
        return refuse_nulls(self, {
            "sku": "The product code", "name": "The name", "category_id": "The category",
            "supplier_id": "The supplier", "unit": "The unit", "unit_cost": "The cost price",
            "unit_price": "The selling price", "min_stock_level": "The minimum level",
            "max_stock_level": "The maximum level", "is_active": "Whether it is stocked",
        })


class BatchView(BaseModel):
    """One delivery still on the shelf, with its own manufacturing and expiry dates."""

    batch_id: str
    quantity: int
    received_quantity: int
    manufacturing_date: datetime | None = None
    expiry_date: datetime | None = None
    days_to_expiry: int | None = None
    is_expired: bool = False
    received_at: UtcDatetime | None = None
    reference: str | None = None


class ProductResponse(BaseModel):
    """What the backend returns."""

    id: str
    sku: str
    name: str
    description: str | None = None
    category_id: str
    category_name: str | None = None
    supplier_id: str
    supplier_name: str | None = None
    unit: str
    unit_cost: float
    unit_price: float
    quantity: int
    min_stock_level: int
    max_stock_level: int
    stock_status: str
    expiry_date: datetime | None = None
    expired_quantity: int = 0
    batches: list[BatchView] = []
    location: str | None = None
    image_url: str | None = None
    is_active: bool
    created_at: UtcDatetime
    updated_at: UtcDatetime
