"""Tests for stock prediction in app/forecast.py."""

from datetime import date, datetime, timedelta

from bson import ObjectId

from app.forecast import (
    confidence,
    daily_series,
    predict,
    smoothed_demand,
    trend,
    unsold_before_expiry,
)

TODAY = datetime(2026, 9, 14)


def product(quantity, maximum=0, batches=None):
    return {
        "_id": ObjectId(),
        "quantity": quantity,
        "max_stock_level": maximum,
        "batches": batches if batches is not None else [
            {"batch_id": ObjectId(), "quantity": quantity, "expiry_date": None, "received_at": datetime(2026, 6, 1)}
        ],
    }


def steady_sales(per_day, days=90):
    """The same sales every day across the whole history window, today excluded."""
    return {TODAY.date() - timedelta(days=n): per_day for n in range(1, days + 1)}


def test_days_without_sales_count_as_zero():
    start = date(2026, 9, 1)
    assert daily_series({date(2026, 9, 2): 5}, start, date(2026, 9, 4)) == [0, 5, 0, 0]


def test_steady_sales_are_forecast_at_that_rate():
    assert abs(smoothed_demand([4.0] * 60) - 4.0) < 1e-9


def test_recent_sales_count_for_more_than_old_ones():
    busier = smoothed_demand([2.0] * 56 + [10.0] * 7)
    assert busier > 7
    assert busier < 10


def test_trend_compares_the_last_two_fortnights():
    assert trend([2.0] * 14 + [4.0] * 14) == "rising"
    assert trend([4.0] * 14 + [2.0] * 14) == "falling"
    assert trend([4.0] * 28) == "steady"


def test_a_product_selling_4_a_day_with_40_left_runs_out_in_10_days():
    result = predict(product(40, maximum=200), steady_sales(4), lead_time_days=5, today=TODAY, first_day=date(2026, 1, 1))
    assert result["daily_demand"] == 4.0
    assert result["days_until_stockout"] == 10
    assert result["stockout_date"] == "2026-09-24"
    assert result["safety_stock"] == 0
    assert result["reorder_point"] == 20
    assert result["reorder_by"] == "2026-09-19"
    assert result["status"] == "reorder_soon"
    assert result["suggested_order"] == 160


def test_stock_already_at_the_reorder_point_is_reorder_now():
    result = predict(product(15, maximum=100), steady_sales(4), lead_time_days=5, today=TODAY, first_day=date(2026, 1, 1))
    assert result["status"] == "reorder_now"
    assert result["reorder_by"] == "2026-09-14"


def test_plenty_of_stock_needs_no_order():
    result = predict(product(400, maximum=500), steady_sales(4), lead_time_days=5, today=TODAY, first_day=date(2026, 1, 1))
    assert result["status"] == "ok"
    assert result["suggested_order"] == 0


def test_lumpy_sales_set_the_reorder_point_from_what_really_sold():
    lumpy = {TODAY.date() - timedelta(days=n): (6 if n % 4 == 0 else 0) for n in range(1, 91)}
    result = predict(product(100), lumpy, lead_time_days=4, today=TODAY, first_day=date(2026, 1, 1))
    assert result["reorder_point"] == 6
    assert result["safety_stock"] == result["reorder_point"] - __import__("math").ceil(result["daily_demand"] * 4)


def test_a_short_history_falls_back_to_the_formula():
    sales = {TODAY.date() - timedelta(days=n): (8 if n % 2 else 0) for n in range(1, 15)}
    result = predict(product(100), sales, lead_time_days=4, today=TODAY, first_day=TODAY.date() - timedelta(days=14))
    assert result["history_days"] == 14
    assert result["safety_stock"] > 0


def test_expired_stock_is_not_counted_as_sellable():
    batches = [
        {"batch_id": ObjectId(), "quantity": 30, "expiry_date": datetime(2026, 9, 1), "received_at": datetime(2026, 6, 1)},
        {"batch_id": ObjectId(), "quantity": 10, "expiry_date": datetime(2027, 1, 1), "received_at": datetime(2026, 8, 1)},
    ]
    result = predict(product(40, batches=batches), steady_sales(2), lead_time_days=3, today=TODAY, first_day=date(2026, 1, 1))
    assert result["sellable_quantity"] == 10
    assert result["days_until_stockout"] == 5


