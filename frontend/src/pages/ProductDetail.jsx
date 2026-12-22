import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { FormPage } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { StockStatusBadge } from "../components/Badge";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { SupplierEmailLink } from "../components/SupplierEmailLink";
import { ALERT_TYPES, alertDetail } from "../utils/alerts";
import { formatCurrency, formatDateOnly, formatTimeAgo, formatTimestamp } from "../utils/formatters";
import { usePredictions } from "../hooks/usePredictions";
import { PREDICTION_LOOK, TREND_LOOK, inDays, perDay, shortDate, units } from "../utils/prediction";

const CONFIDENCE_TEXT = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence"
};

const daysSince = (iso) => {
  const [year, month, day] = iso.split("-").map(Number);
  const now = new Date();
  return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(year, month - 1, day)) / 86400000);
};

function NotSelling({ prediction: r, product }) {
  const unit = product.unit;
  const ago = r.last_sale_date ? daysSince(r.last_sale_date) : null;
  const expiry = product.expiry_date ? product.expiry_date.slice(0, 10) : null;
  const allOfIt = r.expiring_unsold >= r.sellable_quantity;
  const sinceAdded = r.history_days < 90;
  const headline = r.last_sale_date
    ? `No sales since ${shortDate(r.last_sale_date)}.`
    : sinceAdded
      ? `No sales since it was added ${r.history_days} day${r.history_days === 1 ? "" : "s"} ago.`
      : `No sales in the last ${r.history_days} days.`;

  return (
    <div className="prediction-body">
      <div className="prediction-summary">
        <p className="prediction-card-headline is-quiet">{headline}</p>
        <p className="prediction-quiet-note">Predictions start{r.last_sale_date ? " again" : ""} once sales are recorded as Stock Out.</p>
        {r.expiring_unsold > 0 && (
          <p className="prediction-card-waste">
            <Icon name="warning" size={14} />
            <span>
              If it stays unsold, {allOfIt ? "all " : ""}
              {units(r.expiring_unsold, unit)} expire{allOfIt ? "" : " unsold"} from {shortDate(r.expiring_unsold_from)}. Consider a discount.
            </span>
          </p>
        )}
      </div>

      <dl className="prediction-figures is-three">
        <div>
          <dt>Last sold</dt>
          <dd>{r.last_sale_date ? shortDate(r.last_sale_date) : sinceAdded ? "Not yet" : "Over 90 days ago"}</dd>
          <span className="prediction-figure-note">
            {ago === null
              ? sinceAdded ? `Added ${r.history_days} day${r.history_days === 1 ? "" : "s"} ago` : "None in the last 90 days"
              : ago === 0 ? "Today" : ago === 1 ? "Yesterday" : `${ago} days ago`}
          </span>
        </div>
        <div>
          <dt>Sold, {r.history_days} days</dt>
          <dd>{units(r.units_sold, unit)}</dd>
          <span className="prediction-figure-note">
            {r.sale_days ? `On ${r.sale_days} day${r.sale_days === 1 ? "" : "s"}` : "No sales recorded"}
          </span>
        </div>
        <div>
          <dt>In stock</dt>
          <dd>{units(r.sellable_quantity, unit)}</dd>
          <span className="prediction-figure-note">{expiry ? `Earliest expiry ${shortDate(expiry)}` : "No expiry date"}</span>
        </div>
      </dl>
    </div>
  );
}

