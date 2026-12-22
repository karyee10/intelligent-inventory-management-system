import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api/client";

import { useInventory } from "../context/InventoryContext";
import { useConfirm } from "../components/ConfirmDialog";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { Select } from "../components/Select";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { revealFormErrors } from "../utils/revealFormErrors";
import { Icon } from "../components/Icon";
import { formatCurrency } from "../utils/formatters";
import { ACCEPTED_FILES, FILE_KINDS, fileProblem, scanFile, suppliedBefore } from "../utils/deliveryScan";
import { QuickAddProduct, QuickAddSupplier } from "../components/DeliveryQuickAdd";
import { units } from "../utils/prediction";

let nextKey = 1;
const blankLine = (overrides = {}) => ({
  key: nextKey++,
  product_id: "",
  quantity: "",
  unit_cost: "",
  manufacturing_date: "",
  expiry_date: "",
  scanned: null,
  ...overrides,
});

const localToday = () => new Date().toLocaleDateString("en-CA");

const HEADER_PROBLEMS = [
  ["already received", "do_number"],
  ["took that number", "do_number"],
  ["do number", "do_number"],
  ["delivery date", "delivery_date"],
  ["active supplier", "supplier_id"],
  ["that supplier does not exist", "supplier_id"],
];
const asDate = (value) => (value ? `${value}T00:00:00` : null);

const MATCH_LOOK = {
  exact: { label: "Matched by code", tone: "tone-green", icon: "checkCircle" },
  likely: { label: "Check this match", tone: "tone-amber", icon: "warning" },
  none: { label: "Not in your products", tone: "tone-red", icon: "warning" },
  chosen: { label: "Chosen by you", tone: "tone-green", icon: "checkCircle" },
};

function linesFromScan(result, productById) {
  return result.items.map((item) => {
    const product = item.product_id ? productById[item.product_id] : null;
    const cost = item.unit_cost ?? product?.unit_cost;
    return blankLine({
      product_id: product ? product.id : "",
      quantity: item.quantity ? String(item.quantity) : "",
      unit_cost: cost != null ? String(cost) : "",
      manufacturing_date: item.manufacturing_date || "",
      expiry_date: item.expiry_date || "",
      scanned: { ...item, match: product ? item.match : "none" },
    });
  });
}

function scanSummary(result, fileName, previewUrl) {
  return {
    status: "done",
    fileName,
    previewUrl,
    documentId: result.document_id,
    supplierName: result.supplier_name,
    lineCount: result.items.length,
    counts: result.items.reduce((acc, item) => ({ ...acc, [item.match]: (acc[item.match] || 0) + 1 }), {}),
    warnings: result.warnings,
  };
}