def test_stock_that_will_expire_before_it_sells_is_found():
    batches = [
        {"batch_id": ObjectId(), "quantity": 30, "expiry_date": TODAY + timedelta(days=9), "received_at": datetime(2026, 8, 1)},
        {"batch_id": ObjectId(), "quantity": 50, "expiry_date": TODAY + timedelta(days=200), "received_at": datetime(2026, 9, 1)},
    ]
    wasted, first = unsold_before_expiry(batches, 2.0, TODAY)
    assert wasted == 10
    assert first == (TODAY + timedelta(days=9)).date()


def test_a_new_product_is_not_averaged_against_days_before_it_existed():
    sales = {TODAY.date() - timedelta(days=n): 5 for n in range(1, 11)}
    result = predict(product(50), sales, lead_time_days=3, today=TODAY, first_day=TODAY.date() - timedelta(days=10))
    assert result["history_days"] == 10
    assert result["daily_demand"] == 5.0


def test_too_little_history_makes_no_prediction():
    sales = {TODAY.date() - timedelta(days=1): 3}
    result = predict(product(50), sales, lead_time_days=3, today=TODAY, first_day=TODAY.date() - timedelta(days=3))
    assert result["status"] == "insufficient_history"
    assert result["days_until_stockout"] is None


def test_a_product_that_never_sells_is_not_given_a_stockout_date():
    result = predict(product(50), {}, lead_time_days=3, today=TODAY, first_day=date(2026, 1, 1))
    assert result["status"] == "no_demand"
    assert result["stockout_date"] is None
    assert result["last_sale_date"] is None


def test_a_product_that_stopped_selling_says_when_it_last_sold():
    last = TODAY.date() - timedelta(days=28)
    sales = {last - timedelta(days=n): 12 for n in range(0, 40, 2)}
    result = predict(product(50), sales, lead_time_days=3, today=TODAY, first_day=date(2026, 1, 1))
    assert result["status"] == "no_demand"
    assert result["units_sold"] == 240
    assert result["last_sale_date"] == last.isoformat()
    assert result["stockout_date"] is None


def test_a_selling_product_reports_its_most_recent_sale():
    sales = {TODAY.date() - timedelta(days=n): 4 for n in range(1, 30)}
    result = predict(product(80), sales, lead_time_days=3, today=TODAY, first_day=date(2026, 1, 1))
    assert result["last_sale_date"] == (TODAY.date() - timedelta(days=1)).isoformat()


def test_confidence_grows_with_history():
    assert confidence([3.0] * 60) == "high"
    assert confidence([0, 0, 3, 0, 0, 2, 0, 0, 0, 4, 0, 0, 1, 0, 0, 2]) == "medium"
    assert confidence([0] * 5 + [3.0, 2.0]) == "low"


def test_a_one_off_bulk_sale_does_not_inflate_the_forecast():
    from app.forecast import cap_one_offs

    normal = [8, 4, 12, 6, 16, 10, 7, 9, 5, 11, 14, 6] * 6
    series = normal + [372]
    capped, one_offs = cap_one_offs(series)
    assert one_offs == 1
    assert max(capped[:-1]) == 16
    assert capped[-1] == sorted(normal)[len(normal) // 2]

    history = {TODAY.date() - timedelta(days=len(series) - n): v for n, v in enumerate(series)}
    result = predict(product(100), history, lead_time_days=5, today=TODAY, first_day=date(2026, 1, 1))
    assert result["one_off_days"] == 1
    assert result["daily_demand"] < 12
    assert result["units_sold"] == sum(series)


def test_a_few_sales_are_too_few_to_call_any_of_them_unusual():
    from app.forecast import cap_one_offs

    assert cap_one_offs([0, 5, 0, 90, 0]) == ([0, 5, 0, 90, 0], 0)


def test_a_reorder_date_a_week_away_is_reorder_soon_not_ok():
    result = predict(product(42), steady_sales(3.28), lead_time_days=5, today=TODAY, first_day=date(2026, 1, 1))
    assert result["reorder_by"] == (TODAY.date() + timedelta(days=7)).isoformat()
    assert result["status"] == "reorder_soon"


def test_product_from_before_batches_with_expired_stock_needs_reordering():
    legacy = {
        "_id": ObjectId(),
        "quantity": 85,
        "max_stock_level": 100,
        "expiry_date": datetime(2026, 9, 5),
        "created_at": datetime(2026, 6, 1),
    }
    result = predict(legacy, steady_sales(3), lead_time_days=5, today=TODAY, first_day=date(2026, 6, 1))
    assert result["sellable_quantity"] == 0
    assert result["days_until_stockout"] == 0
    assert result["status"] == "reorder_now"
    assert result["suggested_order"] == 100
