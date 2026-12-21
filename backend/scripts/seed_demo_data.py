"""Load the demo dataset used for development and for the project presentation.
This replaces the records already in the database.

    cd backend && ../.venv/bin/python scripts/seed_demo_data.py
"""

import json
import random
import sys
from datetime import UTC, datetime, time, timedelta
from pathlib import Path

from bson import ObjectId
from pymongo import MongoClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.batches import add, earliest_expiry, receive, take, total  # noqa: E402
from app.config import settings  # noqa: E402
from app.inventory import alert_operations  # noqa: E402

DATA_FILE = Path(__file__).resolve().parent / "seed_data.json"
HISTORY_DAYS = 90
WIPED = ["categories", "suppliers", "products", "movements", "alerts"]


ADJUSTMENT_REASONS = [
    "Stock count correction",
    "Damaged during handling",
    "Sample given to customer",
    "Internal store use",
]

rng = random.Random(22057749)


def parse_date(value):
    """Turn an ISO date string from the JSON file into a datetime, or None."""
    return datetime.fromisoformat(value) if value else None


def now_utc():
    """The current time, without a timezone, which is how MongoDB stores it."""
    return datetime.now(UTC).replace(tzinfo=None)


def build_events(product):
    """Plan the deliveries, sales and corrections for one product."""
    minimum = max(int(product["min_stock_level"]), 1)
    maximum = max(int(product["max_stock_level"]), minimum * 3)
    events = []

    sale_max = max(2, round(minimum * 0.6))
    day = rng.randint(1, 4)
    while day < HISTORY_DAYS:
        events.append((day, "stock_out", -rng.randint(1, sale_max)))
        day += rng.randint(2, 6)

    delivery_low = max(10, round((maximum - minimum) * 0.25))
    delivery_high = max(delivery_low + 5, round((maximum - minimum) * 0.55))
    day = rng.randint(6, 14)
    while day < HISTORY_DAYS:
        events.append((day, "stock_in", rng.randint(delivery_low, delivery_high)))
        day += rng.randint(11, 18)

    if rng.random() < 0.35:
        events.append((rng.randint(15, HISTORY_DAYS - 5), "adjustment", rng.choice([-3, -2, -1, 1, 2])))

    events.sort(key=lambda event: event[0])
    return events


def plan(product, start):
    """The opening stock and every later movement, with their times fixed."""
    events = build_events(product)
    target = int(product["quantity"])

    net = sum(quantity for _, _, quantity in events)
    running = 0
    lowest = 0
    for _, _, quantity in events:
        running += quantity
        lowest = min(lowest, running)

    opening = max(target - net, -lowest)
    excess = opening + net - target
    if excess > 0:
        events.append((HISTORY_DAYS - 1, "stock_count", -excess))

    steps = ([(0, "stock_in", opening)] if opening > 0 else []) + events
    planned = []
    for day, movement_type, quantity in steps:
        moment = start + timedelta(days=day, hours=rng.randint(8, 18), minutes=rng.choice([0, 15, 30, 45]))
        if movement_type == "stock_in":
            reference, reason = f"INV-2026-{rng.randint(1000, 9999)}", None
        elif movement_type == "stock_out":
            reference, reason = f"DO-2026-{rng.randint(1000, 9999)}", None
        elif movement_type == "stock_count":
            movement_type = "adjustment"
            reference, reason = f"ADJ-2026-{rng.randint(1000, 9999)}", "Stock count correction"
        else:
            reference, reason = f"ADJ-2026-{rng.randint(1000, 9999)}", rng.choice(ADJUSTMENT_REASONS)
        planned.append(
            {
                "movement_type": movement_type,
                "quantity": quantity,
                "moment": moment,
                "reference": reference,
                "reason": reason,
            }
        )

    moments = sorted(step["moment"] for step in planned)
    for position, step in enumerate(planned):
        moment = moments[position]
        if position and moment <= planned[position - 1]["moment"]:
            moment = planned[position - 1]["moment"] + timedelta(minutes=15)
        step["moment"] = moment
    return planned


def replay(planned, product, product_id, shelf_days):
    """Run the planned movements through the batch rules."""
    batches = []
    documents = []
    balance = 0

    for step in planned:
        movement_id = ObjectId()
        quantity = step["quantity"]
        moment = step["moment"]
        batch_id = None
        expiry = None
        allocations = []

        if step["movement_type"] == "stock_in":
            if shelf_days is not None:
                expiry = datetime.combine(moment.date() + timedelta(days=shelf_days), time.min)
            batches, batch = receive(
                batches, quantity, expiry_date=expiry, received_at=moment,
                reference=step["reference"], movement_id=movement_id,
            )
            batch_id = batch["batch_id"]
        elif quantity < 0:
            batches, allocations = take(batches, -quantity, moment, include_expired=True)
        else:
            batches, allocations = add(batches, quantity, received_at=moment)

        before = balance
        balance += quantity
        is_stock_in = step["movement_type"] == "stock_in"
        documents.append(
            {
                "_id": movement_id,
                "product_id": product_id,
                "product_sku": product["sku"],
                "product_name": product["name"],
                "movement_type": step["movement_type"],
                "quantity": quantity,
                "quantity_before": before,
                "quantity_after": balance,
                "supplier_id": ObjectId(product["supplier_id"]) if is_stock_in else None,
                "unit_cost": float(product["unit_cost"]) if is_stock_in else None,
                "reference": step["reference"],
                "reason": step["reason"],
                "note": None,
                "batch_id": batch_id,
                "expiry_date": expiry,
                "allocations": allocations,
                "created_at": moment,
                "updated_at": moment,
            }
        )

    assert balance == total(batches) == int(product["quantity"]), f"{product['sku']}: batches do not add up"
    return documents, batches


