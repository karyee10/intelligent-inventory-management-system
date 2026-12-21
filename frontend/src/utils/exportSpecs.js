import { ALERT_TYPES, SEVERITY_LABEL, alertDetail, latestEvent } from "./alerts";
import { predictionCell } from "./prediction";

const STOCK_STATUS = { out: "Out of Stock", low: "Low Stock", normal: "Normal", over: "Overstock" };
const STOCK_TONE = { out: "critical", low: "warning", over: "warning", normal: "good" };
const MOVEMENT_TYPE = { stock_in: "Stock In", stock_out: "Stock Out", adjustment: "Adjustment" };
const MOVEMENT_TONE = { stock_in: "good", stock_out: "critical" };

function humanise(value) {
  if (!value) return "";
  const text = String(value).replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function scopeNote({ selected, filtered }) {
  if (selected) return "Selected rows only";
  if (filtered) return "Filtered list";
  return "All records";
}

export function productsExport(rows, { predictionFor = {}, scope } = {}) {
  const prediction = (p) => {
    const cell = predictionCell(predictionFor[p.id], p);
    return cell.label === "…" ? "" : [cell.label, cell.detail].filter(Boolean).join(": ");
  };

  return {
    title: "Products",
    subtitle: scope,
    filename: "products",
    rows,
    columns: [
      { header: "SKU", type: "text", value: (p) => p.sku },
      { header: "Product", type: "text", value: (p) => p.name },
      { header: "Category", type: "text", value: (p) => p.category_name },
      { header: "Supplier", type: "text", value: (p) => p.supplier_name },
      { header: "Stock", type: "integer", value: (p) => p.quantity },
      { pdf: false, header: "Unit", type: "text", value: (p) => p.unit },
      { header: "Expired", type: "integer", value: (p) => p.expired_quantity || 0, tone: (p) => (p.expired_quantity ? "critical" : null) },
      { pdf: false, header: "Min", type: "integer", value: (p) => p.min_stock_level },
      { pdf: false, header: "Max", type: "integer", value: (p) => (p.max_stock_level ? p.max_stock_level : null) },
      { header: "Status", type: "text", value: (p) => STOCK_STATUS[p.stock_status] || humanise(p.stock_status), tone: (p) => STOCK_TONE[p.stock_status] },
      { pdf: false, header: "Unit Cost", type: "money", value: (p) => p.unit_cost },
      { header: "Selling Price", type: "money", value: (p) => p.unit_price },
      { header: "Stock Value", type: "money", value: (p) => (p.quantity || 0) * (p.unit_cost || 0) },
      { header: "Next Expiry", type: "date", value: (p) => p.expiry_date },
      { pdf: false, header: "Location", type: "text", value: (p) => p.location },
      {
        header: "Stock Prediction",
        type: "text",
        value: prediction,
        tone: (p) => {
          const tone = predictionCell(predictionFor[p.id], p).tone;
          return tone === "muted" ? null : tone;
        },
      },
    ],
  };
}

export function movementsExport(rows, { scope } = {}) {
  return {
    title: "Stock Movements",
    subtitle: scope,
    filename: "stock_movements",
    rows,
    columns: [
      { header: "Date & Time", type: "datetime", value: (m) => m.created_at },
      { header: "SKU", type: "text", value: (m) => m.product_sku },
      { header: "Product", type: "text", value: (m) => m.product_name },
      { header: "Type", type: "text", value: (m) => MOVEMENT_TYPE[m.movement_type] || humanise(m.movement_type), tone: (m) => MOVEMENT_TONE[m.movement_type] },
      { header: "Change", type: "integer", value: (m) => m.quantity },
      { pdf: false, header: "Before", type: "integer", value: (m) => m.quantity_before },
      { header: "After", type: "integer", value: (m) => m.quantity_after },
      { header: "Unit Cost", type: "money", value: (m) => m.unit_cost },
      { pdf: false, header: "Manufacturing Date", type: "date", value: (m) => m.manufacturing_date },
      { pdf: false, header: "Batch Expiry", type: "date", value: (m) => m.expiry_date },
      { header: "Reference", type: "text", value: (m) => m.reference },
      { header: "Reason", type: "text", value: (m) => humanise(m.reason) },
      { pdf: false, header: "Note", type: "text", value: (m) => m.note },
    ],
  };
}

export function suppliersExport(rows, { scope } = {}) {
  return {
    title: "Suppliers",
    subtitle: scope,
    filename: "suppliers",
    rows,
    columns: [
      { header: "Supplier", type: "text", value: (s) => s.name },
      { header: "Contact Person", type: "text", value: (s) => s.contact_person },
      { header: "Status", type: "text", value: (s) => (s.is_active ? "Active" : "Inactive"), tone: (s) => (s.is_active ? "good" : null) },
      { header: "Email", type: "text", value: (s) => s.email },
      { header: "Phone", type: "text", value: (s) => s.phone },
      { header: "Lead Time (days)", type: "integer", value: (s) => s.lead_time_days },
      { header: "Products", type: "integer", value: (s) => s.product_count ?? 0 },
      { header: "Address", type: "text", value: (s) => s.address },
      { header: "Notes", type: "text", value: (s) => s.notes },
    ],
  };
}

export function categoriesExport(rows, { productCount = () => 0, scope } = {}) {
  return {
    title: "Categories",
    subtitle: scope,
    filename: "categories",
    rows,
    columns: [
      { header: "Category", type: "text", value: (c) => c.name },
      { header: "Description", type: "text", value: (c) => c.description },
      { header: "Products", type: "integer", value: (c) => productCount(c) },
      { header: "Date Created", type: "datetime", value: (c) => c.created_at },
    ],
  };
}

export function alertsExport(rows, { scope } = {}) {
  return {
    title: "Alerts",
    subtitle: scope,
    filename: "alerts",
    rows,

    columns: [
      { header: "Alert Type", type: "text", value: (a) => ALERT_TYPES[a.alert_type]?.label || humanise(a.alert_type) },
      { header: "Product", type: "text", value: (a) => a.product_name },
      { header: "SKU", type: "text", value: (a) => a.product_sku },
      {
        header: "Status",
        type: "text",
        value: (a) =>
          a.status === "active" ? SEVERITY_LABEL[a.severity] || humanise(a.severity) : a.status === "resolved" ? "Resolved" : "Acknowledged",
        tone: (a) =>
          a.status === "resolved" ? "good" : a.status !== "active" ? null : a.severity === "critical" ? "critical" : a.severity === "warning" ? "warning" : null,
      },
      { header: "Detail", type: "text", value: (a) => alertDetail(a) },
      { header: "Last Update", type: "datetime", value: (a) => latestEvent(a).at },
      { header: "Update", type: "text", value: (a) => latestEvent(a).label },
      { pdf: false, header: "Raised", type: "datetime", value: (a) => a.created_at },
    ],
  };
}

const ORDER_STATUS = { received: "Received", incomplete: "Incomplete", receiving: "Receiving" };

export function deliveryOrdersExport(rows, { scope } = {}) {
  return {
    title: "Delivery Orders",
    subtitle: scope,
    filename: "delivery_orders",
    rows,
    columns: [
      { header: "DO Number", type: "text", value: (o) => o.do_number },
      { header: "Supplier", type: "text", value: (o) => o.supplier_name },
      { header: "Delivery Date", type: "date", value: (o) => o.delivery_date },
      { header: "Products", type: "integer", value: (o) => o.line_count },
      { header: "Units", type: "integer", value: (o) => o.total_quantity },
      { header: "Total Cost", type: "money", value: (o) => o.total_cost },
      { header: "Status", type: "text", value: (o) => ORDER_STATUS[o.status] || humanise(o.status), tone: (o) => (o.status === "received" ? "good" : "warning") },
      { pdf: false, header: "Recorded At", type: "datetime", value: (o) => o.created_at },
      { pdf: false, header: "Notes", type: "text", value: (o) => o.note },
    ],
    totals: {
      Products: rows.reduce((sum, o) => sum + o.line_count, 0),
      Units: rows.reduce((sum, o) => sum + o.total_quantity, 0),
      "Total Cost": rows.reduce((sum, o) => sum + o.total_cost, 0),
    },
  };
}

export function receivedItemsExport(lines, { scope } = {}) {
  return {
    title: "Goods Received",
    subtitle: scope,
    filename: "goods_received",
    rows: lines,
    columns: [
      { header: "Delivery Date", type: "date", value: (l) => l.order.delivery_date },
      { header: "DO Number", type: "text", value: (l) => l.order.do_number },
      { header: "Supplier", type: "text", value: (l) => l.order.supplier_name },
      { header: "SKU", type: "text", value: (l) => l.product_sku },
      { header: "Product", type: "text", value: (l) => l.product_name },
      { header: "Quantity", type: "integer", value: (l) => l.quantity },
      { pdf: false, header: "Unit", type: "text", value: (l) => l.unit },
      { header: "Unit Cost", type: "money", value: (l) => l.unit_cost },
      { header: "Amount", type: "money", value: (l) => l.line_total },
      { pdf: false, header: "Manufacturing Date", type: "date", value: (l) => l.manufacturing_date },
      { header: "Expiry Date", type: "date", value: (l) => l.expiry_date },
    ],
    totals: {
      Quantity: lines.reduce((sum, l) => sum + l.quantity, 0),
      Amount: lines.reduce((sum, l) => sum + (l.line_total || 0), 0),
    },
  };
}

export function deliveryOrderExport(order) {
  return {
    title: `Goods Received Note · ${order.do_number}`,
    filename: `GRN_${order.do_number.replace(/[^A-Za-z0-9-]+/g, "_")}`,
    orientation: "portrait",
    rows: order.items,
    details: [
      ["DO Number", order.do_number],
      ["Supplier", order.supplier_name],
      ["Delivery Date", order.delivery_date, "date"],
      ["Recorded At", order.created_at, "datetime"],
      ["Status", ORDER_STATUS[order.status] || humanise(order.status)],
      ...(order.note ? [["Notes", order.note]] : []),
    ],
    columns: [
      { header: "No", type: "integer", value: (l) => l.line },
      { header: "SKU", type: "text", value: (l) => l.product_sku },
      { header: "Product", type: "text", value: (l) => l.product_name },
      { header: "Quantity", type: "integer", value: (l) => l.quantity },
      { pdf: false, header: "Unit", type: "text", value: (l) => l.unit },
      { header: "Unit Cost", type: "money", value: (l) => l.unit_cost },
      { header: "Amount", type: "money", value: (l) => l.line_total },
      { pdf: false, header: "Manufacturing Date", type: "date", value: (l) => l.manufacturing_date },
      { header: "Expiry", type: "date", value: (l) => l.expiry_date },
      { pdf: false, header: "Stock Before", type: "integer", value: (l) => l.quantity_before },
      { pdf: false, header: "Stock After", type: "integer", value: (l) => l.quantity_after },
      { header: "Received", type: "text", value: (l) => (l.received ? "Yes" : "No"), tone: (l) => (l.received ? "good" : "critical") },
    ],
    totals: { Quantity: order.total_quantity, Amount: order.total_cost },
  };
}