function PredictionCard({ prediction: r, product, supplier }) {
  const look = PREDICTION_LOOK[r.status];
  const unit = product.unit;
  const lead = r.lead_time_days;
  const supplierName = supplier?.name || product.supplier_name;

  let headline;
  if (r.status === "insufficient_history") {
    headline = `Not enough sales yet to predict. It needs at least a week of history with a few sales; so far there ${r.sale_days === 1 ? "is 1 day" : `are ${r.sale_days} days`} with sales.`;
  } else if (r.sellable_quantity === 0) {
    headline = `Out of sellable stock. Order ${units(r.suggested_order, unit)}${supplierName ? ` from ${supplierName}` : ""} today.`;
  } else if (r.status === "reorder_now") {
    headline = `Order ${units(r.suggested_order, unit)}${supplierName ? ` from ${supplierName}` : ""} today: at this rate stock runs out ${inDays(r.days_until_stockout)}, and a delivery takes ${lead} day${lead === 1 ? "" : "s"}.`;
  } else if (r.status === "reorder_soon") {
    headline = `Order ${units(r.suggested_order, unit)}${supplierName ? ` from ${supplierName}` : ""} by ${shortDate(r.reorder_by)} to have it before stock runs out on ${shortDate(r.stockout_date)}.`;
  } else {
    headline = `No order needed yet. At this rate stock lasts until ${shortDate(r.stockout_date)}; reorder by ${shortDate(r.reorder_by)}.`;
  }

  const hasForecast = r.daily_demand !== null;

  return (
    <section className={`panel-card prediction-card tone-${look.tone}`}>
      <header className="panel-card-header">
        <div>
          <h2 className="prediction-card-title">
            <span className="ai-summary-badge">
              <Icon name="trending" size={14} />
            </span>
            Stock Prediction
          </h2>
          <p>Forecast from this product&apos;s sales history.</p>
        </div>
        <span className={`prediction-pill tone-${look.tone}`}>{look.label}</span>
      </header>

      {r.status === "no_demand" ? (
        <NotSelling prediction={r} product={product} />
      ) : (
        <div className={`prediction-body ${hasForecast ? "" : "is-single"}`.trim()}>
          <div className="prediction-summary">
            <p className="prediction-card-headline">{headline}</p>

            {r.expiring_unsold > 0 && (
              <p className="prediction-card-waste">
                <Icon name="warning" size={14} /> About {units(r.expiring_unsold, unit)} will expire before they sell, from{" "}
                {shortDate(r.expiring_unsold_from)}. Discount them, or order less next time.
              </p>
            )}

            <p className="prediction-method">
              <Icon name="info" size={12} />
              <span>
                {hasForecast ? (
                  <>
                    Based on {r.history_days} days of sales, {r.units_sold} {unit}
                    {r.units_sold === 1 ? "" : "s"} sold on {r.sale_days} of them, recent weeks counting most
                    {r.one_off_days ? `; ${r.one_off_days} unusually large sale${r.one_off_days === 1 ? "" : "s"} counted as ordinary` : ""}.
                    {lead ? ` The reorder point is what sold in 19 of every 20 past ${lead}-day stretches, the supplier's lead time.` : ""}{" "}
                    {CONFIDENCE_TEXT[r.confidence]}.
                  </>
                ) : (
                  <>Predictions start once a product has a week of history with at least two days of sales.</>
                )}
              </span>
            </p>
          </div>

          {hasForecast && (
            <dl className="prediction-figures">
              <div>
                <dt>Sells about</dt>
                <dd>{perDay(r.daily_demand, unit)}</dd>
                <span className={`prediction-trend is-${r.trend}`}>
                  <Icon name={TREND_LOOK[r.trend].icon} size={12} /> {TREND_LOOK[r.trend].label}
                </span>
              </div>
              <div>
                <dt>Runs out</dt>
                <dd>{r.sellable_quantity === 0 ? "Now" : shortDate(r.stockout_date)}</dd>
                <span className="prediction-figure-note">
                  {r.sellable_quantity === 0 ? "No sellable stock" : inDays(r.days_until_stockout)}
                </span>
              </div>
              <div>
                <dt>Reorder by</dt>
                <dd>{r.status === "reorder_now" ? "Today" : shortDate(r.reorder_by)}</dd>
                <span className="prediction-figure-note">When {units(r.reorder_point, unit)} are left</span>
              </div>
              <div>
                <dt>Order</dt>
                <dd>{r.suggested_order ? units(r.suggested_order, unit) : "Nothing yet"}</dd>
                <span className="prediction-figure-note">
                  {product.max_stock_level > 0 ? `Up to the maximum of ${product.max_stock_level}` : `Covers ${lead} + 30 days`}
                </span>
              </div>
            </dl>
          )}
        </div>
      )}
    </section>
  );
}

const BATCHES_SHOWN = 5;

