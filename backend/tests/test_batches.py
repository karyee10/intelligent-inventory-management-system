"""Tests for the batch rules in app/batches.py."""

from datetime import datetime

import pytest
from bson import ObjectId

from app.batches import (
    BatchNotFound,
    NotEnoughStock,
    add,
    batches_of,
    earliest_expiry,
    expired_quantity,
    fefo,
    receive,
    take,
    total,
)

TODAY = datetime(2026, 9, 11)
OLD_EXPIRY = datetime(2026, 10, 1)
NEW_EXPIRY = datetime(2027, 10, 1)


def coke_batches():
    batches, old = receive([], 10, expiry_date=OLD_EXPIRY, received_at=datetime(2026, 3, 1))
    batches, new = receive(batches, 50, expiry_date=NEW_EXPIRY, received_at=datetime(2026, 9, 10))
    return batches, old, new


def test_a_delivery_becomes_its_own_batch():
    batches, old, new = coke_batches()
    assert total(batches) == 60
    assert len(batches) == 2
    assert earliest_expiry(batches) == OLD_EXPIRY


def test_selling_uses_the_earliest_expiry_first():
    batches, old, new = coke_batches()
    batches, allocations = take(batches, 12, TODAY)

    assert allocations == [
        {"batch_id": old["batch_id"], "quantity": 10, "expiry_date": OLD_EXPIRY},
        {"batch_id": new["batch_id"], "quantity": 2, "expiry_date": NEW_EXPIRY},
    ]
    assert total(batches) == 48
    assert earliest_expiry(batches) == NEW_EXPIRY


def test_expired_stock_is_never_sold():
    batches, old, new = coke_batches()
    after_expiry = datetime(2026, 10, 2)

    assert expired_quantity(batches, after_expiry) == 10
    batches_after, allocations = take(batches, 20, after_expiry)
    assert allocations == [{"batch_id": new["batch_id"], "quantity": 20, "expiry_date": NEW_EXPIRY}]

    with pytest.raises(NotEnoughStock) as refused:
        take(batches, 55, after_expiry)
    assert refused.value.available == 50
    assert refused.value.expired == 10


def test_an_adjustment_disposes_of_expired_stock_first():
    batches, old, new = coke_batches()
    batches, allocations = take(batches, 10, datetime(2026, 10, 2), include_expired=True)
    assert allocations[0]["batch_id"] == old["batch_id"]
    assert total(batches) == 50


def test_an_adjustment_can_name_its_batch():
    batches, old, new = coke_batches()
    batches, allocations = take(batches, 3, TODAY, include_expired=True, batch_id=new["batch_id"])
    assert allocations == [{"batch_id": new["batch_id"], "quantity": 3, "expiry_date": NEW_EXPIRY}]
    assert [b["quantity"] for b in fefo(batches)] == [10, 47]

    with pytest.raises(NotEnoughStock):
        take(batches, 11, TODAY, include_expired=True, batch_id=old["batch_id"])
    with pytest.raises(BatchNotFound):
        take(batches, 1, TODAY, batch_id=ObjectId())


def test_a_sale_can_name_a_later_batch():
    batches, old, new = coke_batches()
    batches, allocations = take(batches, 5, TODAY, batch_id=new["batch_id"])
    assert allocations == [{"batch_id": new["batch_id"], "quantity": 5, "expiry_date": NEW_EXPIRY}]
    assert {b["batch_id"]: b["quantity"] for b in batches} == {old["batch_id"]: 10, new["batch_id"]: 45}


def test_a_sale_from_a_named_batch_cannot_take_more_than_it_holds():
    batches, old, new = coke_batches()
    with pytest.raises(NotEnoughStock) as shortage:
        take(batches, 11, TODAY, batch_id=old["batch_id"])
    assert shortage.value.available == 10


def test_a_sale_cannot_name_an_expired_batch():
    batches, old, new = coke_batches()
    later = datetime(2026, 10, 2)
    with pytest.raises(NotEnoughStock) as shortage:
        take(batches, 1, later, batch_id=old["batch_id"])
    assert shortage.value.available == 0


def test_found_stock_goes_to_the_batch_expiring_soonest():
    batches, old, new = coke_batches()
    batches, allocations = add(batches, 2, today=TODAY)
    assert allocations[0]["batch_id"] == old["batch_id"]
    assert [b["quantity"] for b in fefo(batches)] == [12, 50]


def test_found_stock_skips_a_batch_that_has_expired():
    batches, old, new = coke_batches()
    batches, allocations = add(batches, 2, today=datetime(2026, 10, 2))
    assert allocations[0]["batch_id"] == new["batch_id"]


def test_found_stock_without_expiry_dates_goes_to_the_newest_batch():
    batches, first = receive([], 5, expiry_date=None, received_at=datetime(2026, 3, 1))
    batches, latest = receive(batches, 7, expiry_date=None, received_at=datetime(2026, 9, 1))
    batches, allocations = add(batches, 1, today=TODAY)
    assert allocations[0]["batch_id"] == latest["batch_id"]


def test_found_stock_goes_to_the_newest_batch_unless_one_is_named():
    batches, old, new = coke_batches()
    batches, allocations = add(batches, 2)
    assert allocations[0]["batch_id"] == new["batch_id"]

    batches, allocations = add(batches, 1, batch_id=old["batch_id"])
    assert [b["quantity"] for b in fefo(batches)] == [11, 52]


def test_found_stock_with_no_batches_starts_one():
    batches, allocations = add([], 4, received_at=TODAY)
    assert total(batches) == 4
    assert batches[0]["expiry_date"] is None


def test_stock_that_never_expires_is_used_last():
    batches, dated = receive([], 5, expiry_date=OLD_EXPIRY, received_at=datetime(2026, 9, 1))
    batches, undated = receive(batches, 5, expiry_date=None, received_at=datetime(2026, 1, 1))
    assert fefo(batches)[0]["batch_id"] == dated["batch_id"]


def test_a_product_from_before_batches_reads_as_one_batch():
    product_id = ObjectId()
    legacy = {"_id": product_id, "quantity": 18, "expiry_date": OLD_EXPIRY, "created_at": datetime(2026, 8, 30)}

    first = batches_of(legacy)
    assert total(first) == 18
    assert first[0]["expiry_date"] == OLD_EXPIRY
    assert batches_of(legacy)[0]["batch_id"] == product_id

    assert batches_of({"_id": product_id, "quantity": 0}) == []


def test_stock_cannot_be_taken_below_zero():
    """Selling more than there is leaves the stock untouched."""
    batches, _ = receive([], 10, expiry_date=NEW_EXPIRY, received_at=datetime(2026, 9, 1))

    with pytest.raises(NotEnoughStock) as refused:
        take(batches, 11, TODAY)

    assert refused.value.available == 10
    assert refused.value.expired == 0
    assert total(batches) == 10

    remaining, allocations = take(batches, 10, TODAY)
    assert total(remaining) == 0
    assert allocations[0]["quantity"] == 10
