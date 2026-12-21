import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { api } from "../api/client";
import { useInventory } from "../context/InventoryContext";
import { FormPage } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { StockStatusBadge } from "../components/Badge";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { ALERT_TYPES, MOVEMENT_FOR_ALERT, SEVERITY_LABEL, alertDetail } from "../utils/alerts";
import { formatDateOnly, formatTimeAgo, formatTimestamp } from "../utils/formatters";
import { units } from "../utils/prediction";

const MOVEMENT_LABEL = { stock_in: "Stock In", stock_out: "Stock Out", adjustment: "Adjustment" };

const HOW_TO_RESOLVE = {
  low_stock: (a) => `Record a Stock In that brings sellable stock above the minimum of ${a.threshold ?? 0}.`,
  overstock: (a) => `Record a Stock Out that brings stock down to the maximum of ${a.threshold ?? 0} or below.`,
  expiring_soon: () => "Sell or dispose of the batch before it expires. It resolves once that batch is no longer on the shelf.",
  expired: () => "Record an adjustment disposing of the expired batch. It resolves once no expired stock is held.",
};

function duration(from, to) {
  const minutes = Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000));
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return `${hours} hour${hours === 1 ? "" : "s"}${rest ? ` ${rest} min` : ""}`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return `${days} day${days === 1 ? "" : "s"}${restHours ? ` ${restHours} hour${restHours === 1 ? "" : "s"}` : ""}`;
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