const MOVEMENT_LOOK = {
  stock_in: { label: "Stock In", icon: "stockIn" },
  stock_out: { label: "Stock Out", icon: "stockOut" },
  adjustment: { label: "Adjustment", icon: "adjust" },
};

const DAY = 24 * 60 * 60 * 1000;

function daysUntil(iso) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(iso);
  target.setHours(0, 0, 0, 0);
  return Math.round((target - today) / DAY);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function batchPill(batch) {
  if (batch.is_expired) return { tone: "tone-red", label: "Expired" };
  if (batch.days_to_expiry === null || batch.days_to_expiry === undefined) return { tone: "", label: "No expiry" };
  if (batch.days_to_expiry === 0) return { tone: "tone-amber", label: "Today" };
  return { tone: batch.days_to_expiry <= 30 ? "tone-amber" : "tone-green", label: plural(batch.days_to_expiry, "day") };
}

function Tile({ icon, label, value, hint, tone }) {
  return (
    <div className={`product-tile ${tone ? `tone-${tone}` : ""}`.trim()}>
      <span className="product-tile-label">
        <Icon name={icon} size={15} /> {label}
      </span>
      <span className="product-tile-value">{value}</span>
      {hint && <span className="product-tile-hint">{hint}</span>}
    </div>
  );
}

