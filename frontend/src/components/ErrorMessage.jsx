import { Icon } from "./Icon";

export function ErrorMessage({
  title = "Failed to load data",
  message = "An error occurred while communicating with the system.",
  onRetry = null,
  children
}) {
  return (
    <div className="error-state-card" role="alert">
      <div className="error-icon"><Icon name="warning" /></div>
      <div className="error-content">
        <h4 className="error-title">{title}</h4>
        {message && <p className="error-text">{message}</p>}
        {children}
        {onRetry && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            <Icon name="refresh" /> Try Again
          </button>
        )}
      </div>
    </div>
  );
}
