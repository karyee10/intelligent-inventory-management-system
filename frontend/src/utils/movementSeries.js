export const RANGES = {
  day:   { label: "Day",   buckets: 7, unit: "day" },
  week:  { label: "Week",  buckets: 8, unit: "week" },
  month: { label: "Month", buckets: 6, unit: "month" },
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

function startOfWeek(date) {
  const d = startOfDay(date);

  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return d;
}

const startOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1);

function bucketStart(date, unit) {
  if (unit === "week") return startOfWeek(date);
  if (unit === "month") return startOfMonth(date);
  return startOfDay(date);
}

function stepBack(date, unit, amount) {
  const d = new Date(date);
  if (unit === "week") d.setDate(d.getDate() - amount * 7);
  else if (unit === "month") d.setMonth(d.getMonth() - amount);
  else d.setDate(d.getDate() - amount);
  return d;
}

function labelFor(date, unit) {
  if (unit === "month") {
    return date.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
  }
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function buildMovementSeries(movements, range = "day", now = new Date()) {
  const { buckets, unit } = RANGES[range] || RANGES.day;

  const series = [];
  const index = new Map();

  for (let i = buckets - 1; i >= 0; i -= 1) {
    const start = bucketStart(stepBack(now, unit, i), unit);
    const entry = { date: start.toISOString(), label: labelFor(start, unit), stock_in: 0, stock_out: 0 };
    series.push(entry);
    index.set(start.getTime(), entry);
  }

  const earliest = new Date(series[0].date).getTime();

  movements.forEach((movement) => {
    const when = new Date(movement.created_at);
    if (isNaN(when.getTime())) return;

    const key = bucketStart(when, unit).getTime();
    if (key < earliest) return;

    const entry = index.get(key);
    if (!entry) return;

    if (movement.movement_type === "stock_in") entry.stock_in += Math.abs(movement.quantity);
    else if (movement.movement_type === "stock_out") entry.stock_out += Math.abs(movement.quantity);
  });

  return series;
}
