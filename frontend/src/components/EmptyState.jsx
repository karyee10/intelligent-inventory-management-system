import { Icon } from "./Icon";

export function EmptyState({
  title = "No records found",
  message = "There are currently no items matching your criteria.",
  actionLabel = null,
  onAction = null
}) {
  return (
    <div className="empty-state-card">
      <div className="empty-icon"><Icon name="package" /></div>
      <h3 className="empty-title">{title}</h3>
      <p className="empty-description">{message}</p>
      {actionLabel && onAction && (
        <button type="button" className="btn btn-primary btn-sm" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
