"""Tests for the manufacturing date kept on each delivery."""

from datetime import datetime

import pytest

from app.actions import ActionNotPossible, _manufacturing_date, editable_keys
from app.batches import batch_date_problem, receive
from app.inventory import batch_view

TODAY = datetime(2026, 9, 14)


def test_a_manufacturing_date_is_optional():
    assert batch_date_problem(None, datetime(2026, 12, 1), TODAY) is None


def test_a_past_manufacturing_date_before_expiry_is_accepted():
    assert batch_date_problem(datetime(2026, 9, 1), datetime(2027, 3, 1), TODAY) is None
    assert batch_date_problem(TODAY, None, TODAY) is None


def test_a_manufacturing_date_in_the_future_is_refused():
    assert "future" in batch_date_problem(datetime(2026, 9, 15), None, TODAY)


def test_a_manufacturing_date_on_or_after_expiry_is_refused():
    assert "before the expiry" in batch_date_problem(datetime(2026, 9, 10), datetime(2026, 9, 10), TODAY)
    assert "before the expiry" in batch_date_problem(datetime(2026, 9, 10), datetime(2026, 9, 1), TODAY)


def test_the_date_is_kept_on_the_batch_and_returned():
    _, batch = receive([], 12, expiry_date=datetime(2027, 1, 1), manufacturing_date=datetime(2026, 8, 20), received_at=TODAY)
    assert batch["manufacturing_date"] == datetime(2026, 8, 20)
    assert batch_view(batch, TODAY)["manufacturing_date"] == datetime(2026, 8, 20)


def test_a_batch_from_before_the_field_existed_reads_as_none():
    old = {"batch_id": "x", "quantity": 5, "expiry_date": None, "received_at": TODAY}
    assert batch_view(old, TODAY)["manufacturing_date"] is None


def test_the_assistant_uses_a_date_only_if_the_user_gave_one():
    arguments = {"manufacturing_date": "2026-09-01"}
    assert _manufacturing_date(arguments, None, TODAY, "add 10 coke") is None
    assert _manufacturing_date(arguments, None, TODAY, "add 10 coke made on 2026-09-01") == datetime(2026, 9, 1)


def test_the_assistant_refuses_a_date_after_expiry_in_words():
    with pytest.raises(ActionNotPossible):
        _manufacturing_date({"manufacturing_date": "2027-02-01"}, datetime(2027, 1, 1), TODAY, "made 1 Feb 2027")


def test_a_stock_in_card_can_have_its_manufacturing_date_edited():
    stock_in = {"kind": "record_stock_movement", "arguments": {"product": "Coke", "movement_type": "stock_in", "quantity": 10}}
    stock_out = {"kind": "record_stock_movement", "arguments": {"product": "Coke", "movement_type": "stock_out", "quantity": 3}}
    assert "manufacturing_date" in editable_keys(stock_in)
    assert "manufacturing_date" not in editable_keys(stock_out)
    assert "manufacturing_date" in editable_keys({"kind": "create_product", "arguments": {}})
