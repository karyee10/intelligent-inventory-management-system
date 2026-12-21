import { useEffect, useRef, useState } from "react";
import { useInventory } from "../context/InventoryContext";
import { Icon } from "./Icon";

const FORMATS = [
  { key: "excel", label: "Excel workbook", hint: ".xlsx, for working with the data" },
  { key: "pdf", label: "PDF report", hint: ".pdf, for printing and sharing" },
];

const PAGE = "M4 0h14l10 10v20a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z";
const FOLD = "M18 0v6a4 4 0 0 0 4 4h6z";

function FileIcon({ kind }) {
  const excel = kind === "excel";
  return (
    <svg width="27" height="33" viewBox="0 0 28 34" aria-hidden="true">
      <path d={PAGE} fill={excel ? "#1d7044" : "#d93025"} />
      <path d={FOLD} fill="#ffffff" fillOpacity="0.4" />
      {excel ? (
        <g fill="none" stroke="#ffffff" strokeWidth="1.6">
          <rect x="6" y="15" width="16" height="13" rx="1.5" />
          <path d="M6 19.5h16M6 23.8h16M12.5 15v13" />
        </g>
      ) : (
        <text x="14" y="27.5" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="800" fontFamily="inherit" letterSpacing="0.3">
          PDF
        </text>
      )}
    </svg>
  );
}

export function ExportMenu({ count, selected = false, build, onError }) {
  const { shop } = useInventory();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null);
  const wrapperRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!wrapperRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const run = async (format) => {
    setOpen(false);
    setBusy(format);
    try {
      const { exportExcel, exportPdf } = await import("../utils/exportData");
      const options = { ...build(), shop, now: new Date() };
      await (format === "excel" ? exportExcel(options) : exportPdf(options));
    } catch (err) {
      onError?.(`The ${format === "excel" ? "Excel" : "PDF"} file could not be created: ${err.message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="export-menu" ref={wrapperRef}>
      <button
        type="button"
        className="btn btn-outline"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={count === 0 || busy !== null}
        title={count === 0 ? "There is nothing in the list to export" : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="download" />
        {busy ? "Preparing…" : `Export${selected ? " Selected" : ""} (${count})`}
        <Icon name="chevronDown" size={14} />
      </button>

      {open && (
        <div className="export-menu-panel" role="menu">
          {FORMATS.map((format) => (
            <button key={format.key} type="button" role="menuitem" className="export-menu-item" onClick={() => run(format.key)}>
              <span className="export-menu-file">
                <FileIcon kind={format.key} />
              </span>
              <span className="export-menu-text">
                <span className="export-menu-label">{format.label}</span>
                <span className="export-menu-hint">{format.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
