"""Pydantic models for delivery orders."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.models.common import UtcDatetime

MAX_LINES = 200


class DeliveryOrderLineCreate(BaseModel):
    """One product on the delivery note."""

    product_id: str
    quantity: int = Field(ge=1, le=1_000_000)
    unit_cost: float | None = Field(default=None, ge=0)
    manufacturing_date: datetime | None = None
    expiry_date: datetime | None = None
    note: str | None = Field(default=None, max_length=300)


class DeliveryOrderCreate(BaseModel):
    """What the frontend sends to receive a delivery order."""

    do_number: str | None = Field(default=None, max_length=50)
    supplier_id: str
    delivery_date: datetime | None = None
    note: str | None = Field(default=None, max_length=1000)
    items: list[DeliveryOrderLineCreate] = Field(max_length=MAX_LINES)
    document_id: str | None = None

    @model_validator(mode="after")
    def _has_lines(self):
        if not self.items:
            raise ValueError("Add at least one product to the delivery order")
        return self


class DeliveryOrderLine(BaseModel):
    """A line as saved: the product as it was named then, and what it did."""

    line: int
    product_id: str
    product_sku: str
    product_name: str
    unit: str
    quantity: int
    unit_cost: float | None = None
    line_total: float | None = None
    manufacturing_date: datetime | None = None
    expiry_date: datetime | None = None
    note: str | None = None
    received: bool = False
    movement_id: str | None = None
    quantity_before: int | None = None
    quantity_after: int | None = None
    error: str | None = None


class DeliveryOrderResponse(BaseModel):
    id: str
    do_number: str
    supplier_id: str
    supplier_name: str
    delivery_date: datetime
    note: str | None = None
    status: Literal["receiving", "received", "incomplete"]
    items: list[DeliveryOrderLine]
    line_count: int
    total_quantity: int
    total_cost: float
    has_document: bool = False
    document_name: str | None = None
    created_at: UtcDatetime
    updated_at: UtcDatetime


MAX_DOCUMENT_BYTES = 8 * 1024 * 1024
DOCUMENT_TYPES = {
    "application/pdf": "PDF",
    "image/png": "PNG",
    "image/jpeg": "JPG",
    "image/webp": "WebP",
    "image/heic": "HEIC",
    "image/heif": "HEIF",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
    "text/csv": "CSV",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
}
TYPE_BY_EXTENSION = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "heic": "image/heic",
    "heif": "image/heif",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class DocumentUpload(BaseModel):
    file_name: str = Field(max_length=200)
    content_type: str
    data: str = Field(max_length=MAX_DOCUMENT_BYTES * 4 // 3 + 16)


class ScannedLine(BaseModel):
    """What the AI read for one line, and the product it was matched to."""

    description: str
    item_code: str | None = None
    quantity: int | None = None
    unit_cost: float | None = None
    manufacturing_date: str | None = None
    expiry_date: str | None = None
    product_id: str | None = None
    product_name: str | None = None
    match: Literal["exact", "likely", "none"] = "none"


class NextNumber(BaseModel):
    do_number: str


class ScanResult(BaseModel):
    document_id: str
    document_name: str
    do_number: str | None = None
    supplier_name: str | None = None
    supplier_id: str | None = None
    matched_supplier_name: str | None = None
    delivery_date: str | None = None
    items: list[ScannedLine]
    warnings: list[str] = []
