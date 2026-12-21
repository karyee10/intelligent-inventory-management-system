"""Tests for correcting an assistant card before it is confirmed."""

import pytest

from app.actions import ActionNotPossible, _number, editable_fields, editable_keys
from app.assistant import build_contents
from app.inventory import units
from app.routers.products import _sku_taken

KEKAPO = {
    "kind": "create_product",
    "status": "pending",
    "arguments": {
        "name": "kekapo",
        "sku": "BEV-006",
        "category": "Beverages",
        "supplier": "Sunrise Distributors Sdn Bhd",
        "unit": "piece",
        "unit_cost": 3.0,
        "unit_price": 5.0,
        "quantity": 0,
        "min_stock_level": 0,
        "max_stock_level": 0,
        "expiry_date": None,
        "location": None,
        "description": None,
    },
}


def test_a_new_product_card_can_have_its_name_and_prices_corrected():
    keys = editable_keys(KEKAPO)
    assert {"name", "unit_cost", "unit_price", "supplier", "category"} <= set(keys)


def test_pickers_offer_only_the_real_records():
    fields = {f["key"]: f for f in editable_fields(KEKAPO, {"supplier": ["Ace", "Sunrise Distributors Sdn Bhd"]})}
    assert fields["supplier"]["type"] == "supplier"
    assert fields["supplier"]["options"] == ["Ace", "Sunrise Distributors Sdn Bhd"]
    assert fields["supplier"]["value"] == "Sunrise Distributors Sdn Bhd"
    assert fields["name"]["value"] == "kekapo"


def test_what_a_movement_is_about_stays_fixed():
    stock_in = {"kind": "record_stock_movement", "arguments": {"product": "Coke", "movement_type": "stock_in", "quantity": 10}}
    stock_out = {"kind": "record_stock_movement", "arguments": {"product": "Coke", "movement_type": "stock_out", "quantity": 3}}
    adjustment = {"kind": "record_stock_movement", "arguments": {"product": "Coke", "movement_type": "adjustment", "quantity": -2}}
    for card in (stock_in, stock_out, adjustment):
        assert "product" not in editable_keys(card)
        assert "movement_type" not in editable_keys(card)
    assert "expiry_date" in editable_keys(stock_in)
    assert "expiry_date" not in editable_keys(stock_out)
    assert "reason" in editable_keys(adjustment)


def test_a_change_card_edits_only_what_it_changes():
    change = {"kind": "update_product", "arguments": {"product": "Pepsi", "unit_price": 2.3, "location": "Aisle 2"}}
    assert editable_keys(change) == ["unit_price", "location"]


def test_retiring_has_nothing_to_edit():
    assert editable_keys({"kind": "retire_product", "arguments": {"product": "Pepsi"}}) == []


def test_the_model_is_shown_the_whole_card_so_a_typed_change_keeps_the_rest():
    history = [
        {"role": "user", "text": "create kekapo"},
        {"role": "assistant", "text": "I have prepared this: Add a new product — kekapo", "card": KEKAPO},
    ]
    shown = build_contents(history, {}, "pls change the name kekapo to kekapoo")[1].parts[0].text
    assert "[Card pending: create_product(" in shown
    assert "unit_cost=3.0" in shown and "unit_price=5.0" in shown
    assert "supplier=Sunrise Distributors Sdn Bhd" in shown


def test_a_card_the_endpoint_would_refuse_is_refused_in_words():
    import pytest
    from app.actions import ActionNotPossible, check_request

    good = {"sku": "BEV-006", "name": "kekapoo", "category_id": "x", "supplier_id": "y", "unit_cost": 3, "unit_price": 5}
    check_request("create_product", good)

    with pytest.raises(ActionNotPossible, match="Quantity must be 0 or more"):
        check_request("create_product", {**good, "quantity": -5})
    with pytest.raises(ActionNotPossible, match="Name is too long"):
        check_request("create_product", {**good, "name": "x" * 300})
    with pytest.raises(ActionNotPossible, match="Lead time \\(days\\) must be 365 or less"):
        check_request("update_supplier", {"supplier_id": "abc", "lead_time_days": 900})


