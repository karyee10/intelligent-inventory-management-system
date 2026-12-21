"""Inventory rules shared by more than one endpoint."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from pymongo import InsertOne, UpdateOne
from pymongo.errors import BulkWriteError

from app.batches import batches_of, earliest_expiry, expired_quantity, fefo, is_expired
from app.config import settings
from app.utils import serialize

EXPIRY_WARNING_DAYS = 30

SEVERITY_RANK = {"critical": 1, "warning": 2, "info": 3}

OPEN_STATUSES = ["active", "acknowledged"]


def units(count, unit: str) -> str:
    """"1 can", "10 cans": units are stored as one word in the singular."""
    plural = abs(int(count)) != 1 and not unit.lower().endswith("s")
    return f"{count} {unit}{'s' if plural else ''}"


def now_utc() -> datetime:
    """The current time with no timezone attached, which is how Mongo stores it."""
    return datetime.now(UTC).replace(tzinfo=None)


def today_local() -> datetime:
    """Now, on the shop's own clock, as set by TIMEZONE."""
    return datetime.now(ZoneInfo(settings.timezone)).replace(tzinfo=None)


def stock_status(quantity: int, min_level: int, max_level: int, sellable: int | None = None) -> str:
    """The single definition of a product's stock condition."""
    sellable = quantity if sellable is None else sellable
    quantity, sellable = int(quantity), int(sellable)
    if sellable <= 0:
        return "out"
    if sellable <= min_level:
        return "low"
    if max_level > 0 and quantity > max_level:
        return "over"
    return "normal"


async def name_lookup(database, documents: list[dict]) -> tuple[dict, dict]:
    """Fetch the category and supplier names a list of products refers to."""
    category_ids = {document["category_id"] for document in documents if document.get("category_id")}
    supplier_ids = {document["supplier_id"] for document in documents if document.get("supplier_id")}

    categories = {
        document["_id"]: document["name"]
        async for document in database.categories.find({"_id": {"$in": list(category_ids)}}, {"name": 1})
    }
    suppliers = {
        document["_id"]: document["name"]
        async for document in database.suppliers.find({"_id": {"$in": list(supplier_ids)}}, {"name": 1})
    }
    return categories, suppliers


def batch_view(batch: dict, today: datetime) -> dict:
    """One batch in the shape the API returns."""
    expiry = batch.get("expiry_date")
    return {
        "batch_id": str(batch["batch_id"]),
        "quantity": int(batch["quantity"]),
        "received_quantity": int(batch.get("received_quantity", batch["quantity"])),
        "manufacturing_date": batch.get("manufacturing_date"),
        "expiry_date": expiry,
        "days_to_expiry": (expiry.date() - today.date()).days if expiry else None,
        "is_expired": is_expired(batch, today),
        "received_at": batch.get("received_at"),
        "reference": batch.get("reference"),
    }


def product_stock_status(product: dict, today: datetime) -> str:
    """A stored product's stock condition, with its expired stock set aside."""
    batches = batches_of(product)
    quantity = int(product.get("quantity", 0))
    return stock_status(
        quantity,
        int(product.get("min_stock_level", 0)),
        int(product.get("max_stock_level", 0)),
        sellable=quantity - expired_quantity(batches, today),
    )


def product_view(document: dict, categories: dict, suppliers: dict) -> dict:
    """Turn a stored product into the shape the API contract promises."""
    today = today_local()
    batches = fefo(batches_of(document))

    data = serialize(document)
    data["category_id"] = str(document["category_id"])
    data["supplier_id"] = str(document["supplier_id"])
    data["category_name"] = categories.get(document["category_id"])
    data["supplier_name"] = suppliers.get(document["supplier_id"])
    data["stock_status"] = product_stock_status(document, today)
    data["expiry_date"] = earliest_expiry(batches)
    data["expired_quantity"] = expired_quantity(batches, today)
    data["batches"] = [batch_view(batch, today) for batch in batches]
    return data