export function ProductDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { products, suppliers, movements, alerts } = useInventory();

  const product = useMemo(() => products.find((p) => p.id === id), [products, id]);

  const otherSuppliers = useMemo(() => {
    if (!product) return [];
    const found = new Map();
    for (const m of movements) {
      if (m.product_id !== product.id || m.movement_type !== "stock_in" || !m.supplier_id || m.supplier_id === product.supplier_id) continue;
      const entry = found.get(m.supplier_id) || { deliveries: 0, last: null, lastCost: null };
      entry.deliveries += 1;
      if (!entry.last || m.created_at > entry.last) {
        entry.last = m.created_at;
        entry.lastCost = m.unit_cost;
      }
      found.set(m.supplier_id, entry);
    }
    return [...found.entries()]
      .map(([id, entry]) => {
        const other = suppliers.find((s) => s.id === id);
        return other ? { ...other, ...entry } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.last.localeCompare(a.last));
  }, [movements, product, suppliers]);

  const supplier = useMemo(
    () => (product ? suppliers.find((s) => s.id === product.supplier_id) : null),
    [suppliers, product]
  );

  const productMovements = useMemo(
    () =>
      movements
        .filter((m) => m.product_id === id)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    [movements, id]
  );

  const history = productMovements.slice(0, 5);

  const [showAllBatches, setShowAllBatches] = useState(false);

  const { data: prediction } = usePredictions(id);

  const openAlerts = useMemo(
    () => alerts.filter((a) => a.product_id === id && a.status === "active"),
    [alerts, id]
  );

  const batchRows = product?.batches || [];
  const sellFirstId = batchRows.find((b) => !b.is_expired)?.batch_id;
  const batchCounts = {
    expired: batchRows.filter((b) => b.is_expired).length,
    soon: batchRows.filter((b) => !b.is_expired && b.days_to_expiry !== null && b.days_to_expiry !== undefined && b.days_to_expiry <= 30).length,
  };

  const close = () => navigate("/products");

  if (!product) {
    return (
      <div className="page-container">
        <ErrorMessage message="That product could not be found." onRetry={close} />
      </div>
    );
  }

  const record = (type) => navigate(`/movements/new?type=${type}&product_id=${product.id}`);

  const margin = product.unit_price - product.unit_cost;
  const marginPct = product.unit_price > 0 ? Math.round((margin / product.unit_price) * 100) : null;
  const markupPct = product.unit_cost > 0 ? Math.round((margin / product.unit_cost) * 100) : null;

  const expiryDays = product.expiry_date ? daysUntil(product.expiry_date) : null;
  const expiryTone = expiryDays === null ? null : expiryDays < 0 ? "red" : expiryDays <= 30 ? "amber" : null;
  const expiryHint =
    expiryDays === null
      ? "Not a perishable item."
      : expiryDays < 0
      ? `Expired ${plural(-expiryDays, "day")} ago`
      : expiryDays === 0
      ? "Expires today"
      : `In ${plural(expiryDays, "day")}`;

  const scale = Math.max(product.max_stock_level * 1.15, product.quantity, 1);
  const pct = (value) => `${Math.min(100, Math.max(0, (value / scale) * 100))}%`;

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Products", to: "/products" },
        { label: product.sku },
      ]}
      title={product.name}
      onClose={close}
      actions={
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => navigate(`/products/${product.id}/edit`)}
        >
          <Icon name="edit" /> Edit Product
        </button>
      }
    >

      {openAlerts.length > 0 && (
        <div className="product-alerts">
          {openAlerts.map((alert) => {
            const look = ALERT_TYPES[alert.alert_type] || { label: "Alert", icon: "warning", tone: "amber" };

            const current =
              alert.alert_type === "low_stock"
                ? { ...alert, quantity: Math.max(product.quantity - (product.expired_quantity || 0), 0) }
                : alert.alert_type === "overstock"
                  ? { ...alert, quantity: product.quantity }
                  : alert;
            return (
              <Link key={alert.id} to="/alerts" className={`product-alert tone-${look.tone}`}>
                <Icon name={look.icon} size={16} />
                <strong>{look.label}</strong>
                <span>{alertDetail(current)}</span>
                <Icon name="chevronRight" size={15} className="product-alert-chevron" />
              </Link>
            );
          })}
        </div>
      )}

      <section className="product-hero">
        <div className="product-hero-main">
          <Avatar name={product.name} src={product.image_url} size={96} />
          <div className="product-hero-text">
            <div className="product-chips">
              <span className="product-chip is-code">{product.sku}</span>
              <span className="product-chip">
                <Icon name="tag" size={13} /> {product.category_name}
              </span>
              <span className="product-chip">
                <Icon name="package" size={13} /> {product.location || "No location"}
              </span>
              {!product.is_active && <span className="product-chip is-muted">Inactive</span>}
            </div>
            <p className="product-description">
              {product.description || "No description has been added for this product."}
            </p>
            <p className="product-meta">
              Sold per {product.unit} · Added {formatDateOnly(product.created_at)}
            </p>
          </div>
        </div>

        <div className="product-hero-stock">
          <div className="product-stock-head">
            <span className="product-stock-label">On hand</span>
            <StockStatusBadge status={product.stock_status} />
          </div>
          <div className="product-stock-figure">
            <strong>{product.quantity}</strong>
            <span>{product.unit}</span>
          </div>
          {product.expired_quantity > 0 && (
            <p className="product-stock-expired">
              <Icon name="warning" size={14} /> {units(product.expired_quantity, product.unit)} expired, not for sale
            </p>
          )}

          <div
            className="stock-meter"
            role="img"
            aria-label={`${product.quantity} on hand, minimum ${product.min_stock_level}, maximum ${product.max_stock_level}`}
          >
            <div
              className={`stock-meter-fill status-${product.stock_status}`}
              style={{ width: pct(product.quantity) }}
            />
            <span className="stock-meter-tick" style={{ left: pct(product.min_stock_level) }} />
            {product.max_stock_level > 0 && (
              <span className="stock-meter-tick" style={{ left: pct(product.max_stock_level) }} />
            )}
          </div>
          <div className="stock-meter-legend">
            <span>Min {product.min_stock_level}</span>
            <span>Max {product.max_stock_level}</span>
          </div>

          <div className="product-stock-actions">
            <button type="button" className="btn btn-success" onClick={() => record("stock_in")}>
              <Icon name="stockIn" size={15} /> Stock In
            </button>
            <button type="button" className="btn btn-danger" onClick={() => record("stock_out")}>
              <Icon name="stockOut" size={15} /> Stock Out
            </button>
            <button
              type="button"
              className="btn btn-secondary product-stock-adjust"
              onClick={() => record("adjustment")}
              title="Adjust stock"
              aria-label="Adjust stock"
            >
              <Icon name="adjust" size={15} />
            </button>
          </div>
        </div>
      </section>

      <div className="product-tiles">
        <Tile
          icon="wallet"
          label="Stock Value"
          value={formatCurrency(product.quantity * product.unit_cost)}
          hint={`${product.quantity} × ${formatCurrency(product.unit_cost)} cost`}
        />
        <Tile
          icon="tag"
          label="Selling Price"
          value={formatCurrency(product.unit_price)}
          hint={`Cost ${formatCurrency(product.unit_cost)} per ${product.unit}`}
        />
        <Tile
          icon="trending"
          label="Margin"
          value={marginPct === null ? "—" : `${marginPct}%`}
          hint={`${formatCurrency(margin)} per ${product.unit}${markupPct === null ? "" : ` · ${markupPct}% mark-up`}`}
          tone={margin < 0 ? "red" : null}
        />
        <Tile
          icon="calendar"
          label="Earliest Expiry"
          value={product.expiry_date ? formatDateOnly(product.expiry_date) : "—"}
          hint={product.batches.length > 1 ? `${expiryHint} · ${product.batches.length} batches` : expiryHint}
          tone={expiryTone}
        />
      </div>

      {prediction && <PredictionCard prediction={prediction} product={product} supplier={supplier} />}

      <section className="panel-card product-batches">
        <header className="panel-card-header">
          <div>
            <h2>Batches</h2>
            <p>
              {batchRows.length
                ? `${batchRows.length} ${batchRows.length === 1 ? "delivery" : "deliveries"} on the shelf, sold earliest expiry first.`
                : "No stock on the shelf."}
            </p>
          </div>
          {batchRows.length > 0 && (
            <div className="batch-summary">
              {batchCounts.expired > 0 && (
                <span className="batch-pill tone-red">{batchCounts.expired} expired</span>
              )}
              {batchCounts.soon > 0 && (
                <span className="batch-pill tone-amber">{batchCounts.soon} expiring within 30 days</span>
              )}
              {batchCounts.expired === 0 && batchCounts.soon === 0 && (
                <span className="batch-pill tone-green">All in date</span>
              )}
            </div>
          )}
        </header>

        {batchRows.length > 0 && (
          <div className="batch-table" role="table" aria-label="Batches">
            <div className="batch-table-head" role="row">
              <span role="columnheader">Quantity</span>
              <span role="columnheader">Manufactured</span>
              <span role="columnheader">Expires</span>
              <span role="columnheader">Received</span>
              <span role="columnheader">Reference</span>
              <span role="columnheader" className="batch-col-status">Status</span>
            </div>
            {(showAllBatches ? batchRows : batchRows.slice(0, BATCHES_SHOWN)).map((batch) => {
              const pill = batchPill(batch);
              return (
                <div
                  key={batch.batch_id}
                  role="row"
                  className={`batch-table-row ${batch.is_expired ? "is-expired" : ""}`.trim()}
                >
                  <span role="cell" data-label="Quantity" className="batch-cell-qty">
                    {units(batch.quantity, product.unit)}
                    {batch.batch_id === sellFirstId && <span className="batch-next">Sells first</span>}
                  </span>
                  <span role="cell" data-label="Manufactured" className={batch.manufacturing_date ? "" : "batch-cell-empty"}>
                    {batch.manufacturing_date ? formatDateOnly(batch.manufacturing_date) : "Not recorded"}
                  </span>
                  <span role="cell" data-label="Expires" className={batch.expiry_date ? "" : "batch-cell-empty"}>
                    {batch.expiry_date ? formatDateOnly(batch.expiry_date) : "No expiry"}
                  </span>
                  <span role="cell" data-label="Received">
                    {batch.received_at ? formatDateOnly(batch.received_at) : "—"}
                  </span>
                  <span role="cell" data-label="Reference" className="batch-cell-ref" title={batch.reference || undefined}>
                    {batch.reference || "—"}
                  </span>
                  <span role="cell" data-label="Status" className="batch-col-status">
                    <span className={`batch-pill ${pill.tone}`.trim()}>{pill.label}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {batchRows.length > BATCHES_SHOWN && (
          <button type="button" className="batch-toggle" onClick={() => setShowAllBatches((v) => !v)}>
            {showAllBatches ? "Show fewer" : `Show all ${batchRows.length} batches`}
            <Icon name="chevronDown" size={14} className={showAllBatches ? "is-flipped" : ""} />
          </button>
        )}
      </section>

      <div className="product-columns">
        <div className="product-main">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Recent Activity</h2>
                <p>
                  {productMovements.length
                    ? `The latest ${history.length} of ${plural(productMovements.length, "movement")}.`
                    : "No stock has been recorded against this product yet."}
                </p>
              </div>
              {productMovements.length > 0 && (
                <Link to={`/movements?product_id=${product.id}`} className="panel-link">
                  View all <Icon name="chevronRight" size={14} />
                </Link>
              )}
            </header>

            {history.length === 0 ? (
              <div className="panel-empty">
                <Icon name="inbox" size={22} />
                <p>Deliveries, sales and corrections for this product will be listed here.</p>
                <button type="button" className="btn btn-secondary" onClick={() => record("stock_in")}>
                  <Icon name="stockIn" size={15} /> Record First Stock In
                </button>
              </div>
            ) : (
              <ol className="timeline">
                {history.map((m) => {
                  const look = MOVEMENT_LOOK[m.movement_type] || MOVEMENT_LOOK.adjustment;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="timeline-item"
                        onClick={() => navigate(`/movements/${m.id}`)}
                      >
                        <span className={`timeline-dot type-${m.movement_type}`}>
                          <Icon name={look.icon} size={15} />
                        </span>
                        <span className="timeline-body">
                          <span className="timeline-title">
                            {look.label}
                            <span className={m.quantity < 0 ? "qty-negative" : "qty-positive"}>
                              {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                            </span>
                          </span>
                          <span className="timeline-meta">
                            {[m.reference, m.reason].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className="timeline-side">
                          <span className="timeline-balance">
                            {m.quantity_before} → <strong>{m.quantity_after}</strong>
                          </span>
                          <span className="timeline-time" title={formatTimestamp(m.created_at)}>
                            {formatTimeAgo(m.created_at)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>

        <div className="product-side">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Supplier</h2>
                <p>Who restocks this product.</p>
              </div>
            </header>

            <div className="supplier-summary">
              <Avatar name={supplier?.name || product.supplier_name} src={supplier?.image_url} size={40} />
              <span className="cell-primary-text">
                <span className="cell-primary-name">{supplier?.name || product.supplier_name || "No supplier"}</span>
                {supplier?.contact_person && <span className="cell-primary-sub">{supplier.contact_person}</span>}
              </span>
            </div>

            {supplier && (
              <dl className="info-list">
                <div>
                  <dt>Lead time</dt>
                  <dd>{plural(supplier.lead_time_days, "day")}</dd>
                </div>
                {supplier.phone && (
                  <div>
                    <dt>Phone</dt>
                    <dd>
                      <a href={`tel:${supplier.phone.replace(/\s/g, "")}`}>{supplier.phone}</a>
                    </dd>
                  </div>
                )}
                {supplier.email && (
                  <div>
                    <dt>Email</dt>
                    <dd>
                      <SupplierEmailLink supplier={supplier} className="link-button">
                        {supplier.email}
                      </SupplierEmailLink>
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {otherSuppliers.length > 0 && (
              <>
                <h3 className="panel-subheading">Also Delivered By</h3>
                <ul className="also-suppliers">
                  {otherSuppliers.map((other) => (
                    <li key={other.id}>
                      <Avatar name={other.name} src={other.image_url} size={26} />
                      <span className="cell-primary-text">
                        <span className="cell-primary-name">{other.name}</span>
                        <span className="cell-primary-sub">
                          {other.deliveries === 1 ? "1 delivery" : `${other.deliveries} deliveries`} · last {formatDateOnly(other.last)}
                          {other.lastCost != null ? ` · ${formatCurrency(other.lastCost)} each` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <h3 className="panel-subheading">Alert Levels</h3>
            <dl className="info-list">
              <div>
                <dt>Low stock at</dt>
                <dd>
                  {units(product.min_stock_level, product.unit)} or fewer
                </dd>
              </div>
              <div>
                <dt>Overstock above</dt>
                <dd>
                  {product.max_stock_level > 0 ? units(product.max_stock_level, product.unit) : "No maximum"}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </FormPage>
  );
}