def test_a_change_to_a_product_that_exists_only_as_a_card_edits_the_card():
    from app.actions import aim_at_pending_card

    kopi = {**KEKAPO, "arguments": {**KEKAPO["arguments"], "name": "kopi o", "unit_cost": 2.0, "unit_price": 4.0}}
    history = [{"role": "assistant", "text": "I have prepared this: kopi o", "card": kopi}]
    name, arguments = aim_at_pending_card("update_product", {"product": "Kopi O", "name": "kopi o kosong"}, history)
    assert name == "create_product"
    assert arguments["name"] == "kopi o kosong"
    assert arguments["unit_cost"] == 2.0 and arguments["supplier"] == "Sunrise Distributors Sdn Bhd"


def test_a_change_to_a_real_product_is_left_alone():
    from app.actions import aim_at_pending_card

    history = [{"role": "assistant", "text": "card", "card": KEKAPO}]
    assert aim_at_pending_card("update_product", {"product": "Coca-Cola Can 330ml", "unit_price": 2.5}, history) == (
        "update_product",
        {"product": "Coca-Cola Can 330ml", "unit_price": 2.5},
    )
    done = {"role": "assistant", "text": "card", "card": {**KEKAPO, "status": "confirmed"}}
    assert aim_at_pending_card("update_product", {"product": "kekapo", "name": "x"}, [done])[0] == "update_product"


def test_blank_names_and_disordered_levels_are_refused_in_words():
    import pytest
    from app.actions import ActionNotPossible, check_request

    good = {"sku": "BEV-006", "name": "kekapoo", "category_id": "x", "supplier_id": "y", "unit_cost": 3, "unit_price": 5}
    with pytest.raises(ActionNotPossible, match="cannot be empty"):
        check_request("create_product", {**good, "name": "   "})
    with pytest.raises(ActionNotPossible, match=r"^The maximum level \(10\) must be above the minimum \(50\)\.$"):
        check_request("create_product", {**good, "min_stock_level": 50, "max_stock_level": 10})


def test_a_fractional_quantity_is_refused_not_cut_down():
    with pytest.raises(ActionNotPossible, match="whole number"):
        _number(7.5, "quantity", whole=True)
    with pytest.raises(ActionNotPossible, match="whole number"):
        _number("7.5", "quantity", whole=True)


def test_a_whole_quantity_is_accepted_however_it_is_written():
    assert _number(7, "quantity", whole=True) == 7
    assert _number("7", "quantity", whole=True) == 7
    assert _number(7.0, "quantity", whole=True) == 7


def test_a_number_that_is_not_one_is_asked_about():
    for value in (None, "many", float("inf")):
        with pytest.raises(ActionNotPossible, match="did not understand"):
            _number(value, "quantity", whole=True)


def test_only_a_stock_in_card_can_change_its_supplier():
    stock_in = {"kind": "record_stock_movement", "arguments": {"movement_type": "stock_in"}}
    stock_out = {"kind": "record_stock_movement", "arguments": {"movement_type": "stock_out"}}
    assert "supplier" in editable_keys(stock_in)
    assert "supplier" not in editable_keys(stock_out)


def test_units_read_correctly_for_one_and_for_many():
    assert units(1, "tin") == "1 tin"
    assert units(5, "tin") == "5 tins"
    assert units(0, "pack") == "0 packs"
    assert units(2, "pcs") == "2 pcs"


def test_a_deleted_products_sku_is_explained():
    active = _sku_taken({"sku": "BEV-1", "name": "Tea", "is_active": True})
    deleted = _sku_taken({"sku": "BEV-1", "name": "Tea", "is_active": False})
    assert active.status_code == deleted.status_code == 409
    assert "already exists" in active.detail
    assert "deleted product" in deleted.detail and "Tea" in deleted.detail
