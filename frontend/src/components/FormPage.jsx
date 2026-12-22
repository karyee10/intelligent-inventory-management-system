import { Link } from "react-router-dom";
import { Icon } from "./Icon";

export function FormPage({ breadcrumb, title, subtitle, onSave, onClose, saving, actions, saveLabel = "Save", children }) {
  const editable = typeof onSave === "function";
  return (
    <div className="page-container form-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        {breadcrumb.map((crumb, index) => {
          const last = index === breadcrumb.length - 1;
          return (
            <span key={`${crumb.label}-${index}`} className="breadcrumb-item">
              {crumb.to && !last ? (
                <Link to={crumb.to}>{crumb.label}</Link>
              ) : (
                <span aria-current={last ? "page" : undefined}>{crumb.label}</span>
              )}
              {!last && <span className="breadcrumb-sep">/</span>}
            </span>
          );
        })}
      </nav>

      <div className="page-header form-page-header">
        <div>
          <h1 className="page-title">{title}</h1>
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
        </div>

        <div className="page-actions">
          {actions}

          {editable && (
            <button type="submit" form="record-form" className="btn btn-primary" disabled={saving}>
              <Icon name="check" /> {saving ? "Saving…" : saveLabel}
            </button>
          )}

          {onClose && (
            <button type="button" className="btn btn-cancel" onClick={onClose}>
              <Icon name="close" /> Close
            </button>
          )}
        </div>
      </div>

      {editable ? (
        <form id="record-form" onSubmit={onSave} noValidate>
          {children}
        </form>
      ) : (
        <div>{children}</div>
      )}
    </div>
  );
}

export function FormSection({ title, description, children }) {
  return (
    <section className="form-section">
      <header className="form-section-header">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="form-section-body">{children}</div>
    </section>
  );
}

export function FormField({ label, htmlFor, required, error, hint, children, span }) {
  return (
    <div className={`form-field ${span ? `span-${span}` : ""}`.trim()}>
      <label htmlFor={htmlFor}>
        {label} {required && <span className="text-required">*</span>}
      </label>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}
