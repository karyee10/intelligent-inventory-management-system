"""Tests for tidying the dashboard summary Gemini returns."""

import pytest

from app.assistant import AssistantUnavailable
from app.summary import MAX_POINTS, clean_summary

KNOWN = {"DRY-003": "id-sugar", "BEV-002": "id-coffee"}


def test_a_point_about_a_real_product_links_to_it():
    summary = clean_summary(
        {"headline": "Sugar is out.", "points": [{"tone": "critical", "text": "Fine White Sugar is out.", "sku": "dry-003"}]},
        KNOWN,
    )
    assert summary["points"][0] == {"tone": "critical", "text": "Fine White Sugar is out.", "sku": "DRY-003", "product_id": "id-sugar"}


def test_a_code_the_records_do_not_contain_keeps_its_words_but_loses_its_link():
    summary = clean_summary({"headline": "x", "points": [{"tone": "warning", "text": "Check it.", "sku": "MADE-UP-9"}]}, KNOWN)
    assert summary["points"][0]["text"] == "Check it."
    assert summary["points"][0]["sku"] is None and summary["points"][0]["product_id"] is None


def test_an_unknown_tone_is_shown_as_information_and_blank_points_are_dropped():
    summary = clean_summary(
        {"headline": "x", "points": [{"tone": "panic", "text": "Stock value is RM 18,728.10."}, {"tone": "good", "text": "  "}]},
        KNOWN,
    )
    assert [p["tone"] for p in summary["points"]] == ["info"]


def test_no_more_than_the_panel_holds():
    many = [{"tone": "info", "text": f"Point {n}"} for n in range(9)]
    assert len(clean_summary({"headline": "x", "points": many}, KNOWN)["points"]) == MAX_POINTS


def test_an_empty_summary_is_treated_as_a_failure():
    with pytest.raises(AssistantUnavailable):
        clean_summary({"headline": " ", "points": []}, KNOWN)


def test_a_template_placeholder_copied_as_written_is_dropped():
    summary = clean_summary(
        {"headline": "[N] products out of stock.", "points": [
            {"tone": "critical", "text": "Reorder [product] and [product]."},
            {"tone": "critical", "text": "Reorder Fine White Sugar 1kg.", "sku": "DRY-003"},
        ]},
        KNOWN,
    )
    assert summary["headline"] == ""
    assert [p["text"] for p in summary["points"]] == ["Reorder Fine White Sugar 1kg."]


def test_one_is_never_followed_by_a_plural():
    summary = clean_summary({"headline": "1 products out of stock and 2 expired items.", "points": []}, KNOWN)
    assert summary["headline"] == "1 product out of stock and 2 expired items."
