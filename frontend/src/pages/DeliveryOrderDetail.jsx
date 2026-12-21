import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import { api } from "../api/client";
import { useInventory } from "../context/InventoryContext";
import { FormPage } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { Avatar } from "../components/Avatar";
import { ExportMenu } from "../components/ExportMenu";
import { Icon } from "../components/Icon";
import { formatCurrency, formatDateOnly, formatTimestamp, formatTimeAgo } from "../utils/formatters";
import { deliveryOrderExport } from "../utils/exportSpecs";
import { units } from "../utils/prediction";
import { ExpiryPill, OrderStatusBadge } from "./DeliveryOrders";

async function openDocument(order, onError) {
  const tab = window.open("", "_blank");
  try {
    const file = await api.blob(`/api/delivery-orders/${order.id}/document`);
    const url = URL.createObjectURL(file);
    if (tab) {
      tab.location.href = url;
    } else {
      const link = document.createElement("a");
      link.href = url;
      link.download = order.document_name || "delivery-note";
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    tab?.close();
    onError(err.message);
  }
}

export function DeliveryOrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { suppliers, products, finishDeliveryOrder } = useInventory();

  const [order, setOrder] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [error, setError] = useState(null);
  const [finishing, setFinishing] = useState(false);
  const [success, setSuccess] = useState(location.state?.success || "");

  useEffect(() => {
    let cancelled = false;
    setOrder(null);
    api
      .get(`/api/delivery-orders/${id}`)
      .then((found) => !cancelled && setOrder(found))
      .catch((err) => !cancelled && setLoadError(err.message));
    if (location.state?.success) navigate(location.pathname, { replace: true, state: null });
    return () => {
      cancelled = true;
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => navigate("/movements/delivery-orders");

  if (loadError) {
    return (
      <div className="page-container">
        <ErrorMessage message={loadError} onRetry={close} />
      </div>
    );
  }
  if (!order) {
    return (
      <div className="page-container">
        <LoadingSpinner message="Loading delivery order…" />
      </div>
    );
  }

  const supplier = suppliers.find((s) => s.id === order.supplier_id);
  const notReceived = order.items.filter((l) => !l.received);
  const soonest = order.items.map((l) => l.expiry_date).filter(Boolean).sort()[0];

  const finish = async () => {
    setFinishing(true);
    setError(null);
    try {
      const updated = await finishDeliveryOrder(order.id);
      setOrder(updated);
      setSuccess(updated.status === "received" ? "Every line is now in stock." : "");
      if (updated.status !== "received") setError({ title: "Some lines were not received", message: "Some lines still could not be received. Each one says why." });
    } catch (err) {
      setError({ title: "Could not finish receiving", message: err.message });
    } finally {
      setFinishing(false);
    }
  };

  return (
    <FormPage
      breadcrumb={[{ label: "Inventory" }, { label: "Stock Movements", to: "/movements" }, { label: "Delivery Orders", to: "/movements/delivery-orders" }, { label: order.do_number }]}
      title={order.do_number}
      subtitle={`Delivery order from ${order.supplier_name} · received ${formatTimeAgo(order.created_at).toLowerCase()}`}
      onClose={close}
      actions={
        <>
          {order.has_document && (
            <button type="button" className="btn btn-secondary" onClick={() => openDocument(order, setError)}>
              <Icon name="fileText" /> View Delivery Note
            </button>
          )}
          <ExportMenu
            count={order.items.length}
            build={() => deliveryOrderExport(order)}
            onError={setError}
          />
        </>
      }
    >
      {success && (
        <div className="alert-banner-success">
          <Icon name="checkCircle" /> {success}
        </div>
      )}
      <ErrorDialog error={error} title="Could not create the file" onClose={() => setError(null)} />

      {notReceived.length > 0 && (
        <div className="do-incomplete">
          <Icon name="warning" size={18} />
          <div>
            <strong>
              {notReceived.length} of {order.items.length} line{order.items.length === 1 ? " was" : "s were"} not received.
            </strong>
            <span>The rest of the order is in stock. Each line below says why; fix the cause, then receive the rest.</span>
          </div>
          <button type="button" className="btn btn-primary btn-sm" disabled={finishing} onClick={finish}>
            <Icon name="stockIn" size={15} /> {finishing ? "Receiving…" : "Receive Remaining Lines"}
          </button>
        </div>
      )}

      <section className="panel-card do-sheet">
        <div className="do-sheet-top">
          <div className="do-sheet-id">
            <span className="do-sheet-icon">
              <Icon name="truck" size={24} />
            </span>
            <span className="do-sheet-title">
              <span className="do-sheet-eyebrow">Delivery Order</span>
              <span className="do-sheet-number">{order.do_number}</span>
              <OrderStatusBadge status={order.status} />
            </span>
          </div>

          <dl className="do-sheet-facts">
            <div>
              <dt>Supplier</dt>
              <dd className="do-sheet-supplier">
                <Avatar name={order.supplier_name} src={supplier?.image_url} size={22} /> {order.supplier_name}
              </dd>
            </div>
            <div>
              <dt>Delivered</dt>
              <dd>{formatDateOnly(order.delivery_date)}</dd>
            </div>
            <div>
              <dt>Recorded</dt>
              <dd>{formatTimestamp(order.created_at)}</dd>
            </div>
          </dl>
        </div>

        <div className="do-sheet-figures">
          <div>
            <span>Products</span>
            <strong>{order.line_count}</strong>
          </div>
          <div>
            <span>Units</span>
            <strong>{order.total_quantity.toLocaleString("en-MY")}</strong>
          </div>
          <div>
            <span>Total cost</span>
            <strong>{formatCurrency(order.total_cost)}</strong>
          </div>
          <div>
            <span>Soonest expiry</span>
            <strong>{soonest ? formatDateOnly(soonest) : "None"}</strong>
          </div>
        </div>

        {order.note && (
          <p className="do-sheet-note">
            <Icon name="info" size={14} /> {order.note}
          </p>
        )}
      </section>

      <section className="panel-card do-products-panel">
            <header className="panel-card-header">
              <div>
                <h2>Products Received</h2>
                <p>Each line was received as its own stock-in and batch. Click a line to open its movement.</p>
              </div>
            </header>

            <div className="table-responsive">
              <table className="data-table do-detail-table">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>Product</th>
                    <th className="text-right">Quantity</th>
                    <th className="text-right">Amount</th>
                    <th>Expiry</th>
                    <th>Stock</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((line) => {
                    const product = products.find((p) => p.id === line.product_id);
                    return (
                      <tr
                        key={line.line}
                        className={line.movement_id ? "is-clickable" : "do-line-failed"}
                        onClick={() => line.movement_id && navigate(`/movements/${line.movement_id}`)}
                      >
                        <td>
                          <span className="do-line-no">{line.line}</span>
                        </td>
                        <td>
                          <span className="supplier-summary do-line-product">
                            <Avatar name={line.product_name} src={product?.image_url} size={32} />
                            <span className="cell-primary-text">
                              <span className="cell-primary-name">{line.product_name}</span>
                              <span className="cell-primary-sub">{line.product_sku}</span>
                            </span>
                          </span>
                        </td>
                        <td className="text-right">
                          <strong>+{line.quantity.toLocaleString("en-MY")}</strong> <span className="cell-muted">{units(line.quantity, line.unit).split(" ").slice(1).join(" ")}</span>
                        </td>
                        <td className="text-right">
                          <span className="cell-primary-text do-right">
                            <span>{line.line_total != null ? formatCurrency(line.line_total) : "—"}</span>
                            {line.unit_cost != null && <span className="cell-primary-sub">@ {formatCurrency(line.unit_cost)}</span>}
                          </span>
                        </td>
                        <td>
                          <span className="cell-primary-text">
                            <ExpiryPill iso={line.expiry_date} />
                            {line.manufacturing_date && <span className="cell-primary-sub">Made {formatDateOnly(line.manufacturing_date)}</span>}
                          </span>
                        </td>
                        <td>
                          {line.received ? (
                            <span className="do-stock-change">
                              {line.quantity_before}
                              <Icon name="chevronRight" size={13} />
                              <strong>{line.quantity_after}</strong>
                            </span>
                          ) : (
                            <span className="do-line-error">
                              <span className="batch-pill tone-red">Not received</span>
                              {line.error && <span>{line.error}</span>}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td />
                    <td>Total</td>
                    <td className="text-right">{order.total_quantity.toLocaleString("en-MY")}</td>
                    <td className="text-right">{formatCurrency(order.total_cost)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
      </section>

      <div className="do-side-row">
          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Supplier</h2>
                <p>Who to call about this delivery.</p>
              </div>
              {supplier && (
                <Link to={`/suppliers/${supplier.id}/edit`} className="panel-link">
                  Open <Icon name="chevronRight" size={14} />
                </Link>
              )}
            </header>
            <div className="supplier-summary">
              <Avatar name={order.supplier_name} src={supplier?.image_url} size={44} />
              <span className="cell-primary-text">
                <span className="cell-primary-name">{order.supplier_name}</span>
                {supplier?.contact_person && <span className="cell-primary-sub">{supplier.contact_person}</span>}
              </span>
            </div>
            <dl className="info-list">
              <div>
                <dt>Phone</dt>
                <dd>{supplier?.phone ? <a href={`tel:${supplier.phone.replace(/\s/g, "")}`}>{supplier.phone}</a> : "—"}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{supplier?.email || "—"}</dd>
              </div>
              <div>
                <dt>Lead time</dt>
                <dd>{supplier ? `${supplier.lead_time_days} day${supplier.lead_time_days === 1 ? "" : "s"}` : "—"}</dd>
              </div>
            </dl>
          </section>

          <section className="panel-card">
            <header className="panel-card-header">
              <div>
                <h2>Delivery Note</h2>
                <p>The document this order was checked against.</p>
              </div>
            </header>
            {order.has_document ? (
              <button type="button" className="do-document" onClick={() => openDocument(order, setError)}>
                <span className="do-document-icon">
                  <Icon name="fileText" size={20} />
                </span>
                <span className="cell-primary-text">
                  <span className="cell-primary-name">{order.document_name}</span>
                  <span className="cell-primary-sub">Read with AI · open to view</span>
                </span>
              </button>
            ) : (
              <p className="movement-notes-empty">
                <Icon name="info" size={15} /> Entered by hand; no file was saved.
              </p>
            )}
          </section>
      </div>
    </FormPage>
  );
}
