"""Stock prediction: when each product will run out, and what to order."""

import math
from datetime import date, datetime, timedelta

from app.batches import batches_of, expired_quantity, fefo, is_expired

HISTORY_DAYS = 90
ALPHA = 0.3
SERVICE_Z = 1.65
WARMUP_DAYS = 7
OUTLIER_FENCE = 3.0
SERVICE_LEVEL = 0.95
PERCENTILE_MIN_DAYS = 28
TREND_WINDOW = 14
TREND_THRESHOLD = 0.2
REORDER_SOON_DAYS = 7
COVER_DAYS = 30
MIN_HISTORY_DAYS = 7
MIN_SALE_DAYS = 2


def daily_series(sales_by_day: dict[date, float], start: date, end: date) -> list[float]:
    """Units sold on each day from start to end inclusive, zeros filled in."""
    days = (end - start).days + 1
    return [float(sales_by_day.get(start + timedelta(days=offset), 0)) for offset in range(max(days, 0))]


def _quartiles(values: list[float]) -> tuple[float, float]:
    ordered = sorted(values)

    def at(fraction: float) -> float:
        position = fraction * (len(ordered) - 1)
        low = math.floor(position)
        high = min(low + 1, len(ordered) - 1)
        return ordered[low] + (ordered[high] - ordered[low]) * (position - low)

    return at(0.25), at(0.75)


