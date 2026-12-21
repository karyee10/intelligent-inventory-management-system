export function StockStatusBadge({ status }) {
  const config = {
    out: { label: "Out of Stock", className: "badge-out" },
    low: { label: "Low Stock", className: "badge-low" },
    normal: { label: "Normal", className: "badge-normal" },
    over: { label: "Overstock", className: "badge-over" }
  };

  const current = config[status] || { label: status || "Unknown", className: "badge-neutral" };

  return <span className={`status-badge ${current.className}`}>{current.label}</span>;
}

export function MovementTypeBadge({ type }) {
  const config = {
    stock_in: { label: "Stock In", className: "badge-in" },
    stock_out: { label: "Stock Out", className: "badge-out" },
    adjustment: { label: "Adjustment", className: "badge-adj" }
  };

  const current = config[type] || { label: type, className: "badge-neutral" };

  return <span className={`status-badge ${current.className}`}>{current.label}</span>;
}
