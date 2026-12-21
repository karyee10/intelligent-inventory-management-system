"""Pydantic models for stock predictions."""

from pydantic import BaseModel


class StockPrediction(BaseModel):
    """What the sales history says will happen to one product's stock."""

    product_id: str
    status: str
    sellable_quantity: int
    lead_time_days: int
    history_days: int
    sale_days: int
    units_sold: int
    last_sale_date: str | None = None
    one_off_days: int = 0
    daily_demand: float | None = None
    trend: str
    confidence: str
    days_until_stockout: int | None = None
    stockout_date: str | None = None
    reorder_point: int | None = None
    safety_stock: int | None = None
    reorder_by: str | None = None
    suggested_order: int | None = None
    expiring_unsold: int = 0
    expiring_unsold_from: str | None = None