export function AlertDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { alerts, products, movements, acknowledgeAlert } = useInventory();

  const listed = useMemo(() => alerts.find((a) => a.id === id), [alerts, id]);
  const [fetched, setFetched] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get(`/api/alerts/${id}`)
      .then((a) => !cancelled && setFetched(a))
      .catch((err) => !cancelled && !listed && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [id, listed?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const alert = fetched?.id === id && fetched.status === listed?.status ? fetched : listed || fetched;
  const product = useMemo(() => (alert ? products.find((p) => p.id === alert.product_id) : null), [alert, products]);
  const resolvingMovement = useMemo(
    () => (alert?.resolved_by?.movement_id ? movements.find((m) => m.id === alert.resolved_by.movement_id) : null),
    [alert, movements]
  );

  const becameExpired = useMemo(() => {
    if (!alert || alert.alert_type !== "expiring_soon" || alert.status !== "resolved" || alert.resolved_by?.movement_id) return null;
    const resolvedAt = new Date(alert.resolved_at).getTime();
    return (
      alerts.find(
        (a) =>
          a.product_id === alert.product_id &&
          a.alert_type === "expired" &&
          Math.abs(new Date(a.created_at).getTime() - resolvedAt) < 5 * 60 * 1000
      ) || null
    );
  }, [alert, alerts]);

  const close = () => navigate("/alerts");

  if (!alert) {
    return (
      <div className="page-container">
        {error ? <ErrorMessage message="That alert could not be found." onRetry={close} /> : <p className="panel-empty">Loading…</p>}
      </div>
    );
  }

  const type = ALERT_TYPES[alert.alert_type] || { label: alert.alert_type, icon: "bell" };
  const open = alert.status !== "resolved";
  const statusLabel =
    alert.status === "active" ? SEVERITY_LABEL[alert.severity] : alert.status === "resolved" ? "Resolved" : "Acknowledged";
  const statusClass = alert.status === "active" ? `badge-${alert.severity}` : `badge-${alert.status}`;
  const tone = alert.status === "resolved" ? "resolved" : alert.severity;
  const unit = product?.unit || "unit";
  const recordMovement = () =>
    navigate(`/movements/new?type=${MOVEMENT_FOR_ALERT[alert.alert_type] || "stock_in"}&product_id=${alert.product_id}`);

  const acknowledge = async () => {
    setBusy(true);
    setError(null);
    try {
      setFetched(await acknowledgeAlert(alert.id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    { key: "raised", label: "Raised", icon: "bell", when: alert.created_at, done: true },
    {
      key: "ack",
      label: "Acknowledged",
      icon: "check",
      when: alert.acknowledged_at,
      done: Boolean(alert.acknowledged_at),
      empty: open ? "Not yet" : "Not acknowledged",

      note: alert.reopened_at && alert.acknowledged_at && new Date(alert.reopened_at) > new Date(alert.acknowledged_at)
        ? `Got worse ${formatTimestamp(alert.reopened_at)}, back to active`
        : null,
    },
    { key: "resolved", label: "Resolved", icon: "checkCircle", when: alert.resolved_at, done: !open, empty: "Still open" },
  ];

  const cause = alert.resolved_by;
  const causeText = becameExpired
    ? "The batch reached its expiry date, so this became an Expired alert."
    : !cause
    ? "Cleared when the product was next checked."
    : cause.type === "movement"
    ? resolvingMovement
      ? `Resolved by ${resolvingMovement.movement_type === "adjustment" ? "an" : "a"} ${MOVEMENT_LABEL[resolvingMovement.movement_type].toLowerCase()}.`
      : "Resolved by a stock movement."
    : cause.type === "product_edit"
    ? "Resolved when the product's alert levels or details were changed."
    : cause.type === "product_retired"
    ? "Closed when the product was removed from the catalogue."
    : "Found cleared when the alerts were re-checked.";

  return (
    <FormPage
      breadcrumb={[{ label: "Real-Time Monitoring", to: "/alerts" }, { label: type.label }]}
      title={`${type.label} — ${alert.product_name}`}
      subtitle={
        open
          ? `Raised ${formatTimestamp(alert.created_at)} · open for ${duration(alert.created_at, new Date())}`
          : `Raised ${formatTimestamp(alert.created_at)} · resolved ${formatTimestamp(alert.resolved_at)}`
      }
      onClose={close}
      actions={
        <>
          {alert.status === "active" && (
            <button type="button" className="btn btn-secondary" onClick={acknowledge} disabled={busy}>
              <Icon name="check" /> {busy ? "Acknowledging…" : "Acknowledge"}
            </button>
          )}
          {open && (
            <button type="button" className="btn btn-primary" onClick={recordMovement}>
              <Icon name="movements" /> Record Movement
            </button>
          )}
        </>
      }
    >
      <ErrorDialog error={error} title="Could not acknowledge the alert" onClose={() => setError(null)} />

      <section className={`panel-card movement-hero alert-hero tone-${tone}`}>
        <div className="movement-hero-main">
          <span className={`movement-hero-icon alert-hero-icon tone-${tone}`}>
            <Icon name={open ? type.icon : "checkCircle"} size={22} />
          </span>
          <div className="movement-hero-text">
            <span className={`status-badge ${statusClass}`}>{statusLabel}</span>
            <span className="movement-hero-qty alert-hero-detail">
              {open ? alertDetail(alert) : (
                <>
                  <span className="alert-hero-before">Before it was resolved</span>
                  {alertDetail(alert)}
                </>
              )}
            </span>
            <p className="movement-hero-summary">{open ? alert.message : causeText}</p>
          </div>
        </div>

        <div className="movement-hero-stock alert-hero-side">
          <span className="product-stock-label">{open ? "Open for" : "Was open for"}</span>
          <strong className="alert-duration">{duration(alert.created_at, alert.resolved_at || new Date())}</strong>
          <span className="movement-bar-legend">
            {open
              ? alert.status === "acknowledged"
                ? `Acknowledged ${formatTimeAgo(alert.acknowledged_at).toLowerCase()}, still to fix`
                : "Nobody has acknowledged it yet"
              : `Resolved ${formatTimeAgo(alert.resolved_at).toLowerCase()}`}
          </span>
        </div>
      </section>

      <div className="product-tiles">
        <Figure icon={type.icon} label="Alert Type" value={type.label} hint={SEVERITY_LABEL[alert.severity] ? `Priority: ${SEVERITY_LABEL[alert.severity]}` : null} />
        <Figure
          icon="package"
          label={alert.alert_type === "overstock" ? "Held" : alert.alert_type.startsWith("expir") ? "Units Affected" : "Sellable"}
          value={alert.quantity != null ? units(alert.quantity, unit) : "—"}
          hint={open ? "At the latest check" : "When last checked before resolving"}
        />
        <Figure
          icon={alert.alert_type.startsWith("expir") ? "calendar" : "trending"}
          label={alert.alert_type.startsWith("expir") ? "Expiry Date" : alert.alert_type === "overstock" ? "Maximum" : "Minimum"}
          value={
            alert.alert_type.startsWith("expir")
              ? formatDateOnly(alert.expiry_date)
              : alert.threshold != null
              ? units(alert.threshold, unit)
              : "—"
          }
          hint={alert.alert_type.startsWith("expir") ? "Earliest affected batch" : "The level that raises it"}
        />
        <Figure icon="clock" label="Last Checked" value={formatTimestamp(alert.updated_at || alert.created_at)} hint={formatTimeAgo(alert.updated_at || alert.created_at)} />
      </div>

      <div className="product-columns movement-columns">
        <div className="product-main">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Timeline</h2>
                <p>From the moment the problem was found to the moment it was fixed.</p>
              </div>
            </header>
            <ol className="delivery-dates alert-timeline">
              {steps.map((step) => (
                <li key={step.key} className={step.done ? `is-done step-${step.key}` : "is-empty"}>
                  <span className="delivery-dot">
                    <Icon name={step.icon} size={14} />
                  </span>
                  <span className="delivery-label">{step.label}</span>
                  <span className="delivery-value">{step.done ? formatTimestamp(step.when) : step.empty}</span>
                  {step.done && step.key !== "raised" && (
                    <span className="alert-step-after">
                      after {duration(alert.created_at, step.when)}
                    </span>
                  )}
                  {step.note && <span className="alert-step-after is-warning">{step.note}</span>}
                </li>
              ))}
            </ol>
          </section>

          {open ? (
            <section className="panel-card">
              <header className="panel-card-header">
                <div>
                  <h2>How to Resolve It</h2>
                  <p>It resolves by itself once the stock no longer has this problem.</p>
                </div>
              </header>
              <div className="alert-resolve">
                <p>{(HOW_TO_RESOLVE[alert.alert_type] || (() => "Correct the stock or the product's alert levels."))(alert)}</p>
                <button type="button" className="btn btn-primary" onClick={recordMovement}>
                  <Icon name="movements" size={15} /> Record {MOVEMENT_LABEL[MOVEMENT_FOR_ALERT[alert.alert_type]] || "Movement"}
                </button>
              </div>
            </section>
          ) : (
            <section className="panel-card">
              <header className="panel-card-header">
                <div>
                  <h2>What Resolved It</h2>
                  <p>
                    {cause?.inferred
                      ? "Matched by time: this movement was recorded at the moment the alert was resolved."
                      : resolvingMovement
                      ? "The stock movement that fixed the problem."
                      : "What cleared this alert."}
                  </p>
                </div>
                {resolvingMovement && (
                  <Link to={`/movements/${resolvingMovement.id}`} className="panel-link">
                    Open <Icon name="chevronRight" size={14} />
                  </Link>
                )}
              </header>

              {becameExpired && (
                <Link to={`/alerts/${becameExpired.id}`} className="alert-next">
                  <Icon name="clock" size={15} /> See the Expired alert that followed <Icon name="chevronRight" size={14} />
                </Link>
              )}
              {becameExpired ? null : resolvingMovement ? (
                <button
                  type="button"
                  className="timeline-item alert-cause"
                  onClick={() => navigate(`/movements/${resolvingMovement.id}`)}
                >
                  <span className={`timeline-dot type-${resolvingMovement.movement_type}`}>
                    <Icon name={{ stock_in: "stockIn", stock_out: "stockOut", adjustment: "adjust" }[resolvingMovement.movement_type]} size={15} />
                  </span>
                  <span className="timeline-body">
                    <span className="timeline-title">
                      {MOVEMENT_LABEL[resolvingMovement.movement_type]}
                      <span className={resolvingMovement.quantity < 0 ? "qty-negative" : "qty-positive"}>
                        {resolvingMovement.quantity > 0 ? `+${resolvingMovement.quantity}` : resolvingMovement.quantity}
                      </span>
                    </span>
                    <span className="timeline-meta">
                      {[resolvingMovement.reference, resolvingMovement.reason].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="timeline-side">
                    <span className="timeline-balance">
                      {resolvingMovement.quantity_before} → <strong>{resolvingMovement.quantity_after}</strong>
                    </span>
                    <span className="timeline-time">{formatTimestamp(resolvingMovement.created_at)}</span>
                  </span>
                </button>
              ) : (
                <p className="movement-notes-empty">
                  <Icon name="info" size={15} /> {causeText}
                </p>
              )}
            </section>
          )}
        </div>

        <div className="product-side">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Product</h2>
                <p>{open ? "Where it stands now." : "Where it stands now, after the fix."}</p>
              </div>
              {product && (
                <Link to={`/products/${product.id}`} className="panel-link">
                  Open <Icon name="chevronRight" size={14} />
                </Link>
              )}
            </header>
            <div className="supplier-summary">
              <Avatar name={alert.product_name} src={product?.image_url} size={44} />
              <span className="cell-primary-text">
                <span className="cell-primary-name">{alert.product_name}</span>
                <span className="cell-primary-sub">{alert.product_sku}</span>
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
                  <dt>Minimum</dt>
                  <dd>{units(product.min_stock_level, product.unit)}</dd>
                </div>
                <div>
                  <dt>Maximum</dt>
                  <dd>{product.max_stock_level > 0 ? units(product.max_stock_level, product.unit) : "No maximum"}</dd>
                </div>
                <div>
                  <dt>Earliest expiry</dt>
                  <dd>{product.expiry_date ? formatDateOnly(product.expiry_date) : "—"}</dd>
                </div>
              </dl>
            ) : (
              <p className="movement-notes-empty">This product has since been removed from the catalogue.</p>
            )}
          </section>
        </div>
      </div>
    </FormPage>
  );
}
