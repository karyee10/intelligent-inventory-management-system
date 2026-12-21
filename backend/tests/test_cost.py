"""Tests for the weighted average cost a delivery sets."""

from app.routers.movements import weighted_cost


def test_a_delivery_at_a_new_price_averages_over_what_is_held():
    assert weighted_cost(10, 2.00, 10, 5.00) == 3.50


def test_the_larger_quantity_weighs_more():
    assert weighted_cost(90, 2.00, 10, 5.00) == 2.30


def test_with_nothing_held_the_delivery_sets_the_cost():
    assert weighted_cost(0, 2.00, 24, 1.45) == 1.45


def test_a_delivery_at_the_same_price_leaves_it_unchanged():
    assert weighted_cost(40, 3.20, 12, 3.20) == 3.20
