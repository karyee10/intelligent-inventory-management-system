"""Tests for keeping alerts up to date without rewriting unchanged ones."""

from datetime import datetime

from bson import ObjectId
from pymongo import InsertOne, UpdateOne

from app.inventory import alert_operations

TODAY = datetime(2026, 9, 14)


def sugar(quantity):
    return {
        "_id": ObjectId(),
        "sku": "DRY-003",
        "name": "Fine White Sugar 1kg",
        "unit": "pack",
        "quantity": quantity,
        "min_stock_level": 20,
        "max_stock_level": 100,
        "is_active": True,
        "batches": [],
    }


def stored(operations):
    """The alerts a first check would have saved, as they would be read back."""
    return [{**op._doc, "_id": ObjectId()} for op in operations if isinstance(op, InsertOne)]


def test_a_problem_found_for_the_first_time_raises_an_alert():
    operations = alert_operations(sugar(5), [], TODAY)
    assert any(isinstance(op, InsertOne) for op in operations)


def test_checking_again_with_nothing_changed_writes_nothing():
    product = sugar(5)
    existing = stored(alert_operations(product, [], TODAY))
    assert alert_operations(product, existing, TODAY) == []


def test_a_real_change_to_an_open_alert_is_written():
    existing = stored(alert_operations(sugar(5), [], TODAY))
    operations = alert_operations(sugar(3), existing, TODAY)
    assert any(isinstance(op, UpdateOne) for op in operations)


def expired_heavy():
    """The audit's case: 53 on the shelf, 50 of them expired, minimum 10."""
    return {
        "_id": ObjectId(),
        "sku": "SNK-099",
        "name": "Wafer",
        "unit": "pack",
        "quantity": 53,
        "min_stock_level": 10,
        "max_stock_level": 200,
        "is_active": True,
        "batches": [
            {"batch_id": ObjectId(), "quantity": 50, "expiry_date": datetime(2026, 9, 1), "received_at": datetime(2026, 6, 1)},
            {"batch_id": ObjectId(), "quantity": 3, "expiry_date": datetime(2027, 3, 1), "received_at": datetime(2026, 9, 1)},
        ],
    }


def test_expired_stock_does_not_hide_low_stock():
    from app.inventory import product_stock_status, required_alerts

    product = expired_heavy()
    assert product_stock_status(product, TODAY) == "low"
    low = required_alerts(product, TODAY)["low_stock"]
    assert low["quantity"] == 3
    assert "50 more expired" in low["message"]


def test_stock_that_is_all_expired_is_out_of_stock():
    from app.inventory import product_stock_status, required_alerts

    product = expired_heavy()
    product["quantity"] = 50
    product["batches"] = product["batches"][:1]
    assert product_stock_status(product, TODAY) == "out"
    alert = required_alerts(product, TODAY)["low_stock"]
    assert alert["severity"] == "critical" and "all 50" in alert["message"]


def test_overstock_still_counts_everything_held():
    from app.inventory import stock_status

    assert stock_status(250, 10, 200, sellable=240) == "over"
    assert stock_status(5, 10, 200) == "low"


def acknowledged(operations):
    """Alerts as saved by a first check, then acknowledged by someone."""
    return [{**alert, "status": "acknowledged", "acknowledged_at": TODAY} for alert in stored(operations)]


def applied(operations):
    return [op._doc["$set"] for op in operations if isinstance(op, UpdateOne)]


def test_an_acknowledged_alert_reopens_when_the_problem_grows_worse():
    existing = acknowledged(alert_operations(sugar(5), [], TODAY))
    changes = applied(alert_operations(sugar(0), existing, TODAY))
    assert changes and changes[0]["status"] == "active"
    assert changes[0]["severity"] == "critical"
    assert changes[0]["reopened_at"]
    assert "acknowledged_at" not in changes[0]


def test_an_acknowledged_alert_stays_acknowledged_when_the_figure_merely_changes():
    existing = acknowledged(alert_operations(sugar(5), [], TODAY))
    changes = applied(alert_operations(sugar(4), existing, TODAY))
    assert changes and "status" not in changes[0]


def test_a_resolved_alert_keeps_the_movement_that_resolved_it():
    product = sugar(5)
    existing = stored(alert_operations(product, [], TODAY))
    movement_id = ObjectId()
    restocked = {**product, "quantity": 60}
    operations = alert_operations(restocked, existing, TODAY, cause={"type": "movement", "movement_id": movement_id})
    resolving = [op for op in operations if isinstance(op, UpdateOne) and op._doc["$set"].get("status") == "resolved"]
    assert len(resolving) == 1
    assert resolving[0]._doc["$set"]["resolved_by"] == {"type": "movement", "movement_id": movement_id}


def test_an_alert_cleared_without_a_stated_cause_says_it_was_found_on_a_check():
    product = sugar(5)
    existing = stored(alert_operations(product, [], TODAY))
    operations = alert_operations({**product, "min_stock_level": 2}, existing, TODAY)
    resolving = [op for op in operations if isinstance(op, UpdateOne) and op._doc["$set"].get("status") == "resolved"]
    assert resolving[0]._doc["$set"]["resolved_by"] == {"type": "check"}


def test_an_acknowledged_alert_that_gets_worse_reopens_but_keeps_who_acknowledged_it():
    product = sugar(5)
    existing = stored(alert_operations(product, [], TODAY))
    acknowledged_at = datetime(2026, 9, 13, 9, 0)
    existing = [{**a, "status": "acknowledged", "acknowledged_at": acknowledged_at} for a in existing]
    operations = alert_operations(sugar(0), existing, TODAY)
    changes = [op._doc["$set"] for op in operations if isinstance(op, UpdateOne)]
    assert changes[0]["status"] == "active"
    assert changes[0]["reopened_at"]
    assert "acknowledged_at" not in changes[0]
