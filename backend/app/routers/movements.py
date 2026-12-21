"""API endpoints for the movements collection."""

import asyncio
import random
from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

from bson import ObjectId
from fastapi import APIRouter, HTTPException, Query, status
from pymongo import ReturnDocument

from app.batches import BatchNotFound, NotEnoughStock, add, batch_date_problem, batches_of, earliest_expiry, is_expired, receive, take, total
from app.config import settings
from app.db import get_database
from app.inventory import movement_view, now_utc, refresh_alerts_for_product, today_local, units
from app.models.common import Page
from app.models.movement import MovementCreate, MovementResponse
from app.utils import to_object_id

router = APIRouter(prefix="/api/movements", tags=["Movements"])

SAVE_ATTEMPTS = 30
RETRY_PAUSE_SECONDS = (0.005, 0.03)


@router.get("", response_model=Page[MovementResponse])
async def list_movements(
    product_id: str | None = None,
    movement_type: str | None = Query(default=None, pattern="^(stock_in|stock_out|adjustment)$"),
    supplier_id: str | None = None,
    date_from: str | None = Query(default=None, description="YYYY-MM-DD, inclusive"),
    date_to: str | None = Query(default=None, description="YYYY-MM-DD, inclusive"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=500),
):
    """Movement history, newest first."""
    database = get_database()

    query: dict = {}
    if product_id:
        query["product_id"] = to_object_id(product_id)
    if supplier_id:
        query["supplier_id"] = to_object_id(supplier_id)
    if movement_type:
        query["movement_type"] = movement_type

    date_range: dict = {}
    if date_from:
        date_range["$gte"] = _local_day_bound(date_from, time.min)
    if date_to:
        date_range["$lte"] = _local_day_bound(date_to, time.max)
    if date_range:
        query["created_at"] = date_range

    total_count = await database.movements.count_documents(query)
    documents = (
        await database.movements.find(query)
        .sort("created_at", -1)
        .skip((page - 1) * page_size)
        .limit(page_size)
        .to_list(length=page_size)
    )

    return {
        "items": [movement_view(document) for document in documents],
        "total": total_count,
        "page": page,
        "page_size": page_size,
    }


def _local_day_bound(value: str, at: time) -> datetime:
    """The start or end of a local calendar day, as the UTC time it is stored in."""
    try:
        day = date.fromisoformat(value.strip())
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{value}' is not a date. Use the form YYYY-MM-DD, for example 2026-09-14.",
        )
    local = datetime.combine(day, at, tzinfo=ZoneInfo(settings.timezone))
    return local.astimezone(UTC).replace(tzinfo=None)


def weighted_cost(held: int, held_cost: float, received: int, received_cost: float) -> float:
    """The cost per unit after a delivery, averaged over everything then held."""
    held = max(int(held), 0)
    if held + received <= 0:
        return round(float(received_cost), 2)
    return round((held * float(held_cost) + received * float(received_cost)) / (held + received), 2)


def _refuse(detail: str):
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


@router.post("", response_model=MovementResponse, status_code=status.HTTP_201_CREATED)
async def record_movement(payload: MovementCreate):
    """Record a stock movement and apply it to the product's batches."""
    return await apply_movement(get_database(), payload)


