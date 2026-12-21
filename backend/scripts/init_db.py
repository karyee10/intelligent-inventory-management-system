"""Create the IIMS collections and their indexes.

    cd backend && ../.venv/bin/python scripts/init_db.py
"""

import sys
from pathlib import Path

from pymongo import ASCENDING, DESCENDING, TEXT, MongoClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.config import settings  # noqa: E402

COLLECTIONS = [
    "categories",
    "suppliers",
    "products",
    "movements",
    "alerts",
    "conversations",
    "assistant_actions",
    "assistant_summaries",
    "delivery_orders",
    "delivery_order_files",
    "shop_details",
    "users",
    "sessions",
]


def main() -> int:
    client = MongoClient(settings.mongodb_url, serverSelectionTimeoutMS=8000)
    database = client[settings.database_name]

    existing = database.list_collection_names()
    for name in COLLECTIONS:
        if name not in existing:
            database.create_collection(name)
            print("created collection:", name)

    database.categories.create_index([("name", ASCENDING)], name="uq_category_name", unique=True)

    database.suppliers.create_index([("name", ASCENDING)], name="uq_supplier_name", unique=True)
    database.suppliers.create_index([("is_active", ASCENDING)], name="ix_supplier_active")
    database.suppliers.create_index([("name", TEXT), ("contact_person", TEXT)], name="tx_supplier_search")

    database.products.create_index([("sku", ASCENDING)], name="uq_product_sku", unique=True)
    database.products.create_index([("category_id", ASCENDING)], name="ix_product_category")
    database.products.create_index([("supplier_id", ASCENDING)], name="ix_product_supplier")
    database.products.create_index([("quantity", ASCENDING)], name="ix_product_quantity")
    database.products.create_index([("expiry_date", ASCENDING)], name="ix_product_expiry")
    database.products.create_index([("is_active", ASCENDING)], name="ix_product_active")
    database.products.create_index(
        [("sku", TEXT), ("name", TEXT), ("description", TEXT)],
        name="tx_product_search",
        weights={"sku": 10, "name": 5, "description": 1},
    )

    database.movements.create_index([("product_id", ASCENDING)], name="ix_movement_product")
    database.movements.create_index([("supplier_id", ASCENDING)], name="ix_movement_supplier")
    database.movements.create_index([("movement_type", ASCENDING)], name="ix_movement_type")
    database.movements.create_index([("created_at", DESCENDING)], name="ix_movement_created")
    database.movements.create_index(
        [("product_id", ASCENDING), ("created_at", DESCENDING)],
        name="ix_movement_product_created",
    )

    database.alerts.create_index(
        [("product_id", ASCENDING), ("alert_type", ASCENDING)],
        name="uq_open_alert_per_product_type",
        unique=True,
        partialFilterExpression={"status": {"$in": ["active", "acknowledged"]}},
    )
    database.alerts.create_index([("severity_rank", ASCENDING)], name="ix_alert_severity_rank")

    database.assistant_actions.create_index(
        [("status", ASCENDING), ("created_at", DESCENDING)], name="ix_action_status_created"
    )

    database.delivery_orders.create_index(
        [("supplier_id", ASCENDING), ("do_number_key", ASCENDING)], name="uq_delivery_order_number", unique=True
    )
    database.delivery_orders.create_index(
        [("do_number_key", ASCENDING)],
        name="uq_shop_delivery_order_number",
        unique=True,
        partialFilterExpression={"numbered_by_shop": True},
    )
    database.delivery_orders.create_index(
        [("delivery_date", DESCENDING), ("created_at", DESCENDING)], name="ix_delivery_order_date"
    )
    database.delivery_order_files.create_index(
        [("delivery_order_id", ASCENDING), ("uploaded_at", ASCENDING)], name="ix_delivery_file_order"
    )
    database.movements.create_index([("delivery_order_id", ASCENDING)], name="ix_movement_delivery_order", sparse=True)

    database.users.create_index([("email", ASCENDING)], name="uq_user_email", unique=True)
    database.sessions.create_index([("token_digest", ASCENDING)], name="uq_session_token", unique=True)
    database.sessions.create_index([("expires_at", ASCENDING)], name="ttl_session_expiry", expireAfterSeconds=0)

    print("\nIndexes now in place:")
    for name in COLLECTIONS:
        names = sorted(index["name"] for index in database[name].list_indexes())
        print(f"  {name:<14} {', '.join(names)}")

    client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
