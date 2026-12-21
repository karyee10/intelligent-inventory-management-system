import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

import { useInventory } from "../context/InventoryContext";
import { useAuth } from "../context/AuthContext";
import { formatCurrency } from "../utils/formatters";
import { RANGES, buildMovementSeries } from "../utils/movementSeries";
import { AiSummary } from "../components/AiSummary";
import { Icon } from "../components/Icon";

function greeting(now = new Date()) {
  const hour = now.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const compact = (value) =>
  Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k` : String(value);

const number = (value) => value.toLocaleString("en-MY");

function Chip({ tone, children }) {
  return <span className={`dash-chip tone-${tone}`}>{children}</span>;
}

function Kpi({ icon, tone, label, value, children, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} className={`dash-kpi tone-${tone} ${onClick ? "is-clickable" : ""}`.trim()} onClick={onClick}>
      <span className="dash-kpi-head">
        <span className={`dash-kpi-icon tone-${tone}`}>
          <Icon name={icon} size={18} />
        </span>
        <span className="dash-kpi-label">{label}</span>
        {onClick && <Icon name="chevronRight" size={16} className="dash-kpi-go" />}
      </span>
      <span className="dash-kpi-value">{value}</span>
      <span className="dash-kpi-chips">{children}</span>
    </Tag>
  );
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const get = (key) => payload.find((p) => p.dataKey === key)?.value ?? 0;
  return (
    <div className="dash-tooltip">
      <span className="dash-tooltip-title">{label}</span>
      <span><i className="dash-dot is-in" /> Received <strong>{number(get("stock_in"))}</strong></span>
      <span><i className="dash-dot is-out" /> Dispatched <strong>{number(get("stock_out"))}</strong></span>
    </div>
  );
}

export function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { products, movements, alerts } = useInventory();

  const [range, setRange] = useState("day");

  const [openedAt] = useState(() => Date.now());

  const summary = useMemo(() => {
    const open = alerts.filter((a) => a.status === "active");
    const count = (test) => open.filter(test).length;

    const weekAgo = openedAt - 7 * 86400000;
    const recent = movements.filter((m) => new Date(m.created_at).getTime() >= weekAgo);

    return {
      stockValue: products.reduce((total, p) => total + p.quantity * p.unit_cost, 0),
      productCount: products.length,
      categoryCount: new Set(products.map((p) => p.category_id)).size,
      openAlertCount: open.length,

      attention: [
        { tone: "critical", label: "out of stock", n: count((a) => a.alert_type === "low_stock" && a.severity === "critical") },
        { tone: "critical", label: "expired", n: count((a) => a.alert_type === "expired") },
        { tone: "warning", label: "low", n: count((a) => a.alert_type === "low_stock" && a.severity !== "critical") },
        { tone: "warning", label: "expiring", n: count((a) => a.alert_type === "expiring_soon") },
        { tone: "neutral", label: "overstock", n: count((a) => a.alert_type === "overstock") },
      ].filter((item) => item.n > 0),
      weekMovements: recent.length,
      stockIn: recent.filter((m) => m.movement_type === "stock_in").length,
      stockOut: recent.filter((m) => m.movement_type === "stock_out").length,
      adjustments: recent.filter((m) => m.movement_type === "adjustment").length,
    };
  }, [products, movements, alerts, openedAt]);

  const series = useMemo(() => buildMovementSeries(movements, range), [movements, range]);
  const totals = useMemo(
    () => series.reduce((t, b) => ({ in: t.in + b.stock_in, out: t.out + b.stock_out }), { in: 0, out: 0 }),
    [series]
  );
  const rangeWords = { day: "last 7 days", week: "last 8 weeks", month: "last 6 months" }[range];
  const firstName = (user?.full_name || "").split(" ")[0];
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="page-container dash">
      <div className="page-header dash-header">
        <div>
          <h1 className="page-title">
            {greeting()}{firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="page-subtitle">
            {today} ·{" "}
            {summary.openAlertCount === 0
              ? "every product is within its thresholds."
              : `${summary.openAlertCount} item${summary.openAlertCount === 1 ? " needs" : "s need"} attention.`}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-secondary" onClick={() => navigate("/movements/new?type=stock_in")}>
            <Icon name="plus" /> Record Movement
          </button>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/ai-assistant")}>
            <Icon name="sparkles" /> Ask AI Assistant
          </button>
        </div>
      </div>

      <div className="dash-kpis">
        <Kpi icon="wallet" tone="brand" label="Total Stock Value" value={formatCurrency(summary.stockValue)} onClick={() => navigate("/products")}>
          <Chip tone="neutral">{summary.productCount} products</Chip>
          <Chip tone="neutral">{summary.categoryCount} categories</Chip>
        </Kpi>

        <Kpi
          icon="bell"
          tone={summary.attention.some((a) => a.tone === "critical") ? "critical" : summary.openAlertCount ? "warning" : "good"}
          label="Need Attention"
          value={summary.openAlertCount}
          onClick={() => navigate("/alerts?status=active")}
        >
          {summary.attention.length === 0 ? (
            <Chip tone="good">All clear</Chip>
          ) : (
            summary.attention.slice(0, 3).map((item) => (
              <Chip key={item.label} tone={item.tone}>
                {item.n} {item.label}
              </Chip>
            ))
          )}
          {summary.attention.length > 3 && <Chip tone="neutral">+{summary.attention.length - 3} more</Chip>}
        </Kpi>

        <Kpi icon="movements" tone="brand" label="Stock Activity · 7 Days" value={summary.weekMovements} onClick={() => navigate("/movements")}>
          <Chip tone="good">{summary.stockIn} in</Chip>
          <Chip tone="critical">{summary.stockOut} out</Chip>
          {summary.adjustments > 0 && <Chip tone="purple">{summary.adjustments} adjusted</Chip>}
        </Kpi>
      </div>

      <div className="dash-main">
        <div className="dashboard-card dash-chart">
          <div className="card-header">
            <div>
              <h2 className="card-title">Stock Movement</h2>
              <p className="card-subtitle">Units received against units dispatched, {rangeWords}</p>
            </div>
            <div className="range-toggle" role="group" aria-label="Chart range">
              {Object.entries(RANGES).map(([key, config]) => (
                <button
                  key={key}
                  type="button"
                  className={`range-option ${range === key ? "is-active" : ""}`.trim()}
                  aria-pressed={range === key}
                  onClick={() => setRange(key)}
                >
                  {config.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dash-totals">
            <div>
              <span className="dash-totals-label"><i className="dash-dot is-in" /> Received</span>
              <strong>{number(totals.in)}</strong>
              <span className="dash-totals-unit">units</span>
            </div>
            <div>
              <span className="dash-totals-label"><i className="dash-dot is-out" /> Dispatched</span>
              <strong>{number(totals.out)}</strong>
              <span className="dash-totals-unit">units</span>
            </div>
            <div>
              <span className="dash-totals-label">Net change</span>
              <strong className={totals.in - totals.out < 0 ? "qty-negative" : "qty-positive"}>
                {totals.in - totals.out > 0 ? "+" : ""}
                {number(totals.in - totals.out)}
              </strong>
              <span className="dash-totals-unit">units</span>
            </div>
          </div>

          <div className="dash-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} margin={{ top: 8, right: 4, left: -18, bottom: 0 }} barGap={4} barCategoryGap="28%">
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(10,65,116,0.10)" />
                <XAxis dataKey="label" tick={{ fill: "#3C6285", fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fill: "#3C6285", fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={compact} width={48} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgba(10,65,116,0.05)" }} />
                <Bar dataKey="stock_in" fill="#0A4174" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="stock_out" fill="#7BBDE8" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <AiSummary className="dash-summary" />
      </div>
    </div>
  );
}
