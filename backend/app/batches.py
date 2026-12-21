"""Stock batches: every delivery kept with its own expiry date."""

from datetime import datetime

from bson import ObjectId


class NotEnoughStock(Exception):
    """Fewer units are available than were asked for."""

    def __init__(self, available: int, expired: int):
        super().__init__(f"only {available} available")
        self.available = available
        self.expired = expired


class BatchNotFound(Exception):
    """The named batch does not exist, or holds no stock."""


def is_expired(batch: dict, today: datetime) -> bool:
    """A batch is expired from the day after its expiry date."""
    expiry = batch.get("expiry_date")
    return expiry is not None and expiry.date() < today.date()


def _expiry_order(batch: dict):
    expiry = batch.get("expiry_date")
    return (expiry is None, expiry or datetime.max, batch.get("received_at") or datetime.min)


def batches_of(product: dict) -> list[dict]:
    """The product's batches, as copies that are safe to change."""
    if product.get("batches") is not None:
        return [dict(batch) for batch in product["batches"]]

    quantity = int(product.get("quantity", 0))
    if quantity <= 0:
        return []
    return [
        {
            "batch_id": product["_id"],
            "quantity": quantity,
            "received_quantity": quantity,
            "expiry_date": product.get("expiry_date"),
            "received_at": product.get("created_at"),
            "reference": "Stock held before batch tracking",
            "movement_id": None,
        }
    ]


def fefo(batches: list[dict]) -> list[dict]:
    """Batches still holding stock, in the order they should be used."""
    return sorted((batch for batch in batches if batch["quantity"] > 0), key=_expiry_order)


def total(batches: list[dict]) -> int:
    return sum(int(batch["quantity"]) for batch in batches)


def earliest_expiry(batches: list[dict]) -> datetime | None:
    dates = [batch["expiry_date"] for batch in batches if batch["quantity"] > 0 and batch.get("expiry_date")]
    return min(dates) if dates else None


def expired_quantity(batches: list[dict], today: datetime) -> int:
    return sum(batch["quantity"] for batch in batches if batch["quantity"] > 0 and is_expired(batch, today))


def batch_date_problem(manufacturing_date: datetime | None, expiry_date: datetime | None, today: datetime) -> str | None:
    """What is wrong with a delivery's manufacturing date, if anything."""
    if manufacturing_date is None:
        return None
    if manufacturing_date.date() > today.date():
        return "The manufacturing date is in the future. Check the date printed on the pack."
    if expiry_date is not None and manufacturing_date.date() >= expiry_date.date():
        return "The manufacturing date must be before the expiry date."
    return None


def receive(
    batches: list[dict],
    quantity: int,
    *,
    expiry_date: datetime | None,
    received_at: datetime,
    reference: str | None = None,
    movement_id=None,
    manufacturing_date: datetime | None = None,
) -> tuple[list[dict], dict]:
    """A delivery arrives as a new batch."""
    batch = {
        "batch_id": ObjectId(),
        "quantity": quantity,
        "received_quantity": quantity,
        "manufacturing_date": manufacturing_date,
        "expiry_date": expiry_date,
        "received_at": received_at,
        "reference": reference,
        "movement_id": movement_id,
    }
    return [*(dict(b) for b in batches), batch], batch


def take(
    batches: list[dict],
    quantity: int,
    today: datetime,
    *,
    include_expired: bool = False,
    batch_id=None,
) -> tuple[list[dict], list[dict]]:
    """Remove stock, earliest expiry first."""
    working = [dict(batch) for batch in batches]

    if batch_id is not None:
        candidates = [batch for batch in working if batch["batch_id"] == batch_id and batch["quantity"] > 0]
        if not candidates:
            raise BatchNotFound(batch_id)
    else:
        candidates = fefo(working)

    if not include_expired:
        candidates = [batch for batch in candidates if not is_expired(batch, today)]

    available = sum(batch["quantity"] for batch in candidates)
    if available < quantity:
        raise NotEnoughStock(available, expired_quantity(working, today))

    remaining = quantity
    allocations = []
    for batch in candidates:
        if remaining == 0:
            break
        used = min(batch["quantity"], remaining)
        batch["quantity"] -= used
        remaining -= used
        allocations.append(
            {"batch_id": batch["batch_id"], "quantity": used, "expiry_date": batch.get("expiry_date")}
        )

    return [batch for batch in working if batch["quantity"] > 0], allocations


def add(
    batches: list[dict],
    quantity: int,
    *,
    batch_id=None,
    received_at: datetime | None = None,
    reference: str | None = None,
    today: datetime | None = None,
) -> tuple[list[dict], list[dict]]:
    """Put stock found at a count back into a batch."""
    working = [dict(batch) for batch in batches]
    dated = (
        [batch for batch in working if batch.get("expiry_date") and not is_expired(batch, today)]
        if today is not None
        else []
    )

    if batch_id is not None:
        target = next((batch for batch in working if batch["batch_id"] == batch_id), None)
        if target is None:
            raise BatchNotFound(batch_id)
    elif dated:
        target = min(dated, key=lambda batch: batch["expiry_date"])
    elif working:
        target = max(working, key=lambda batch: batch.get("received_at") or datetime.min)
    else:
        working, target = receive(working, 0, expiry_date=None, received_at=received_at, reference=reference)
        target["received_quantity"] = 0

    target["quantity"] += quantity
    return working, [{"batch_id": target["batch_id"], "quantity": quantity, "expiry_date": target.get("expiry_date")}]
