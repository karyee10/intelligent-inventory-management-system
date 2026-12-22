import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const resolveRef = useRef(null);

  const focusOnMount = useCallback((node) => {
    if (node) node.focus();
  }, []);

  const confirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        resolveRef.current = resolve;
        setRequest({
          title: "Are you sure?",
          message: "",
          confirmLabel: "Confirm",
          cancelLabel: "Cancel",
          danger: false,
          ...options,
        });
      }),
    []
  );

  const settle = useCallback((result) => {
    resolveRef.current?.(result);
    resolveRef.current = null;
    setRequest(null);
  }, []);

  useEffect(() => {
    if (!request) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") settle(false);

      if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) settle(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [request, settle]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}

      {request &&
        createPortal(
          <div className="confirm-overlay" onMouseDown={() => settle(false)}>
            <div
              className="confirm-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="confirm-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className={`confirm-icon ${request.danger ? "is-danger" : ""}`.trim()}>
                <Icon name={request.icon || (request.danger ? "trash" : "warning")} size={20} />
              </div>

              <h2 id="confirm-title" className="confirm-title">
                {request.title}
              </h2>

              {request.message && <p className="confirm-message">{request.message}</p>}

              <div className="confirm-actions">
                <button type="button" className="btn btn-cancel" onClick={() => settle(false)}>
                  {request.cancelLabel}
                </button>
                <button
                  ref={focusOnMount}
                  type="button"
                  className={`btn ${request.danger ? "btn-danger-solid" : "btn-primary"}`}
                  onClick={() => settle(true)}
                >
                  {request.confirmLabel}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) throw new Error("useConfirm must be used within a ConfirmProvider");
  return context;
}
