import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { SortHeader } from "../components/SortHeader";
import { ExportMenu } from "../components/ExportMenu";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { FilterPanel } from "../components/FilterPanel";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { RowMenu } from "../components/RowMenu";
import { Icon } from "../components/Icon";
import { Avatar } from "../components/Avatar";
import { MovementTabs } from "../components/MovementTabs";
import { formatCurrency, formatDateOnly } from "../utils/formatters";
import { deliveryOrdersExport, receivedItemsExport, scopeNote } from "../utils/exportSpecs";
import { matchesSearch } from "../utils/search";

const PAGE = 500;

const ORDER_SORTS = {
  number: (o) => o.do_number,
  supplier: (o) => o.supplier_name,
  date: (o) => `${o.delivery_date}|${o.created_at}`,
  products: (o) => o.line_count,
  units: (o) => o.total_quantity,
  total: (o) => o.total_cost,
};

const LINE_SORTS = {
  date: (l) => `${l.order.delivery_date}|${l.order.created_at}`,
  number: (l) => l.order.do_number,
  product: (l) => l.product_name,
  supplier: (l) => l.order.supplier_name,
  quantity: (l) => l.quantity,
  amount: (l) => l.line_total || 0,
  expiry: (l) => l.expiry_date || "9999",
};

export function OrderStatusBadge({ status }) {
  const look = {
    received: ["Received", "badge-normal"],
    incomplete: ["Incomplete", "badge-low"],
    receiving: ["Receiving", "badge-info"],
  }[status] || [status, "badge-neutral"];
  return <span className={`status-badge ${look[1]}`}>{look[0]}</span>;
}