export function DeliveryOrderForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { products, suppliers, movements, receiveDeliveryOrder } = useInventory();
  const confirm = useConfirm();
  const location = useLocation();
  const todayIso = localToday();

  const handedOver = location.state?.scan || null;

  const [header, setHeader] = useState(() => ({
    do_number: handedOver?.result.do_number || "",
    supplier_id:
      handedOver?.result.supplier_id ||
      (suppliers.some((s) => s.id === searchParams.get("supplier_id")) ? searchParams.get("supplier_id") : ""),
    delivery_date:
      handedOver?.result.delivery_date && handedOver.result.delivery_date <= todayIso ? handedOver.result.delivery_date : todayIso,
    note: "",
  }));
  const [lines, setLines] = useState(() => {
    if (!handedOver?.result.items.length) return [blankLine()];
    return linesFromScan(handedOver.result, Object.fromEntries(products.map((p) => [p.id, p])));
  });
  const [errors, setErrors] = useState({ header: {}, lines: {} });
  const [error, setError] = useState(null);
  const [popup, setPopup] = useState(null);
  const [saving, setSaving] = useState(false);

  const [adding, setAdding] = useState(null);

  const [scan, setScan] = useState(() =>
    handedOver ? { ...scanSummary(handedOver.result, handedOver.fileName, null), fromChat: true } : { status: "idle" }
  );

  const [nextNumber, setNextNumber] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api
      .get("/api/delivery-orders/next-number")
      .then(({ do_number }) => {
        if (cancelled) return;
        setNextNumber(do_number);
        setHeader((h) => (h.do_number ? h : { ...h, do_number }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const usingNextNumber = Boolean(nextNumber) && header.do_number.trim() === nextNumber;

  useEffect(() => {
    if (handedOver) navigate(location.pathname, { replace: true, state: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [dragging, setDragging] = useState(false);
  const allowLeave = useLeaveGuard(
    Boolean(
      scan.status === "done" ||
        (header.do_number.trim() && header.do_number.trim() !== nextNumber) ||
        header.note.trim() ||
        lines.some((line) => line.product_id || line.quantity !== "" || line.unit_cost !== "")
    )
  );
  const fileInput = useRef(null);

  const productById = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const supplier = suppliers.find((s) => s.id === header.supplier_id) || null;

  const toOption = (p) => ({ value: p.id, label: `${p.sku} — ${p.name}` });
  const productChoices = useMemo(() => {
    const byName = [...products].sort((a, b) => a.name.localeCompare(b.name));
    if (!header.supplier_id) return { options: byName.map(toOption), more: [] };
    const fromSupplier = byName.filter((p) => suppliedBefore(p, header.supplier_id, movements));
    const others = byName.filter((p) => !fromSupplier.includes(p));
    return { options: fromSupplier.map(toOption), more: others.map(toOption) };
  }, [products, movements, header.supplier_id]);

  const setHeaderField = (field) => (event) => {
    const value = event?.target ? event.target.value : event;
    setHeader((h) => ({ ...h, [field]: value }));
    setErrors((e) => ({ ...e, header: { ...e.header, [field]: undefined } }));
    setError(null);
  };

  const updateLine = (key, changes) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...changes } : line)));
    setErrors((e) => {
      if (!e.lines[key]) return e;
      const cleared = { ...e.lines[key] };
      Object.keys(changes).forEach((field) => delete cleared[field]);
      if ("expiry_date" in changes) delete cleared.manufacturing_date;
      return { ...e, lines: { ...e.lines, [key]: cleared } };
    });
    setError(null);
  };

  const chooseProduct = (key, productId) => {
    const product = productById[productId];
    const line = lines.find((l) => l.key === key);

    if (!header.supplier_id && product?.supplier_id) {
      const known = suppliers.find((s) => s.id === product.supplier_id && s.is_active !== false);
      if (known) setHeaderField("supplier_id")(known.id);
    }

    const cost = line?.scanned?.unit_cost ?? product?.unit_cost;
    updateLine(key, {
      product_id: productId,
      unit_cost: cost != null ? String(cost) : "",

      ...(line?.scanned ? { scanned: { ...line.scanned, match: "chosen" } } : {}),
    });
  };

  const addLine = () => setLines((current) => [...current, blankLine()]);
  const removeLine = (key) =>
    setLines((current) => (current.length === 1 ? [blankLine()] : current.filter((line) => line.key !== key)));

  const filled = lines.filter((line) => line.product_id || line.quantity);
  const totalUnits = lines.reduce((sum, line) => sum + (parseInt(line.quantity, 10) > 0 ? parseInt(line.quantity, 10) : 0), 0);
  const totalCost = lines.reduce((sum, line) => {
    const qty = parseInt(line.quantity, 10);
    const cost = parseFloat(line.unit_cost);
    return sum + (qty > 0 && cost >= 0 ? qty * cost : 0);
  }, 0);

  const linesByProduct = useMemo(() => {
    const map = {};
    lines.forEach((line, index) => {
      if (line.product_id) (map[line.product_id] ||= []).push(index + 1);
    });
    return map;
  }, [lines]);

  const readNote = async (file) => {
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) {
      setScan({ status: "error", fileName: file.name, message: problem });
      return;
    }

    const hasWork = lines.some((line) => line.product_id || line.quantity);
    if (hasWork) {
      const ok = await confirm({
        title: "Replace the lines you have entered?",
        message: "The products read from the delivery note will replace the lines already on this page.",
        confirmLabel: "Replace lines",
      });
      if (!ok) return;
    }

    if (scan.previewUrl) URL.revokeObjectURL(scan.previewUrl);
    const previewUrl = URL.createObjectURL(file);
    setScan({ status: "reading", fileName: file.name, previewUrl });
    setError(null);

    try {
      const result = await scanFile(file);
      setHeader((h) => ({
        ...h,
        do_number: result.do_number || h.do_number,
        supplier_id: result.supplier_id || h.supplier_id,
        delivery_date: result.delivery_date && result.delivery_date <= todayIso ? result.delivery_date : h.delivery_date,
      }));
      setErrors({ header: {}, lines: {} });
      const read = linesFromScan(result, productById);
      setLines(read.length ? read : [blankLine()]);
      setScan(scanSummary(result, file.name, previewUrl));
    } catch (err) {
      setScan({ status: "error", fileName: file.name, previewUrl, message: err.message });
    }
  };

  const clearScan = () => {
    if (scan.previewUrl) URL.revokeObjectURL(scan.previewUrl);
    setScan({ status: "idle" });
  };

  const validate = () => {
    const headerErrors = {};
    const lineErrors = {};

    if (!header.supplier_id) headerErrors.supplier_id = "Choose the supplier who delivered it.";
    if (!header.delivery_date) headerErrors.delivery_date = "Enter the date on the delivery note.";
    else if (header.delivery_date > todayIso) headerErrors.delivery_date = "The delivery date is in the future.";

    const toCheck = lines.filter((line, index) => index === 0 || line.product_id || line.quantity || line.unit_cost);
    toCheck.forEach((line) => {
      const e = {};
      const product = productById[line.product_id];
      const qty = Number(line.quantity);
      const cost = Number(line.unit_cost);
      if (!product) e.product_id = line.scanned ? "Choose the product this line is, or remove the line." : "Choose a product.";
      if (!line.quantity || !Number.isInteger(qty) || qty <= 0) e.quantity = "Whole number above 0.";
      if (line.unit_cost === "" || isNaN(cost) || cost < 0) e.unit_cost = "Enter the cost.";

      if (line.expiry_date && line.expiry_date < todayIso) e.expiry_date = "Already passed.";
      if (line.manufacturing_date && line.manufacturing_date > todayIso) e.manufacturing_date = "In the future.";
      else if (line.manufacturing_date && line.expiry_date && line.manufacturing_date >= line.expiry_date) {
        e.manufacturing_date = "Must be before expiry.";
      }
      if (Object.keys(e).length) lineErrors[line.key] = e;
    });

    setErrors({ header: headerErrors, lines: lineErrors });
    const problems = [
      ...Object.values(headerErrors),
      ...(Object.keys(lineErrors).length ? ["Some product lines need fixing."] : []),
    ];
    return { ok: problems.length === 0, toSave: toCheck, problems };
  };

  const receive = async (event) => {
    event.preventDefault();
    setError(null);
    const { ok, toSave, problems } = validate();
    if (!ok) {
      setPopup(
        problems.length === 1 ? problems[0] : `${problems[0]} Please also check the other fields marked in red.`
      );
      return;
    }
    setSaving(true);
    try {
      const order = await receiveDeliveryOrder({
        do_number: header.do_number.trim() || null,
        supplier_id: header.supplier_id,
        delivery_date: asDate(header.delivery_date),
        note: header.note.trim() || null,
        document_id: scan.status === "done" ? scan.documentId : null,
        items: toSave.map((line) => ({
          product_id: line.product_id,
          quantity: parseInt(line.quantity, 10),
          unit_cost: Number(line.unit_cost),
          manufacturing_date: asDate(line.manufacturing_date),
          expiry_date: asDate(line.expiry_date),
        })),
      });
      allowLeave();
      navigate(`/movements/delivery-orders/${order.id}`, {
        replace: true,
        state: {
          success:
            order.status === "received"
              ? `Received ${order.do_number}: ${order.line_count} product${order.line_count === 1 ? "" : "s"}, ${order.total_quantity} units in stock.`
              : null,
        },
      });
    } catch (err) {
      const message = err.message.toLowerCase();
      const field = HEADER_PROBLEMS.find(([text]) => message.includes(text))?.[1];
      setSaving(false);
      if (field) {
        setErrors((e) => ({ ...e, header: { ...e.header, [field]: err.message } }));
        setPopup(err.message);
      } else {
        setError(err.message);
        revealFormErrors();
      }
    }
  };

  const lineCount = filled.length;

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Stock Movements", to: "/movements" },
        { label: "Delivery Orders", to: "/movements/delivery-orders" },
        { label: "Receive Delivery Order" },
      ]}
      title="Receive Delivery Order"
      subtitle="Every product on one delivery note, received in one go"
      onSave={receive}
      saving={saving}
      saveLabel={lineCount > 1 ? `Receive ${lineCount} Products` : "Receive Delivery"}
      onClose={() => navigate("/movements/delivery-orders")}
    >
      {error && <ErrorMessage title="Could not receive the delivery order" message={error} />}
      <ErrorDialog
        error={popup}
        title="Could not receive the delivery order"
        onClose={() => {
          setPopup(null);
          revealFormErrors();
        }}
      />

      <section
        className={`do-scan is-${scan.status} ${dragging ? "is-dragging" : ""}`.trim()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          readNote(event.dataTransfer.files?.[0]);
        }}
      >
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED_FILES}
          hidden
          onChange={(event) => {
            readNote(event.target.files?.[0]);
            event.target.value = "";
          }}
        />

        <span className="do-scan-icon">
          <Icon name={scan.status === "done" ? "checkCircle" : scan.status === "error" ? "warning" : "sparkles"} size={22} />
        </span>

        <div className="do-scan-text">
          {scan.status === "idle" && (
            <>
              <strong>Fill in from the delivery note with AI</strong>
              <span>
                Upload the DO as a {FILE_KINDS}. AI reads the DO number, supplier and every product line; you check them
                before anything is received.
              </span>
            </>
          )}
          {scan.status === "reading" && (
            <>
              <strong>Reading {scan.fileName}…</strong>
              <span>This usually takes a few seconds.</span>
            </>
          )}
          {scan.status === "done" && (
            <>
              <strong>
                Read {scan.fileName}: {scan.lineCount} line{scan.lineCount === 1 ? "" : "s"} found
              </strong>
              <span className="do-scan-counts">
                {scan.counts.exact > 0 && <span className="batch-pill tone-green">{scan.counts.exact} matched by code</span>}
                {scan.counts.likely > 0 && <span className="batch-pill tone-amber">{scan.counts.likely} to check</span>}
                {scan.counts.none > 0 && <span className="batch-pill tone-red">{scan.counts.none} not matched</span>}
                <span>
                  {scan.fromChat ? "Sent from the AI assistant. " : ""}Check each line below. The file is saved with the order.
                </span>
              </span>
              {(() => {
                const current = (scan.warnings || [])
                  .filter((warning) => !(header.supplier_id && warning.includes("not in your suppliers")))
                  .filter((warning) => !(warning.includes("did not match a product") && lines.every((l) => l.product_id || !l.scanned)));
                return (
                  current.length > 0 && (
                    <ul className="do-scan-warnings">
                      {current.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  )
                );
              })()}
            </>
          )}
          {scan.status === "error" && (
            <>
              <strong>Could not read {scan.fileName}</strong>
              <span>{scan.message}</span>
            </>
          )}
        </div>

        <div className="do-scan-actions">
          {scan.previewUrl && scan.status !== "reading" && (
            <a className="btn btn-outline btn-sm" href={scan.previewUrl} target="_blank" rel="noreferrer">
              <Icon name="eye" size={15} /> View file
            </a>
          )}
          {scan.status === "done" && (
            <button type="button" className="btn btn-outline btn-sm" onClick={clearScan}>
              <Icon name="close" size={15} /> Don&apos;t keep file
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={scan.status === "reading" || saving}
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="upload" size={15} />
            {scan.status === "reading" ? "Reading…" : scan.status === "idle" ? "Upload Delivery Note" : "Upload Another"}
          </button>
        </div>
      </section>

      <FormSection title="Delivery Note" description="As printed on the delivery order.">
        <FormField
          label="DO Number"
          htmlFor="do_number"
          error={errors.header.do_number}
          hint={
            usingNextNumber
              ? "Next in your sequence. Type the number on the note instead if it has one."
              : !header.do_number.trim()
              ? "Left empty, the next number in your sequence is given."
              : undefined
          }
        >
          <input
            id="do_number"
            type="text"
            maxLength={50}
            placeholder="e.g. DO-2026-1001"
            value={header.do_number}
            onChange={setHeaderField("do_number")}
            className={errors.header.do_number ? "input-error" : ""}
          />
        </FormField>

        <FormField
          label="Supplier"
          htmlFor="supplier_id"
          required
          error={errors.header.supplier_id}
          hint={
            supplier && !scan.supplierName
              ? "Filled in from the first product. Change it if someone else delivered."
              :
            scan.status === "done" && scan.supplierName && !header.supplier_id ? (
              <>
                On the note: {scan.supplierName}.{" "}
                <button type="button" className="link-button" onClick={() => setAdding({ kind: "supplier", name: scan.supplierName })}>
                  Add as a new supplier
                </button>
              </>
            ) : undefined
          }
        >
          <Select
            id="supplier_id"
            value={header.supplier_id}
            placeholder="Choose a supplier"
            className={errors.header.supplier_id ? "input-error" : ""}

            options={suppliers.filter((s) => s.is_active !== false).map((s) => ({ value: s.id, label: s.name }))}
            onChange={setHeaderField("supplier_id")}
            onCreate={() => setAdding({ kind: "supplier", name: scan.supplierName || "" })}
            createLabel="Add a new supplier"
          />
        </FormField>

        <FormField label="Delivery Date" htmlFor="delivery_date" required error={errors.header.delivery_date}>
          <input
            id="delivery_date"
            type="date"
            max={todayIso}
            value={header.delivery_date}
            onChange={setHeaderField("delivery_date")}
            className={errors.header.delivery_date ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Notes" htmlFor="note" span="3">
          <input
            id="note"
            type="text"
            maxLength={1000}
            placeholder="e.g. Driver Ali, 2 cartons dented"
            value={header.note}
            onChange={setHeaderField("note")}
          />
        </FormField>
      </FormSection>

      <section className="form-section do-lines-section">
        <header className="form-section-header do-lines-header">
          <div>
            <h2>Products</h2>
            <p>One line per product on the note. Each is kept as its own batch with its own dates.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addLine}>
            <Icon name="plus" size={15} /> Add Product
          </button>
        </header>

        <div className="do-lines" role="table" aria-label="Products on this delivery order">
          <div className="do-line do-line-head" role="row">
            <span role="columnheader">No</span>
            <span role="columnheader">Product *</span>
            <span role="columnheader">Quantity *</span>
            <span role="columnheader">Cost (RM) *</span>
            <span role="columnheader">Manufacturing</span>
            <span role="columnheader">Expiry</span>
            <span role="columnheader" className="do-num">Amount</span>
            <span role="columnheader" aria-label="Remove" />
          </div>

          {lines.map((line, index) => {
            const product = productById[line.product_id];
            const e = errors.lines[line.key] || {};
            const qty = parseInt(line.quantity, 10);
            const cost = parseFloat(line.unit_cost);
            const amount = qty > 0 && cost >= 0 ? qty * cost : null;
            const elsewhere = product ? (linesByProduct[product.id] || []).filter((n) => n !== index + 1) : [];
            const look = line.scanned ? MATCH_LOOK[line.product_id ? line.scanned.match : "none"] : null;

            const otherSupplier = product && header.supplier_id && !suppliedBefore(product, header.supplier_id, movements);

            return (
              <div key={line.key} className={`do-line ${Object.keys(e).length ? "has-error" : ""}`.trim()} role="row">
                <span className="do-line-no" role="cell">
                  {index + 1}
                </span>

                <div className="do-cell do-cell-product form-field" role="cell">
                  <span className="do-cell-label">Product</span>
                  <Select
                    id={`product_id-${line.key}`}
                    value={line.product_id}
                    placeholder="Choose a product"
                    className={e.product_id ? "input-error" : ""}
                    options={productChoices.options}
                    moreOptions={productChoices.more}
                    heading={supplier ? `From ${supplier.name}` : undefined}
                    moreLabel={`Show all products (${productChoices.more.length} more)`}
                    emptyNote={supplier ? `No products from ${supplier.name} yet. Showing all products.` : undefined}
                    onChange={(next) => chooseProduct(line.key, next)}
                  />
                  {e.product_id && <span className="field-error">{e.product_id}</span>}
                  {!product && line.scanned && (
                    <button
                      type="button"
                      className="do-line-new"
                      onClick={() =>
                        supplier
                          ? setAdding({ kind: "product", key: line.key, from: line.scanned })
                          : setErrors((er) => ({ ...er, header: { ...er.header, supplier_id: "Choose the supplier first, then add the product." } }))
                      }
                    >
                      <Icon name="plus" size={13} /> Add as a new product
                    </button>
                  )}
                  <span className="do-line-meta">
                    {look && (
                      <span className={`batch-pill ${look.tone}`} title={look.label}>
                        {look.label}
                      </span>
                    )}
                    {line.scanned && (
                      <span className="do-line-read" title="As printed on the delivery note">
                        On note: {line.scanned.description}
                        {line.scanned.item_code ? ` (${line.scanned.item_code})` : ""}
                      </span>
                    )}
                    {product && (
                      <span>
                        {qty > 0
                          ? `In stock ${product.quantity} → ${units(product.quantity + qty, product.unit)}`
                          : `In stock ${units(product.quantity, product.unit)}`}
                      </span>
                    )}
                    {otherSupplier && (
                      <span className="do-line-warn">
                        First delivery from {supplier?.name}; usually from {product.supplier_name}
                      </span>
                    )}
                    {elsewhere.length > 0 && <span className="do-line-warn">Also on line {elsewhere.join(", ")}</span>}
                  </span>
                </div>

                <div className="do-cell form-field" role="cell">
                  <span className="do-cell-label">Quantity</span>
                  <div className={`input-suffix ${e.quantity ? "input-error" : ""}`.trim()}>
                    <input
                      id={`quantity-${line.key}`}
                      type="number"
                      min="1"
                      step="1"
                      inputMode="numeric"
                      placeholder="0"
                      aria-label={`Quantity, line ${index + 1}`}
                      value={line.quantity}
                      onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                    />
                    <span>{product?.unit || "units"}</span>
                  </div>
                  {e.quantity && <span className="field-error">{e.quantity}</span>}
                </div>

                <div className="do-cell form-field" role="cell">
                  <span className="do-cell-label">Unit Cost (RM)</span>
                  <input
                    id={`unit_cost-${line.key}`}
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`Unit cost, line ${index + 1}`}
                    value={line.unit_cost}
                    onChange={(event) => updateLine(line.key, { unit_cost: event.target.value })}
                    className={e.unit_cost ? "input-error" : ""}
                  />
                  {e.unit_cost ? (
                    <span className="field-error">{e.unit_cost}</span>
                  ) : (
                    product && cost !== product.unit_cost && !isNaN(cost) && (
                      <span className="field-hint">Usually {formatCurrency(product.unit_cost)}</span>
                    )
                  )}
                </div>

                <div className="do-cell form-field" role="cell">
                  <span className="do-cell-label">Manufacturing</span>
                  <input
                    id={`manufacturing_date-${line.key}`}
                    type="date"
                    max={todayIso}
                    aria-label={`Manufacturing date, line ${index + 1}`}
                    value={line.manufacturing_date}
                    onChange={(event) => updateLine(line.key, { manufacturing_date: event.target.value })}
                    className={e.manufacturing_date ? "input-error" : ""}
                  />
                  {e.manufacturing_date && <span className="field-error">{e.manufacturing_date}</span>}
                </div>

                <div className="do-cell form-field" role="cell">
                  <span className="do-cell-label">Expiry</span>
                  <input
                    id={`expiry_date-${line.key}`}
                    type="date"
                    min={todayIso}
                    aria-label={`Expiry date, line ${index + 1}`}
                    value={line.expiry_date}
                    onChange={(event) => updateLine(line.key, { expiry_date: event.target.value })}
                    className={e.expiry_date ? "input-error" : ""}
                  />
                  {e.expiry_date && <span className="field-error">{e.expiry_date}</span>}
                </div>

                <span className="do-cell do-num do-amount" role="cell">
                  <span className="do-cell-label">Amount</span>
                  {amount === null ? "—" : formatCurrency(amount)}
                </span>

                <span className="do-cell-remove" role="cell">
                  <button
                    type="button"
                    className="do-remove"
                    aria-label={`Remove line ${index + 1}`}
                    title="Remove this line"
                    onClick={() => removeLine(line.key)}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>

        <footer className="do-lines-footer">
          <button type="button" className="do-add-line" onClick={addLine}>
            <Icon name="plus" size={16} /> Add another product
          </button>
          <span className="do-lines-hint">Same product with two expiry dates? Add it on two lines.</span>
        </footer>
      </section>

      <div className="do-receive-bar">
        <div className="do-receive-figures">
          <span>
            <strong>{lineCount}</strong> product{lineCount === 1 ? "" : "s"}
          </span>
          <span>
            <strong>{totalUnits.toLocaleString("en-MY")}</strong> units
          </span>
          <span className="do-receive-total">
            <strong>{formatCurrency(totalCost)}</strong> total
          </span>
        </div>
        <span className="do-receive-who">
          {header.do_number.trim() || "Next DO number"}
          {supplier ? ` · ${supplier.name}` : ""}
        </span>
        <button type="submit" form="record-form" className="btn btn-success" disabled={saving}>
          <Icon name="check" /> {saving ? "Receiving…" : lineCount > 1 ? `Receive ${lineCount} Products` : "Receive Delivery"}
        </button>
      </div>
      {adding?.kind === "product" && supplier && (
        <QuickAddProduct
          from={adding.from}
          supplier={supplier}
          onClose={() => setAdding(null)}
          onCreated={(created) => {
            updateLine(adding.key, {
              product_id: created.id,
              scanned: { ...adding.from, match: "chosen" },
              unit_cost: String(adding.from?.unit_cost ?? created.unit_cost),
            });
            setAdding(null);
          }}
        />
      )}
      {adding?.kind === "supplier" && (
        <QuickAddSupplier
          name={adding.name}
          onClose={() => setAdding(null)}
          onCreated={(created) => {
            setHeaderField("supplier_id")(created.id);
            setAdding(null);
          }}
        />
      )}
    </FormPage>
  );
}