async def products_view(database, documents: list[dict]) -> list[dict]:
    """The display shape for a whole list of products."""
    if not documents:
        return []
    categories, suppliers = await name_lookup(database, documents)
    return [product_view(document, categories, suppliers) for document in documents]


def movement_view(document: dict) -> dict:
    """The display shape for one movement."""
    data = serialize(document)
    data["product_id"] = str(document["product_id"])
    data["supplier_id"] = str(document["supplier_id"]) if document.get("supplier_id") else None
    data["batch_id"] = str(document["batch_id"]) if document.get("batch_id") else None
    data["delivery_order_id"] = str(document["delivery_order_id"]) if document.get("delivery_order_id") else None
    data["allocations"] = [
        {"batch_id": str(item["batch_id"]), "quantity": item["quantity"], "expiry_date": item.get("expiry_date")}
        for item in document.get("allocations") or []
    ]
    return data


def alert_view(document: dict) -> dict:
    """The display shape for one alert."""
    data = serialize(document)
    data["product_id"] = str(document["product_id"])
    cause = document.get("resolved_by")
    if cause:
        data["resolved_by"] = {**cause, "movement_id": str(cause["movement_id"]) if cause.get("movement_id") else None}
    return data


def _plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"


def required_alerts(product: dict, today: datetime) -> dict[str, dict]:
    """Which alerts this product should have open right now."""
    if not product.get("is_active", True):
        return {}

    quantity = int(product.get("quantity", 0))
    minimum = int(product.get("min_stock_level", 0))
    maximum = int(product.get("max_stock_level", 0))
    name = product["name"]
    unit = product.get("unit", "unit")

    expired_units = expired_quantity(batches_of(product), today)
    sellable = quantity - expired_units
    also_expired = f" ({expired_units} more expired, not for sale)" if expired_units else ""

    wanted: dict[str, dict] = {}

    if sellable <= 0:
        wanted["low_stock"] = {
            "severity": "critical",
            "message": (
                f"'{name}' has nothing left to sell: all {quantity} {unit}(s) on hand have expired "
                f"(minimum required is {minimum})."
                if quantity > 0
                else f"'{name}' is completely out of stock (0 remaining, minimum required is {minimum})."
            ),
            "quantity": max(sellable, 0),
            "threshold": minimum,
        }
    elif sellable <= minimum:
        wanted["low_stock"] = {
            "severity": "warning",
            "message": (
                f"'{name}' is low on stock: {sellable} {unit}(s) can be sold{also_expired}, "
                f"at or below the minimum of {minimum}."
            ),
            "quantity": sellable,
            "threshold": minimum,
        }
    elif maximum > 0 and quantity > maximum:
        wanted["overstock"] = {
            "severity": "info",
            "message": f"'{name}' is overstocked: {quantity} {unit}(s) held, above the maximum of {maximum}.",
            "quantity": quantity,
            "threshold": maximum,
        }

    dated = [batch for batch in batches_of(product) if batch["quantity"] > 0 and batch.get("expiry_date")]
    expired = [batch for batch in dated if is_expired(batch, today)]
    due = [
        batch for batch in dated
        if not is_expired(batch, today) and (batch["expiry_date"].date() - today.date()).days <= EXPIRY_WARNING_DAYS
    ]

    if expired:
        count = sum(batch["quantity"] for batch in expired)
        first = min(batch["expiry_date"] for batch in expired)
        wanted["expired"] = {
            "severity": "critical",
            "message": (
                f"{count} {unit}(s) of '{name}' expired on {first:%d %b %Y}. "
                "Take them off sale and record their disposal as an adjustment."
            ),
            "quantity": count,
            "threshold": None,
            "expiry_date": first,
            "days_to_expiry": (first.date() - today.date()).days,
        }

    if due:
        count = sum(batch["quantity"] for batch in due)
        first = min(batch["expiry_date"] for batch in due)
        days = (first.date() - today.date()).days
        when = "today" if days == 0 else f"in {_plural(days, 'day')}"
        message = (
            f"{count} {unit}(s) of '{name}' expire {when}, on {first:%d %b %Y}."
            if len(due) == 1
            else f"{count} {unit}(s) of '{name}' expire within {EXPIRY_WARNING_DAYS} days, "
            f"the first on {first:%d %b %Y} ({when})."
        )
        wanted["expiring_soon"] = {
            "severity": "warning",
            "message": message,
            "quantity": count,
            "threshold": None,
            "expiry_date": first,
            "days_to_expiry": days,
        }

    return wanted


