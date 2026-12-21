"""API endpoints for stock predictions."""

from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException, status

from app.config import settings
from app.db import get_database
from app.forecast import HISTORY_DAYS, predict
from app.inventory import today_local
from app.models.prediction import StockPrediction
from app.utils import to_object_id

router = APIRouter(prefix="/api/predictions", tags=["Stock Prediction"])


async def _daily_sales(database, product_ids: list, today: datetime) -> dict:
    """Units sold per product per day, over the history window."""
    since = datetime.combine(today.date() - timedelta(days=HISTORY_DAYS + 1), datetime.min.time())
    pipeline = [
        {"$match": {"movement_type": "stock_out", "product_id": {"$in": product_ids}, "created_at": {"$gte": since}}},
        {
            "$group": {
                "_id": {
                    "product": "$product_id",
                    "day": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": settings.timezone}},
                },
                "sold": {"$sum": {"$abs": "$quantity"}},
            }
        },
    ]
    sales: dict = {}
    async for row in database.movements.aggregate(pipeline):
        day = date.fromisoformat(row["_id"]["day"])
        sales.setdefault(row["_id"]["product"], {})[day] = row["sold"]
    return sales


async def _predictions(database, products: list[dict]) -> list[dict]:
    if not products:
        return []
    today = today_local()
    supplier_ids = {p.get("supplier_id") for p in products}
    lead_times = {
        s["_id"]: s.get("lead_time_days", 0)
        async for s in database.suppliers.find({"_id": {"$in": list(supplier_ids)}}, {"lead_time_days": 1})
    }
    ids = [p["_id"] for p in products]
    sales = await _daily_sales(database, ids, today)
    first_movement = {
        row["_id"]: row["first"]
        async for row in database.movements.aggregate(
            [{"$match": {"product_id": {"$in": ids}}}, {"$group": {"_id": "$product_id", "first": {"$min": "$created_at"}}}]
        )
    }
    results = []
    for product in products:
        known = [d for d in (product.get("created_at"), first_movement.get(product["_id"])) if d]
        first_day = min(known).date() if known else today.date() - timedelta(days=HISTORY_DAYS)
        results.append(
            predict(
                product,
                sales.get(product["_id"], {}),
                lead_times.get(product.get("supplier_id"), 0),
                today,
                first_day,
            )
        )
    return results


@router.get("", response_model=list[StockPrediction])
async def list_predictions():
    """A prediction for every active product."""
    database = get_database()
    products = await database.products.find({"is_active": True}).to_list(length=None)
    return await _predictions(database, products)


@router.get("/{product_id}", response_model=StockPrediction)
async def get_prediction(product_id: str):
    """The prediction for one product."""
    database = get_database()
    product = await database.products.find_one({"_id": to_object_id(product_id)})
    if product is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")
    return (await _predictions(database, [product]))[0]
