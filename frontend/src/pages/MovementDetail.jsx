import { useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { FormPage } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { StockStatusBadge } from "../components/Badge";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { formatCurrency, formatTimestamp, formatTimeAgo, formatDateOnly } from "../utils/formatters";
import { units } from "../utils/prediction";

const LOOK = {
  stock_in: { label: "Stock In", icon: "stockIn" },
  stock_out: { label: "Stock Out", icon: "stockOut" },
  adjustment: { label: "Adjustment", icon: "adjust" },
};

const DAY = 24 * 60 * 60 * 1000;

function calendarDay(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function today() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function span(days) {
  const abs = Math.abs(days);
  if (abs >= 365) {
    const years = Math.floor(abs / 365);
    const months = Math.floor((abs % 365) / 30);
    return `${years} year${years === 1 ? "" : "s"}${months ? ` ${months} month${months === 1 ? "" : "s"}` : ""}`;
  }
  if (abs >= 60) return `${Math.floor(abs / 30)} months`;
  return `${abs} day${abs === 1 ? "" : "s"}`;
}

function Figure({ icon, label, value, hint }) {
  return (
    <div className="product-tile">
      <span className="product-tile-label">
        <Icon name={icon} size={15} /> {label}
      </span>
      <span className="product-tile-value">{value}</span>
      {hint && <span className="product-tile-hint">{hint}</span>}
    </div>
  );
}

function DeliveryDates({ movement }) {
  const made = calendarDay(movement.manufacturing_date);
  const received = new Date(movement.created_at);
  const expires = calendarDay(movement.expiry_date);
  const now = today();

  const start = made || new Date(received.getFullYear(), received.getMonth(), received.getDate());
  const life = expires ? Math.round((expires - start) / DAY) : null;
  const left = expires ? Math.round((expires - now) / DAY) : null;
  const used = life && life > 0 ? Math.min(100, Math.max(0, ((life - Math.max(left, 0)) / life) * 100)) : 0;
  const tone = left === null ? "" : left < 0 ? "tone-red" : left <= 30 ? "tone-amber" : "tone-green";

  const steps = [
    { key: "made", label: "Manufactured", value: made ? formatDateOnly(movement.manufacturing_date) : "Not recorded", empty: !made, icon: "package" },
    { key: "received", label: "Received", value: formatDateOnly(movement.created_at), icon: "stockIn" },
    { key: "expires", label: "Expires", value: expires ? formatDateOnly(movement.expiry_date) : "No expiry", empty: !expires, icon: "calendar" },
  ];

  return (
    <>
      <ol className="delivery-dates">
        {steps.map((step) => (
          <li key={step.key} className={step.empty ? "is-empty" : ""}>
            <span className="delivery-dot">
              <Icon name={step.icon} size={14} />
            </span>
            <span className="delivery-label">{step.label}</span>
            <span className="delivery-value">{step.value}</span>
          </li>
        ))}
      </ol>

      {expires && (
        <div className="shelf-life">
          <div className="shelf-life-head">
            <span>
              Shelf life {life > 0 ? span(life) : "—"}
              {made ? "" : " from receipt"}
            </span>
            <span className={`batch-pill ${tone}`}>
              {left < 0 ? `Expired ${span(left)} ago` : left === 0 ? "Expires today" : `${span(left)} left`}
            </span>
          </div>
          <div className="shelf-life-track" role="img" aria-label={`${Math.round(used)}% of shelf life used`}>
            <div className={`shelf-life-fill ${tone}`} style={{ width: `${used}%` }} />
          </div>
        </div>
      )}
    </>
  );
}

export function MovementDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { movements, products, suppliers } = useInventory();

  const movement = useMemo(() => movements.find((m) => m.id === id), [movements, id]);
  const product = useMemo(
    () => (movement ? products.find((p) => p.id === movement.product_id) : null),
    [movement, products]
  );
  const supplier = useMemo(
    () => (movement?.supplier_id ? suppliers.find((s) => s.id === movement.supplier_id) : null),
    [movement, suppliers]
  );

  const close = () => navigate("/movements");

  if (!movement) {
    return (
      <div className="page-container">
        <ErrorMessage message="That stock movement could not be found." onRetry={close} />
      </div>
    );
  }

  const look = LOOK[movement.movement_type] || LOOK.adjustment;
  const unit = product?.unit || "unit";
  const change = movement.quantity;
  const isIn = movement.movement_type === "stock_in";

  const scale = Math.max(movement.quantity_before, movement.quantity_after, product?.max_stock_level || 0, 1);
  const pct = (value) => `${Math.min(100, (value / scale) * 100)}%`;
  const low = Math.min(movement.quantity_before, movement.quantity_after);
  const high = Math.max(movement.quantity_before, movement.quantity_after);

  const value = isIn && movement.unit_cost != null
    ? { amount: Math.abs(change) * movement.unit_cost, hint: `${units(Math.abs(change), unit)} × ${formatCurrency(movement.unit_cost)}` }
    : product
    ? { amount: Math.abs(change) * (product.unit_cost || 0), hint: `At today's cost of ${formatCurrency(product.unit_cost || 0)}` }
    : null;

  const summary = isIn
    ? `Received${supplier ? ` from ${supplier.name}` : ""}${movement.reference ? ` on ${movement.reference}` : ""}.`
    : movement.movement_type === "stock_out"
    ? `Sold or dispatched${movement.reference ? ` on ${movement.reference}` : ""}.`
    : `Count ${change < 0 ? "reduced" : "increased"}${movement.reason ? `: ${movement.reason}` : "."}`;

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Stock Movements", to: "/movements" },
        { label: movement.reference || look.label },
      ]}
      title={`${look.label} — ${movement.product_name}`}
      subtitle={`Recorded ${formatTimestamp(movement.created_at)} · ${formatTimeAgo(movement.created_at).toLowerCase()}`}
      onClose={close}
      actions={
        <>
          {movement.delivery_order_id && (
            <button type="button" className="btn btn-secondary" onClick={() => navigate(`/movements/delivery-orders/${movement.delivery_order_id}`)}>
              <Icon name="truck" /> Open Delivery Order
            </button>
          )}
          {product && (
            <button type="button" className="btn btn-secondary" onClick={() => navigate(`/products/${product.id}`)}>
              <Icon name="package" /> Open Product
            </button>
          )}
        </>
      }
    >
      <section className={`panel-card movement-hero type-${movement.movement_type}`}>
        <div className="movement-hero-main">
          <span className={`movement-hero-icon type-${movement.movement_type}`}>
            <Icon name={look.icon} size={26} />
          </span>
          <div className="movement-hero-text">
            <span className={`movement-type-chip type-${movement.movement_type}`}>{look.label}</span>
            <span className={`movement-hero-qty ${change < 0 ? "qty-negative" : "qty-positive"}`}>
              {change > 0 ? "+" : ""}
              {units(change, unit)}
            </span>
            <p className="movement-hero-summary">{summary}</p>
          </div>
        </div>

        <div className="movement-hero-stock">
          <span className="product-stock-label">Stock level</span>
          <div className="movement-levels">
            <div>
              <span className="movement-level-label">Before</span>
              <strong className="movement-level-before">{movement.quantity_before}</strong>
            </div>
            <Icon name="chevronRight" size={20} className="movement-levels-arrow" />
            <div className="is-after">
              <span className="movement-level-label">After</span>
              <strong>{movement.quantity_after}</strong>
            </div>
          </div>
          <div className="movement-bar" role="img" aria-label={`From ${movement.quantity_before} to ${movement.quantity_after} ${unit}`}>
            <div className="movement-bar-base" style={{ width: pct(low) }} />
            <div
              className={`movement-bar-change ${change < 0 ? "is-down" : "is-up"}`}
              style={{ left: pct(low), width: `calc(${pct(high)} - ${pct(low)})` }}
            />
          </div>
          <span className="movement-bar-legend">
            {change < 0 ? "Removed" : "Added"} {units(Math.abs(change), unit)}
            {product?.max_stock_level > 0 ? ` · max ${product.max_stock_level}` : ""}
          </span>
        </div>
      </section>

      <div className="product-tiles is-three">
        <Figure icon="clock" label="Recorded At" value={formatTimestamp(movement.created_at)} hint={formatTimeAgo(movement.created_at)} />
        <Figure
          icon="tag"
          label="Reference"
          value={
            movement.delivery_order_id ? (
              <Link to={`/movements/delivery-orders/${movement.delivery_order_id}`}>{movement.reference}</Link>
            ) : (
              movement.reference || "—"
            )
          }
          hint={
            movement.delivery_order_id
              ? "One line of this delivery order"
              : movement.reference
              ? "Invoice, delivery order or adjustment number"
              : "No document number given"
          }
        />
        <Figure
          icon="wallet"
          label={isIn ? "Delivery Value" : "Value at Cost"}
          value={value ? formatCurrency(value.amount) : "—"}
          hint={value?.hint}
        />
      </div>

      <div className="product-columns movement-columns">
        <div className="product-main">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>{isIn ? "This Delivery" : "Batches Used"}</h2>
                <p>
                  {isIn
                    ? "Kept as a batch of its own, with the dates printed on the pack."
                    : movement.allocations?.length
                    ? "The stock this movement took, earliest expiry first."
                    : "No batch details were recorded for this movement."}
                </p>
              </div>
            </header>

            {isIn ? (
              <DeliveryDates movement={movement} />
            ) : (
              movement.allocations?.length > 0 && (
                <div className="batch-table" role="table" aria-label="Batches used">
                  <div className="batch-table-head movement-alloc-row" role="row">
                    <span role="columnheader">Quantity</span>
                    <span role="columnheader">From the batch expiring</span>
                    <span role="columnheader" className="batch-col-status">At the time</span>
                  </div>
                  {movement.allocations.map((allocation) => {
                    const expires = calendarDay(allocation.expiry_date);
                    const daysLeft = expires ? Math.round((expires - new Date(new Date(movement.created_at).toDateString())) / DAY) : null;
                    const tone = daysLeft === null ? "" : daysLeft < 0 ? "tone-red" : daysLeft <= 30 ? "tone-amber" : "tone-green";
                    return (
                      <div key={allocation.batch_id} className="batch-table-row movement-alloc-row" role="row">
                        <span role="cell" className="batch-cell-qty">{units(allocation.quantity, unit)}</span>
                        <span role="cell" className={expires ? "" : "batch-cell-empty"}>
                          {expires ? formatDateOnly(allocation.expiry_date) : "No expiry date"}
                        </span>
                        <span role="cell" className="batch-col-status">
                          <span className={`batch-pill ${tone}`}>
                            {daysLeft === null ? "No expiry" : daysLeft < 0 ? "Expired" : `${span(daysLeft)} left`}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </section>

          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Reason &amp; Notes</h2>
                <p>Why the stock changed, kept on the record so the figure can always be explained.</p>
              </div>
            </header>
            {movement.reason || movement.note ? (
              <div className="movement-notes">
                {movement.reason && (
                  <div className="movement-note is-reason">
                    <span className="movement-note-label">Reason</span>
                    <p>{movement.reason}</p>
                  </div>
                )}
                {movement.note && (
                  <div className="movement-note">
                    <span className="movement-note-label">Note</span>
                    <p>{movement.note}</p>
                  </div>
                )}
              </div>
            ) : (
              <p className="movement-notes-empty">
                <Icon name="info" size={15} />
                {movement.movement_type === "adjustment" ? "No reason was recorded." : "No reason or notes were added."}
              </p>
            )}
          </section>
        </div>

        <div className="product-side">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Product</h2>
                <p>The item this movement applied to.</p>
              </div>
              {product && (
                <Link to={`/products/${product.id}`} className="panel-link">
                  Open <Icon name="chevronRight" size={14} />
                </Link>
              )}
            </header>
            <div className="supplier-summary">
              <Avatar name={movement.product_name} src={product?.image_url} size={44} />
              <span className="cell-primary-text">
                <span className="cell-primary-name">{movement.product_name}</span>
                <span className="cell-primary-sub">{movement.product_sku}</span>
              </span>
            </div>
            {product ? (
              <dl className="info-list">
                <div>
                  <dt>Stock now</dt>
                  <dd className="movement-stock-now">
                    {units(product.quantity, product.unit)} <StockStatusBadge status={product.stock_status} />
                  </dd>
                </div>
                <div>
                  <dt>Category</dt>
                  <dd>{product.category_name || "—"}</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>{product.location || "—"}</dd>
                </div>
                <div>
                  <dt>Selling price</dt>
                  <dd>{formatCurrency(product.unit_price)}</dd>
                </div>
              </dl>
            ) : (
              <p className="movement-notes-empty">This product has since been removed from the catalogue.</p>
            )}
          </section>

          {isIn && (
            <section className="panel-card">
              <header className="panel-card-header">
                <div>
                  <h2>Supplier</h2>
                  <p>Who delivered this stock.</p>
                </div>
              </header>
              <div className="supplier-summary">
                <Avatar name={supplier?.name || "?"} src={supplier?.image_url} size={44} />
                <span className="cell-primary-text">
                  <span className="cell-primary-name">{supplier?.name || "No supplier recorded"}</span>
                  {supplier?.contact_person && <span className="cell-primary-sub">{supplier.contact_person}</span>}
                </span>
              </div>
              <dl className="info-list">
                <div>
                  <dt>Unit cost</dt>
                  <dd>{movement.unit_cost != null ? formatCurrency(movement.unit_cost) : "—"}</dd>
                </div>
                <div>
                  <dt>Lead time</dt>
                  <dd>{supplier ? `${supplier.lead_time_days} day${supplier.lead_time_days === 1 ? "" : "s"}` : "—"}</dd>
                </div>
                {supplier?.phone && (
                  <div>
                    <dt>Phone</dt>
                    <dd>
                      <a href={`tel:${supplier.phone.replace(/\s/g, "")}`}>{supplier.phone}</a>
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}
        </div>
      </div>
    </FormPage>
  );
}