def alert_operations(
    product: dict,
    open_alerts: list[dict],
    today: datetime,
    stamped_at: datetime | None = None,
    cause: dict | None = None,
) -> list:
    """Work out the writes that bring one product's alerts up to date."""
    now = stamped_at or now_utc()
    wanted = required_alerts(product, today)
    open_by_type = {alert["alert_type"]: alert for alert in open_alerts}
    operations = []

    for alert_type, fields in wanted.items():
        existing = open_by_type.get(alert_type)
        content = {**fields, "severity_rank": SEVERITY_RANK[fields["severity"]]}
        changes = {**content, "updated_at": now}
        if existing:
            if any(existing.get(key) != value for key, value in content.items()):
                worse = content["severity_rank"] < existing.get("severity_rank", content["severity_rank"])
                if existing.get("status") == "acknowledged" and worse:
                    changes = {**changes, "status": "active", "reopened_at": now}
                operations.append(UpdateOne({"_id": existing["_id"]}, {"$set": changes}))
        else:
            operations.append(
                InsertOne(
                    {
                        "alert_type": alert_type,
                        "product_id": product["_id"],
                        "product_sku": product["sku"],
                        "product_name": product["name"],
                        "status": "active",
                        "expiry_date": None,
                        "days_to_expiry": None,
                        "acknowledged_at": None,
                        "reopened_at": None,
                        "resolved_at": None,
                        "created_at": now,
                        **changes,
                    }
                )
            )

    for alert_type, alert in open_by_type.items():
        if alert_type not in wanted:
            operations.append(
                UpdateOne(
                    {"_id": alert["_id"]},
                    {
                        "$set": {
                            "status": "resolved",
                            "resolved_at": now,
                            "updated_at": now,
                            "resolved_by": cause or {"type": "check"},
                        }
                    },
                )
            )

    return operations


async def refresh_alerts_for_product(database, product: dict, cause: dict | None = None) -> None:
    """Bring one product's alerts in line with its current stock and expiry."""
    open_alerts = await database.alerts.find(
        {"product_id": product["_id"], "status": {"$in": OPEN_STATUSES}}
    ).to_list(length=None)

    operations = alert_operations(product, open_alerts, today_local(), cause=cause)
    await _write_alerts(database, operations)


async def refresh_all_alerts(database) -> None:
    """Re-check every active product."""
    products = await database.products.find({"is_active": True}).to_list(length=None)
    if not products:
        return

    open_alerts = await database.alerts.find({"status": {"$in": OPEN_STATUSES}}).to_list(length=None)
    by_product: dict = {}
    for alert in open_alerts:
        by_product.setdefault(alert["product_id"], []).append(alert)

    today = today_local()
    operations = []
    for product in products:
        operations.extend(
            alert_operations(product, by_product.get(product["_id"], []), today, cause={"type": "check"})
        )

    await _write_alerts(database, operations)


DUPLICATE_KEY = 11000


async def _write_alerts(database, operations: list) -> None:
    """Apply the alert changes, unordered so one refusal does not stop the rest."""
    if not operations:
        return
    try:
        await database.alerts.bulk_write(operations, ordered=False)
    except BulkWriteError as problem:
        errors = problem.details.get("writeErrors", [])
        if any(error.get("code") != DUPLICATE_KEY for error in errors):
            raise
