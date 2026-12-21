export const PREDICTION_LOOK = {
  reorder_now: { label: "Reorder now", tone: "critical" },
  reorder_soon: { label: "Reorder soon", tone: "warning" },
  ok: { label: "No order needed", tone: "good" },
  no_demand: { label: "Not selling", tone: "muted" },
  insufficient_history: { label: "Not enough history", tone: "muted" }
};

export function shortDate(iso) {
  if (!iso) return "—";
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function inDays(days) {
  if (days === null || days === undefined) return "—";
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

export const TREND_LOOK = {
  rising: { label: "Rising", icon: "trending" },
  falling: { label: "Falling", icon: "trending" },
  steady: { label: "Steady", icon: "minus" }
};

export function perDay(value, unit) {
  if (value === null || value === undefined) return "—";
  const shown = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${units(shown, unit)} a day`;
}

export function units(count, unit) {
  if (!unit) return String(count);

  return `${count} ${Math.abs(count) === 1 || /s$/i.test(unit) ? unit : `${unit}s`}`;
}

const URGENCY = { reorder_now: 0, reorder_soon: 1, ok: 2, no_demand: 3, insufficient_history: 4 };

export function predictionRank(prediction) {
  if (!prediction) return null;
  const urgency = prediction.sellable_quantity === 0 ? -1 : URGENCY[prediction.status] ?? 5;
  return urgency * 100000 + (prediction.days_until_stockout ?? 99999);
}

export function predictionCell(prediction, product) {
  if (!prediction) return { tone: "muted", label: "…", detail: "" };
  const r = prediction;
  const order = r.suggested_order ? `Order ${units(r.suggested_order, product.unit)}` : null;

  const days = r.days_until_stockout;
  const lasts = days === null ? null : days <= 0 ? "runs out today" : `${days} day${days === 1 ? "" : "s"} left`;
  const waste = r.expiring_unsold ? `${units(r.expiring_unsold, product.unit)} will expire unsold` : null;
  const join = (...parts) => parts.filter(Boolean).join(" · ");

  if (r.sellable_quantity === 0) {
    return {
      tone: "critical",
      label: "Reorder now",
      detail: join(product.quantity > 0 ? "Only expired left" : "Out of stock", order)
    };
  }
  if (r.status === "reorder_now") return { tone: "critical", label: "Reorder now", detail: join(order, lasts) };
  if (r.status === "reorder_soon") {
    return { tone: "warning", label: `Reorder by ${shortDate(r.reorder_by)}`, detail: join(order, lasts) };
  }
  if (r.status === "ok") {
    const text = lasts ? `${lasts.charAt(0).toUpperCase()}${lasts.slice(1)}` : null;
    return { tone: "good", label: "No order needed", detail: join(text, waste), warn: Boolean(waste) };
  }
  if (r.status === "no_demand") {
    const detail = r.last_sale_date ? `No sales since ${shortDate(r.last_sale_date)}` : `No sales in ${r.history_days} days`;
    return { tone: "muted", label: "Not selling", detail };
  }
  return { tone: "muted", label: "Not enough history", detail: "Needs a week of sales" };
}
