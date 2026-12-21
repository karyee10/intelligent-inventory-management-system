"""Pydantic models for the alerts collection."""

from datetime import datetime

from pydantic import BaseModel

from app.models.common import UtcDatetime


class AlertCause(BaseModel):
    """What resolved an alert."""

    type: str
    movement_id: str | None = None
    inferred: bool = False


class AlertResponse(BaseModel):
    """One alert, as shown on the alerts screen and the dashboard."""

    id: str
    alert_type: str
    severity: str
    severity_rank: int
    status: str
    product_id: str
    product_sku: str
    product_name: str
    message: str
    quantity: int | None = None
    threshold: int | None = None
    expiry_date: datetime | None = None
    days_to_expiry: int | None = None
    created_at: UtcDatetime
    updated_at: UtcDatetime | None = None
    acknowledged_at: UtcDatetime | None = None
    reopened_at: UtcDatetime | None = None
    resolved_at: UtcDatetime | None = None
    resolved_by: AlertCause | None = None
