import { useCallback, useEffect } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

export function ErrorDialog({ error, title = "Something went wrong", onClose }) {
  const focusOnMount = useCallback((node) => {
    if (node) node.focus();
  }, []);

  useEffect(() => {
    if (!error) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [error, onClose]);

  if (!error) return null;
  const shown = typeof error === "string" ? { title, message: error } : error;

  return createPortal(
    <div className="confirm-overlay" onMouseDown={onClose}>
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="error-dialog-title"
        aria-describedby="error-dialog-message"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="confirm-icon is-danger">
          <Icon name="warning" size={20} />
        </div>

        <h2 id="error-dialog-title" className="confirm-title">
          {shown.title}
        </h2>

        <p id="error-dialog-message" className="confirm-message">
          {shown.message}
        </p>

        <div className="confirm-actions">
          <button ref={focusOnMount} type="button" className="btn btn-primary" onClick={onClose}>
            OK
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
