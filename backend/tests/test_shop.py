"""Tests for the shop's details entered on the Settings page."""

import pytest
from pydantic import ValidationError

from app.models.shop import ShopDetailsUpdate
from app.routers.shop import cleaned, shop_view


def test_only_the_name_is_required():
    details = ShopDetailsUpdate(name="Kedai Runcit Yong")
    assert cleaned(details) == {
        "name": "Kedai Runcit Yong",
        "registration_number": None,
        "address": None,
        "phone": None,
        "email": None,
    }


@pytest.mark.parametrize("name", ["", "   "])
def test_a_blank_name_is_refused(name):
    with pytest.raises(ValidationError):
        ShopDetailsUpdate(name=name)


def test_an_invalid_email_is_refused():
    with pytest.raises(ValidationError):
        ShopDetailsUpdate(name="Kedai Runcit Yong", email="not-an-email")


def test_spaces_are_trimmed_and_empty_fields_stored_as_nothing():
    details = ShopDetailsUpdate(
        name="  Kedai Runcit Yong  ",
        registration_number="  202601234567  ",
        address="  12 Jalan PJS 11/28,\nBandar Sunway  ",
        phone="   ",
        email=" shop@example.com ",
    )
    assert cleaned(details) == {
        "name": "Kedai Runcit Yong",
        "registration_number": "202601234567",
        "address": "12 Jalan PJS 11/28,\nBandar Sunway",
        "phone": None,
        "email": "shop@example.com",
    }


def test_nothing_saved_yet_reads_as_empty_fields():
    assert shop_view(None) == {
        "name": None,
        "registration_number": None,
        "address": None,
        "phone": None,
        "email": None,
        "updated_at": None,
    }