def history(product, product_id, start):
    """Movements and remaining batches for one product."""
    planned = plan(product, start)
    designed_expiry = parse_date(product.get("expiry_date"))
    if designed_expiry is None:
        return replay(planned, product, product_id, None)

    _, remaining = replay(planned, product, product_id, None)
    if not remaining:
        return replay(planned, product, product_id, 365)

    oldest = min(batch["received_at"] for batch in remaining)
    shelf_days = max(1, (designed_expiry.date() - oldest.date()).days)
    return replay(planned, product, product_id, shelf_days)


def main() -> int:
    if not DATA_FILE.exists():
        print(f"Missing {DATA_FILE}")
        return 1

    data = json.loads(DATA_FILE.read_text())
    client = MongoClient(settings.mongodb_url, serverSelectionTimeoutMS=8000)
    database = client[settings.database_name]

    print(f"Database: {settings.database_name}")
    counts = {name: database[name].count_documents({}) for name in WIPED}
    print("Current contents:", ", ".join(f"{name} {count}" for name, count in counts.items()))

    if "--yes" not in sys.argv:
        print("\nThis DELETES everything listed above and replaces it with the demo data.")
        if input("Type 'yes' to continue: ").strip().lower() != "yes":
            print("Nothing was changed.")
            return 1

    for name in WIPED:
        database[name].delete_many({})

    timestamp = now_utc()

    database.categories.insert_many(
        [
            {
                "_id": ObjectId(category["id"]),
                "name": category["name"],
                "description": category["description"],
                "created_at": parse_date(category["created_at"]),
                "updated_at": parse_date(category["updated_at"]),
            }
            for category in data["categories"]
        ]
    )

    database.suppliers.insert_many(
        [
            {
                "_id": ObjectId(supplier["id"]),
                "name": supplier["name"],
                "contact_person": supplier["contact_person"],
                "email": supplier["email"],
                "phone": supplier["phone"],
                "address": supplier["address"],
                "lead_time_days": supplier["lead_time_days"],
                "notes": supplier["notes"],
                "image_url": supplier.get("image_url"),
                "is_active": supplier["is_active"],
                "created_at": parse_date(supplier["created_at"]),
                "updated_at": parse_date(supplier["updated_at"]),
            }
            for supplier in data["suppliers"]
        ]
    )

    start = timestamp - timedelta(days=HISTORY_DAYS)
    product_documents = []
    movements = []
    for product in data["products"]:
        product_id = ObjectId(product["id"])
        documents, batches = history(product, product_id, start)
        movements.extend(documents)
        product_documents.append(
            {
                "_id": product_id,
                "sku": product["sku"],
                "name": product["name"],
                "description": product["description"],
                "category_id": ObjectId(product["category_id"]),
                "supplier_id": ObjectId(product["supplier_id"]),
                "unit": product["unit"],
                "unit_cost": float(product["unit_cost"]),
                "unit_price": float(product["unit_price"]),
                "quantity": total(batches),
                "min_stock_level": int(product["min_stock_level"]),
                "max_stock_level": int(product["max_stock_level"]),
                "batches": batches,
                "expiry_date": earliest_expiry(batches),
                "location": product["location"],
                "image_url": product.get("image_url"),
                "is_active": product["is_active"],
                "created_at": parse_date(product["created_at"]),
                "updated_at": timestamp,
            }
        )

    database.products.insert_many(product_documents)
    movements.sort(key=lambda movement: movement["created_at"])
    database.movements.insert_many(movements)

    operations = [op for document in product_documents for op in alert_operations(document, [], timestamp, timestamp)]
    if operations:
        database.alerts.bulk_write(operations)

    print("\nLoaded:")
    for name in WIPED:
        print(f"  {name:<12} {database[name].count_documents({})}")
    batch_count = sum(len(document["batches"]) for document in product_documents)
    print(f"  batches      {batch_count} (on the shelf now, across {len(product_documents)} products)")
    print(f"\nMovements run from {movements[0]['created_at']:%d %b %Y} to {movements[-1]['created_at']:%d %b %Y}.")
    by_type = {}
    for movement in movements:
        by_type[movement["movement_type"]] = by_type.get(movement["movement_type"], 0) + 1
    print("By type:", ", ".join(f"{key} {value}" for key, value in sorted(by_type.items())))

    client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