async def apply_movement(database, payload: MovementCreate, *, movement_id: ObjectId | None = None, links: dict | None = None) -> dict:
    """Check a movement, apply it to the product's batches and save it."""
    product_id = to_object_id(payload.product_id)
    quantity = payload.quantity
    movement_type = payload.movement_type

    if movement_type == "adjustment":
        if quantity == 0:
            _refuse("An adjustment must change the count by something other than zero.")
        if not (payload.reason or "").strip():
            _refuse("A reason is required when correcting a stock count.")
        signed = quantity
    else:
        if quantity <= 0:
            _refuse("Quantity must be a positive number.")
        signed = quantity if movement_type == "stock_in" else -quantity

    if movement_type != "stock_in" and (payload.supplier_id or payload.unit_cost is not None):
        _refuse("A supplier and unit cost belong to a stock-in movement only.")
    if movement_type != "stock_in" and payload.expiry_date is not None:
        _refuse("An expiry date belongs to a delivery, so only a stock-in can carry one.")
    if movement_type != "stock_in" and payload.manufacturing_date is not None:
        _refuse("A manufacturing date belongs to a delivery, so only a stock-in can carry one.")
    if movement_type == "stock_in" and payload.batch_id:
        _refuse("A stock-in starts a new batch, so it cannot name an existing one.")

    now = now_utc()
    today = today_local()
    if payload.expiry_date is not None and payload.expiry_date.date() < today.date():
        _refuse("That expiry date has already passed, so this stock could not be sold. Check the date on the delivery.")
    problem = batch_date_problem(payload.manufacturing_date, payload.expiry_date, today)
    if problem:
        _refuse(problem)

    target_batch = to_object_id(payload.batch_id) if payload.batch_id else None
    reference = (payload.reference or "").strip() or None

    if movement_type == "stock_in" and payload.supplier_id:
        supplier = await database.suppliers.find_one({"_id": to_object_id(payload.supplier_id)}, {"name": 1, "is_active": 1})
        if supplier is None:
            _refuse("That supplier does not exist.")
        if not supplier.get("is_active", True):
            _refuse(f"{supplier['name']} is no longer an active supplier.")

    for attempt in range(SAVE_ATTEMPTS):
        if attempt:
            await asyncio.sleep(random.uniform(*RETRY_PAUSE_SECONDS))
        product = await database.products.find_one({"_id": product_id})
        if product is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")
        if not product.get("is_active", True):
            _refuse(f"{product['name']} is no longer stocked, so stock cannot be recorded against it.")
        unit = product.get("unit", "unit")

        batches = batches_of(product)
        before = total(batches)
        movement_id = movement_id or ObjectId()
        new_batch_id = None
        allocations: list[dict] = []

        try:
            if movement_type == "stock_in":
                batches, batch = receive(
                    batches,
                    quantity,
                    expiry_date=payload.expiry_date,
                    manufacturing_date=payload.manufacturing_date,
                    received_at=now,
                    reference=reference,
                    movement_id=movement_id,
                )
                new_batch_id = batch["batch_id"]
            elif movement_type == "stock_out":
                chosen = next((b for b in batches if b["batch_id"] == target_batch), None) if target_batch else None
                if chosen is not None and is_expired(chosen, today):
                    _refuse("That batch has expired, so it cannot be sold. Record an adjustment to dispose of it.")
                batches, allocations = take(batches, quantity, today, batch_id=target_batch)
            elif signed < 0:
                batches, allocations = take(batches, -signed, today, include_expired=True, batch_id=target_batch)
            else:
                batches, allocations = add(batches, signed, batch_id=target_batch, received_at=now, reference=reference, today=today)
        except NotEnoughStock as shortage:
            if movement_type == "stock_out" and shortage.expired and not target_batch:
                _refuse(
                    f"Only {units(shortage.available, unit)} can be sold. {units(shortage.expired, unit)} {'has' if shortage.expired == 1 else 'have'} expired. "
                    "Record an adjustment to dispose of the expired stock."
                )
            where = "in that batch" if target_batch else "in stock"
            _refuse(f"Only {units(shortage.available, unit)} {where}, so {abs(signed)} cannot be removed.")
        except BatchNotFound:
            _refuse("That batch is no longer in stock. Choose another, or leave it to the system.")

        after = total(batches)
        saved = {
            "batches": batches,
            "quantity": after,
            "expiry_date": earliest_expiry(batches),
            "updated_at": now,
        }
        if movement_type == "stock_in" and payload.unit_cost is not None:
            saved["unit_cost"] = weighted_cost(before, product.get("unit_cost") or 0, quantity, payload.unit_cost)
        updated = await database.products.find_one_and_update(
            {"_id": product_id, "stock_version": product.get("stock_version")},
            {
                "$set": saved,
                "$inc": {"stock_version": 1},
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is not None:
            break
    else:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This product was being changed by someone else at the same moment. Please record it again.",
        )

    document = {
        "_id": movement_id,
        "product_id": product_id,
        "product_sku": product["sku"],
        "product_name": product["name"],
        "movement_type": movement_type,
        "quantity": after - before,
        "quantity_before": before,
        "quantity_after": after,
        "supplier_id": None,
        "unit_cost": None,
        "reference": reference,
        "reason": (payload.reason or "").strip() or None,
        "note": (payload.note or "").strip() or None,
        "batch_id": new_batch_id,
        "manufacturing_date": payload.manufacturing_date if movement_type == "stock_in" else None,
        "expiry_date": payload.expiry_date if movement_type == "stock_in" else None,
        "allocations": allocations,
        "created_at": now,
        "updated_at": now,
    }

    if movement_type == "stock_in":
        supplier_id = to_object_id(payload.supplier_id) if payload.supplier_id else product.get("supplier_id")
        document["supplier_id"] = supplier_id
        document["unit_cost"] = payload.unit_cost if payload.unit_cost is not None else product.get("unit_cost")
    if links:
        document.update(links)

    await database.movements.insert_one(document)

    await refresh_alerts_for_product(database, updated, cause={"type": "movement", "movement_id": movement_id})

    return movement_view(document)


@router.get("/{movement_id}", response_model=MovementResponse)
async def get_movement(movement_id: str):
    """One movement."""
    database = get_database()

    document = await database.movements.find_one({"_id": to_object_id(movement_id)})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Movement not found.")

    return movement_view(document)