def cap_one_offs(series: list[float]) -> tuple[list[float], int]:
    """Count days far above the product's normal sale days as typical ones."""
    sale_days = [value for value in series if value > 0]
    if len(sale_days) < 4:
        return list(series), 0
    q1, q3 = _quartiles(sale_days)
    fence = q3 + OUTLIER_FENCE * (q3 - q1)
    if fence <= 0:
        return list(series), 0
    normal = sorted(value for value in sale_days if value <= fence)
    typical = normal[len(normal) // 2]
    adjusted = [typical if value > fence else value for value in series]
    return adjusted, sum(1 for value in series if value > fence)


def _percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    position = fraction * (len(ordered) - 1)
    low = math.floor(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def lead_time_demand(series: list[float], lead: int) -> float:
    """The units sold in a lead-time stretch that 95% of past stretches stayed within."""
    windows = [sum(series[i : i + lead]) for i in range(len(series) - lead + 1)]
    return _percentile(windows, SERVICE_LEVEL) if windows else 0.0


def smoothed_demand(series: list[float]) -> float:
    """Simple exponential smoothing of daily sales: the forecast for tomorrow."""
    if not series:
        return 0.0
    warmup = series[:WARMUP_DAYS]
    level = sum(warmup) / len(warmup)
    for value in series[len(warmup):]:
        level = ALPHA * value + (1 - ALPHA) * level
    return level


def variability(series: list[float]) -> float:
    """Standard deviation of daily sales."""
    if len(series) < 2:
        return 0.0
    mean = sum(series) / len(series)
    return math.sqrt(sum((value - mean) ** 2 for value in series) / (len(series) - 1))


def trend(series: list[float]) -> str:
    """Whether the last fortnight sold more or less than the one before it."""
    if len(series) < TREND_WINDOW * 2:
        return "steady"
    recent = sum(series[-TREND_WINDOW:])
    before = sum(series[-TREND_WINDOW * 2 : -TREND_WINDOW])
    if before == 0:
        return "rising" if recent > 0 else "steady"
    change = (recent - before) / before
    if change > TREND_THRESHOLD:
        return "rising"
    if change < -TREND_THRESHOLD:
        return "falling"
    return "steady"


def confidence(series: list[float]) -> str:
    """How far to trust the forecast, from how much history it rests on."""
    sale_days = sum(1 for value in series if value > 0)
    mean = sum(series) / len(series) if series else 0
    spread = variability(series) / mean if mean else math.inf
    if len(series) >= 28 and sale_days >= 8 and spread < 2.5:
        return "high"
    if len(series) >= 14 and sale_days >= 4:
        return "medium"
    return "low"


def unsold_before_expiry(batches: list[dict], daily_demand: float, today: datetime) -> tuple[int, date | None]:
    """Stock that will expire before the forecast rate of sale reaches it."""
    wasted = 0
    first_date = None
    sold_before = 0.0
    for batch in fefo(batches):
        if is_expired(batch, today):
            continue
        quantity = int(batch["quantity"])
        expiry = batch.get("expiry_date")
        if expiry is None:
            sold_before += quantity
            continue
        days_to_sell = (expiry.date() - today.date()).days + 1
        can_sell = max(0.0, daily_demand * days_to_sell - sold_before)
        unsold = max(0, quantity - math.floor(can_sell))
        if unsold:
            wasted += unsold
            first_date = first_date or expiry.date()
        sold_before += quantity - unsold
    return wasted, first_date


def predict(
    product: dict,
    sales_by_day: dict[date, float],
    lead_time_days: int,
    today: datetime,
    first_day: date,
) -> dict:
    """The prediction for one product."""
    today_date = today.date()
    end = today_date - timedelta(days=1)
    start = max(first_day, today_date - timedelta(days=HISTORY_DAYS))
    raw = daily_series(sales_by_day, start, end)
    series, one_off_days = cap_one_offs(raw)

    batches = batches_of(product)
    expired = expired_quantity(batches, today)
    sellable = max(0, int(product.get("quantity", 0)) - expired)
    lead = max(0, int(lead_time_days or 0))
    sale_days = sum(1 for value in series if value > 0)
    sold_on = [offset for offset, value in enumerate(raw) if value > 0]
    last_sale = (start + timedelta(days=sold_on[-1])).isoformat() if sold_on else None

    result = {
        "product_id": str(product["_id"]),
        "sellable_quantity": sellable,
        "lead_time_days": lead,
        "history_days": len(series),
        "sale_days": sale_days,
        "units_sold": int(sum(raw)),
        "last_sale_date": last_sale,
        "one_off_days": one_off_days,
        "daily_demand": None,
        "trend": "steady",
        "confidence": "low",
        "days_until_stockout": None,
        "stockout_date": None,
        "reorder_point": None,
        "safety_stock": None,
        "reorder_by": None,
        "suggested_order": None,
        "expiring_unsold": 0,
        "expiring_unsold_from": None,
        "status": "insufficient_history",
    }

    if len(series) < MIN_HISTORY_DAYS or sale_days < MIN_SALE_DAYS:
        if len(series) >= MIN_HISTORY_DAYS and sale_days == 0:
            result["status"] = "no_demand"
        return result

    demand = smoothed_demand(series)
    expected = math.ceil(demand * lead)
    if not lead:
        reorder_point = 0
    elif len(series) >= PERCENTILE_MIN_DAYS and len(series) > lead:
        reorder_point = max(expected, math.ceil(lead_time_demand(series, lead)))
    else:
        reorder_point = expected + math.ceil(SERVICE_Z * variability(series) * math.sqrt(lead))
    safety = reorder_point - expected
    maximum = int(product.get("max_stock_level", 0) or 0)
    target = maximum if maximum > 0 else math.ceil(demand * (lead + COVER_DAYS)) + safety

    result.update(
        daily_demand=round(demand, 2),
        trend=trend(series),
        confidence=confidence(series),
        reorder_point=reorder_point,
        safety_stock=safety,
    )
    wasted, wasted_from = unsold_before_expiry(batches, demand, today)
    result["expiring_unsold"] = wasted
    result["expiring_unsold_from"] = wasted_from.isoformat() if wasted_from else None

    if demand < 0.05:
        result["status"] = "no_demand"
        return result

    days_left = math.floor(sellable / demand)
    days_to_reorder = max(0, math.floor((sellable - reorder_point) / demand))
    result.update(
        days_until_stockout=days_left,
        stockout_date=(today_date + timedelta(days=days_left)).isoformat(),
        reorder_by=(today_date + timedelta(days=days_to_reorder)).isoformat(),
        suggested_order=max(0, target - (sellable - wasted)),
    )

    if sellable <= reorder_point:
        result["status"] = "reorder_now"
    elif days_to_reorder <= REORDER_SOON_DAYS:
        result["status"] = "reorder_soon"
    else:
        result["status"] = "ok"
        result["suggested_order"] = 0
    return result