export function DeliveryOrders() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { suppliers, products } = useInventory();

  const [orders, setOrders] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [error, setError] = useState(null);
  const [view, setView] = useState(searchParams.get("view") === "products" ? "products" : "orders");

  const defaults = { search: "", supplier_id: "", date_from: "", date_to: "" };
  const initialFilters = [...searchParams.keys()].some((key) => key in defaults)
    ? {
        search: searchParams.get("search") || "",
        supplier_id: searchParams.get("supplier_id") || "",
        date_from: searchParams.get("date_from") || "",
        date_to: searchParams.get("date_to") || "",
      }
    : recallFilters("deliveryOrders", defaults);
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const [successMsg] = useState(location.state?.success || "");

  const load = async () => {
    setLoadError(null);
    try {
      const first = await api.get(`/api/delivery-orders?page_size=${PAGE}&page=1`);
      const pages = Math.ceil(first.total / PAGE);
      const rest = await Promise.all(
        Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => api.get(`/api/delivery-orders?page_size=${PAGE}&page=${i + 2}`))
      );
      setOrders([first, ...rest].flatMap((p) => p.items));
    } catch (err) {
      setLoadError(err.message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const params = (filters, nextView) =>
    Object.fromEntries(Object.entries({ ...filters, view: nextView === "products" ? "products" : "" }).filter(([, v]) => v));

  const applyFilters = () => {
    setApplied(draft);
    rememberFilters("deliveryOrders", draft);
    setSelectedIds(new Set());
    setSearchParams(params(draft, view), { replace: true });
  };
  const resetFilters = () => {
    const cleared = { ...defaults };
    setDraft(cleared);
    setApplied(cleared);
    rememberFilters("deliveryOrders", cleared);
    setSelectedIds(new Set());
    setSearchParams(params(cleared, view), { replace: true });
  };
  const switchView = (next) => {
    setView(next);
    setSelectedIds(new Set());
    setSearchParams(params(applied, next), { replace: true });
  };
  const activeFilterCount = Object.values(applied).filter(Boolean).length;

  const filteredOrders = useMemo(
    () =>
      (orders || []).filter((o) => {
        if (applied.supplier_id && o.supplier_id !== applied.supplier_id) return false;
        const day = o.delivery_date.slice(0, 10);
        if (applied.date_from && day < applied.date_from) return false;
        if (applied.date_to && day > applied.date_to) return false;
        const fields = [o.do_number, o.supplier_name, o.note, ...o.items.flatMap((l) => [l.product_name, l.product_sku])];
        if (!matchesSearch(applied.search, fields)) return false;
        return true;
      }),
    [orders, applied]
  );

  const filteredLines = useMemo(
    () =>
      filteredOrders.flatMap((order) =>
        order.items
          .filter(
            (l) =>
              l.received &&
              matchesSearch(applied.search, [order.do_number, order.supplier_name, l.product_name, l.product_sku])
          )
          .map((l) => ({ ...l, id: `${order.id}:${l.line}`, order }))
      ),
    [filteredOrders, applied.search]
  );

  const orderSort = useSort(filteredOrders, ORDER_SORTS, "date", "desc");
  const lineSort = useSort(filteredLines, LINE_SORTS, "date", "desc");
  const current = view === "orders" ? orderSort : lineSort;
  const rows = view === "orders" ? filteredOrders : filteredLines;
  const paged = usePagination(current.sorted, 10);

  const selectedRows = rows.filter((r) => selectedIds.has(r.id));
  const toggleRow = (id) =>
    setSelectedIds((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const buildExport = () => {
    const chosen = selectedRows.length ? current.sorted.filter((r) => selectedIds.has(r.id)) : current.sorted;
    const scopeParts = [scopeNote({ selected: selectedRows.length > 0, filtered: activeFilterCount > 0 })];
    if (applied.supplier_id) scopeParts.push(suppliers.find((s) => s.id === applied.supplier_id)?.name);
    if (applied.date_from || applied.date_to) {
      scopeParts.push(
        `${applied.date_from ? formatDateOnly(applied.date_from) : "start"} to ${applied.date_to ? formatDateOnly(applied.date_to) : "today"}`
      );
    }
    const scope = scopeParts.filter(Boolean).join(" · ");
    return view === "orders" ? deliveryOrdersExport(chosen, { scope }) : receivedItemsExport(chosen, { scope });
  };

  const imageOf = useMemo(
    () => ({
      supplier: Object.fromEntries(suppliers.map((s) => [s.id, s.image_url])),
      product: Object.fromEntries(products.map((p) => [p.id, p.image_url])),
    }),
    [suppliers, products]
  );

  const header = (
    <tr>
      <th className="select-col">
        <SelectCheckbox
          label="Select all"
          checked={rows.length > 0 && selectedRows.length === rows.length}
          indeterminate={selectedRows.length > 0}
          onChange={(checked) => setSelectedIds(checked ? new Set(rows.map((r) => r.id)) : new Set())}
        />
      </th>
      <SortHeader field="date" sort={current.sort} onSort={current.toggle}>
        Delivered
      </SortHeader>
      {view === "orders" ? (
        <>
          <SortHeader field="number" sort={current.sort} onSort={current.toggle}>
            Delivery Order
          </SortHeader>
          <SortHeader field="products" sort={current.sort} onSort={current.toggle}>
            Products
          </SortHeader>
          <SortHeader field="units" sort={current.sort} onSort={current.toggle} className="text-right">
            Units
          </SortHeader>
          <SortHeader field="total" sort={current.sort} onSort={current.toggle} className="text-right">
            Total Cost
          </SortHeader>
        </>
      ) : (
        <>
          <SortHeader field="product" sort={current.sort} onSort={current.toggle}>
            Product
          </SortHeader>
          <SortHeader field="number" sort={current.sort} onSort={current.toggle}>
            Delivery Order
          </SortHeader>
          <SortHeader field="quantity" sort={current.sort} onSort={current.toggle} className="text-right">
            Quantity
          </SortHeader>
          <SortHeader field="amount" sort={current.sort} onSort={current.toggle} className="text-right">
            Amount
          </SortHeader>
          <SortHeader field="expiry" sort={current.sort} onSort={current.toggle}>
            Expiry
          </SortHeader>
        </>
      )}
      <th className="actions-col" aria-label="Actions" />
    </tr>
  );

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Stock Movements & Transaction Log</h1>
          <p className="page-subtitle">Delivery notes received, each with every product on it</p>
        </div>
        <div className="page-actions">
          <ExportMenu count={selectedRows.length || rows.length} selected={selectedRows.length > 0} build={buildExport} onError={setError} />
          <button type="button" className="btn btn-success" onClick={() => navigate("/movements/delivery-orders/new")}>
            <Icon name="truck" /> Receive Delivery Order
          </button>
        </div>
      </div>

      <MovementTabs />

      {successMsg && (
        <div className="alert-banner-success">
          <Icon name="checkCircle" /> {successMsg}
        </div>
      )}
      <ErrorDialog error={error} title="Could not create the file" onClose={() => setError(null)} />

      <FilterPanel
        values={draft}
        onChange={(name, value) => setDraft((d) => ({ ...d, [name]: value }))}
        onSearch={applyFilters}
        onReset={resetFilters}
        activeCount={activeFilterCount}
        fields={[
          { name: "search", label: "Search", type: "text", placeholder: "DO number, product or SKU" },
          {
            name: "supplier_id",
            label: "Supplier",
            type: "select",
            options: [{ value: "", label: "All Suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.is_active === false ? `${s.name} (inactive)` : s.name }))],
          },
          { name: "date_from", label: "Delivered From", type: "date" },
          { name: "date_to", label: "Delivered To", type: "date" },
        ]}
      />

      <div className="table-card">
        {loadError ? (
          <ErrorMessage title="Could not load delivery orders" message={loadError} onRetry={load} />
        ) : orders === null ? (
          <LoadingSpinner message="Loading delivery orders…" />
        ) : (
          <>
            <div className="table-toolbar do-toolbar">
              <div className="range-toggle" role="tablist" aria-label="View">
                {[
                  ["orders", "By Order"],
                  ["products", "By Product"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={view === key}
                    className={`range-option ${view === key ? "is-active" : ""}`.trim()}
                    onClick={() => switchView(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <PageSizeSelect pageSize={paged.pageSize} onPageSizeChange={paged.setPageSize} />
            </div>

            {rows.length === 0 ? (
              <EmptyState
                title={orders.length ? "No delivery orders match" : "No delivery orders yet"}
                message={
                  orders.length
                    ? "Nothing matches the filters."
                    : "Receive a delivery note with many products at once, typed in or read from the PDF or photo."
                }
                actionLabel={orders.length ? "Clear Filters" : "Receive Delivery Order"}
                onAction={orders.length ? resetFilters : () => navigate("/movements/delivery-orders/new")}
              />
            ) : (
              <>
                <div className="table-responsive">
                  <table className={`data-table do-table do-table-${view}`}>
                    <thead>{header}</thead>
                    <tbody>
                      {paged.pageItems.map((row) => {
                        const order = view === "orders" ? row : row.order;
                        return (
                          <tr
                            key={row.id}
                            className={`is-clickable ${selectedIds.has(row.id) ? "is-selected" : ""}`.trim()}
                            onClick={() => navigate(`/movements/delivery-orders/${order.id}`)}
                          >
                            <td className="select-col" onClick={(event) => event.stopPropagation()}>
                              <SelectCheckbox label={`Select ${order.do_number}`} checked={selectedIds.has(row.id)} onChange={() => toggleRow(row.id)} />
                            </td>
                            <td>
                              <DateBlock iso={order.delivery_date} />
                            </td>
                            {view === "orders" ? (
                              <>
                                <td>
                                  <span className="do-order-cell">
                                    <Avatar name={order.supplier_name} src={imageOf.supplier[order.supplier_id]} size={34} />
                                    <span className="cell-primary-text">
                                      <span className="do-number-line">
                                        <span className="do-number">{order.do_number}</span>
                                        {order.has_document && (
                                          <span className="do-doc-mark" title={`Delivery note saved: ${order.document_name || "file"}`}>
                                            <Icon name="fileText" size={13} />
                                          </span>
                                        )}

                                        {order.status !== "received" && <OrderStatusBadge status={order.status} />}
                                      </span>
                                      <span className="cell-primary-sub">{order.supplier_name}</span>
                                    </span>
                                  </span>
                                </td>
                                <td>
                                  <ProductList items={order.items} images={imageOf.product} />
                                </td>
                                <td className="text-right do-figure">{order.total_quantity.toLocaleString("en-MY")}</td>
                                <td className="text-right do-figure">
                                  <strong>{formatCurrency(order.total_cost)}</strong>
                                </td>
                              </>
                            ) : (
                              <>
                                <td>
                                  <span className="do-order-cell">
                                    <Avatar name={row.product_name} src={imageOf.product[row.product_id]} size={34} />
                                    <span className="cell-primary-text">
                                      <span className="cell-primary-name">{row.product_name}</span>
                                      <span className="cell-primary-sub">{row.product_sku}</span>
                                    </span>
                                  </span>
                                </td>
                                <td>
                                  <span className="cell-primary-text">
                                    <span className="do-number">{order.do_number}</span>
                                    <span className="cell-primary-sub">{order.supplier_name}</span>
                                  </span>
                                </td>
                                <td className="text-right do-figure">
                                  <strong>+{row.quantity.toLocaleString("en-MY")}</strong> <span className="cell-muted">{row.unit}</span>
                                </td>
                                <td className="text-right">
                                  <span className="cell-primary-text do-right">
                                    <strong className="do-figure">{row.line_total != null ? formatCurrency(row.line_total) : "—"}</strong>
                                    {row.unit_cost != null && <span className="cell-primary-sub">@ {formatCurrency(row.unit_cost)}</span>}
                                  </span>
                                </td>
                                <td>
                                  <ExpiryPill iso={row.expiry_date} />
                                </td>
                              </>
                            )}
                            <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                              <RowMenu
                                items={[
                                  { label: "View delivery order", icon: "eye", onClick: () => navigate(`/movements/delivery-orders/${order.id}`) },
                                  ...(view === "products"
                                    ? [{ label: "Open product", icon: "package", onClick: () => navigate(`/products/${row.product_id}`) }]
                                    : []),
                                ]}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={paged.page}
                  pageSize={paged.pageSize}
                  total={paged.total}
                  onPageChange={paged.setPage}
                  noun={view === "orders" ? "delivery orders" : "product lines"}
                />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function calendarDay(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function daysFromToday(iso) {
  const now = new Date();
  return Math.round((calendarDay(iso) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
}

function DateBlock({ iso }) {
  const day = calendarDay(iso);
  const days = -daysFromToday(iso);
  const words =
    days === 0 ? "Today" : days === 1 ? "Yesterday" : days > 1 && days < 7 ? day.toLocaleDateString("en-GB", { weekday: "long" }) : null;
  return (
    <span className="cell-primary-text do-date">
      <span className="cell-primary-name">
        {day.getDate()} {MONTHS[day.getMonth()]} {day.getFullYear()}
      </span>
      <span className={`cell-primary-sub ${days === 0 ? "do-date-today" : ""}`.trim()}>
        {days === 0 && <span className="do-date-dot" aria-hidden="true" />}
        {words || (days < 60 ? `${days} days ago` : days < 365 ? `${Math.round(days / 30)} months ago` : `${Math.floor(days / 365)} year${days < 730 ? "" : "s"} ago`)}
      </span>
    </span>
  );
}

function ProductList({ items, images }) {
  const products = [...new Map(items.map((l) => [l.product_id, l])).values()];
  const [first, second] = products;
  const rest = products.length - 1;
  return (
    <span className="do-products" title={products.map((p) => p.product_name).join("\n")}>
      {products.length === 1 ? (
        <Avatar name={first.product_name} src={images[first.product_id]} size={30} />
      ) : (
        <span className="do-count" aria-label={`${products.length} products`}>
          <Icon name="package" size={13} />
          {products.length}
        </span>
      )}
      <span className="cell-primary-text">
        <span className="cell-primary-name">{first?.product_name}</span>
        <span className="cell-primary-sub">
          {rest === 0 ? (items.length > 1 ? `${items.length} lines` : "1 product") : rest === 1 ? `and ${second.product_name}` : `and ${rest} more products`}
        </span>
      </span>
    </span>
  );
}

export function ExpiryPill({ iso }) {
  if (!iso) return <span className="cell-muted">No expiry</span>;
  const left = daysFromToday(iso);
  const tone = left < 0 ? "tone-red" : left <= 30 ? "tone-amber" : "tone-green";
  return (
    <span className="cell-primary-text">
      <span>{formatDateOnly(iso)}</span>
      <span className={`batch-pill ${tone} do-expiry-pill`}>
        {left < 0 ? "Expired" : left === 0 ? "Today" : left < 60 ? `${left} days left` : `${Math.round(left / 30)} months left`}
      </span>
    </span>
  );
}
