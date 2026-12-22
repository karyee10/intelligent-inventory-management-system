export const ALERT_TYPES = {
  low_stock:     { label: "Low Stock",     icon: "warning",  tone: "amber" },
  overstock:     { label: "Overstock",     icon: "trending", tone: "blue" },
  expiring_soon: { label: "Expiring Soon", icon: "clock",    tone: "amber" },
  expired:       { label: "Expired",       icon: "clock",    tone: "red" },
};

export const OUT_OF_STOCK = { label: "Out of Stock", icon: "warning", tone: "red" };

export const ALERT_KINDS = {
  low_stock: ALERT_TYPES.low_stock,
  out_of_stock: OUT_OF_STOCK,
  overstock: ALERT_TYPES.overstock,
  expiring_soon: ALERT_TYPES.expiring_soon,
  expired: ALERT_TYPES.expired,
};

export function alertKind(alert) {
  return alert.alert_type === "low_stock" && alert.quantity === 0 ? "out_of_stock" : alert.alert_type;
}

export function alertLook(alert) {
  return ALERT_KINDS[alertKind(alert)] || { label: alert.alert_type, icon: "bell", tone: "amber" };
}

export const MOVEMENT_FOR_ALERT = {
  low_stock: "stock_in",
  overstock: "stock_out",
  expiring_soon: "stock_out",
  expired: "adjustment",
};

export function latestEvent(alert) {
  if (alert.status === "resolved" && alert.resolved_at) return { label: "Resolved", at: alert.resolved_at };
  if (alert.status === "active" && alert.reopened_at) return { label: "Got worse", at: alert.reopened_at };
  if (alert.status === "acknowledged" && alert.acknowledged_at) return { label: "Acknowledged", at: alert.acknowledged_at };
  return { label: "Raised", at: alert.created_at };
}

export const SEVERITY_LABEL = {
  critical: "Emergency",
  warning: "Needs Action",
  info: "Monitoring",
};

export function alertDetail(alert) {
  switch (alert.alert_type) {
    case "low_stock":
      return `${alert.quantity} left, minimum ${alert.threshold}`;
    case "overstock":
      return `${alert.quantity} held, maximum ${alert.threshold}`;
    case "expiring_soon":
      if (alert.days_to_expiry === 0) return "Expires today";
      return `Expires in ${alert.days_to_expiry} day${alert.days_to_expiry === 1 ? "" : "s"}`;
    case "expired": {
      const days = Math.abs(alert.days_to_expiry ?? 0);
      return `Expired ${days} day${days === 1 ? "" : "s"} ago`;
    }
    default:
      return alert.message;
  }
}
