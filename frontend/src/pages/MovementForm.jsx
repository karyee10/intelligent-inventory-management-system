import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { Select } from "../components/Select";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { revealFormErrors } from "../utils/revealFormErrors";
import { StockStatusBadge } from "../components/Badge";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { formatCurrency, formatDateOnly } from "../utils/formatters";
import { units } from "../utils/prediction";

const TYPES = {
  stock_in: {
    label: "Stock In",
    icon: "stockIn",
    title: "Record Stock In",
    blurb: "Receive stock from a supplier",
    details: "The delivery being received.",
    confirm: "Confirm Stock In",
    quantityLabel: "Quantity Received",
    referenceLabel: "Invoice or PO Number",
    referencePlaceholder: "e.g. INV-2026-0912",
  },
  stock_out: {
    label: "Stock Out",
    icon: "stockOut",
    title: "Record Stock Out",
    blurb: "Dispatch or sell stock",
    details: "The goods leaving the store.",
    confirm: "Confirm Stock Out",
    quantityLabel: "Quantity Dispatched",
    referenceLabel: "Delivery Order Number",
    referencePlaceholder: "e.g. DO-2026-0889",
  },
  adjustment: {
    label: "Adjustment",
    icon: "adjust",
    title: "Record Adjustment",
    blurb: "Correct a stock count",
    details: "The count being corrected.",
    confirm: "Confirm Adjustment",
    quantityLabel: "Quantity",
    referenceLabel: "Adjustment Reference",
    referencePlaceholder: "e.g. ADJ-2026-0041",
  },
};

const EMPTY = {
  product_id: "",
  quantity: "",
  direction: "increase",
  supplier_id: "",
  unit_cost: "",
  reference: "",
  reason: "",
  note: "",
  manufacturing_date: "",
  expiry_date: "",
  batch_id: "",
};

function batchLabel(batch, unit) {
  const when = !batch.expiry_date
    ? "no expiry date"
    : `${batch.is_expired ? "expired" : "expires"} ${formatDateOnly(batch.expiry_date)}`;
  return `${batch.quantity} ${unit} · ${when}`;
}

function saleBatchLabel(batch, unit) {
  const made = batch.manufacturing_date ? ` · made ${formatDateOnly(batch.manufacturing_date)}` : "";
  const when = batch.expiry_date
    ? `Expires ${formatDateOnly(batch.expiry_date)}${made}`
    : `No expiry date${made} · received ${formatDateOnly(batch.received_at)}`;
  return `${when} · ${units(batch.quantity, unit)} left`;
}

function statusFor(quantity, sellable, product) {
  if (!product) return null;
  if (sellable <= 0) return "out";
  if (sellable <= product.min_stock_level) return "low";
  if (product.max_stock_level > 0 && quantity > product.max_stock_level) return "over";
  return "normal";
}

const SERVER_PROBLEMS = [
  ["reason", "reason"],
  ["manufacturing date", "manufacturing_date"],
  ["expiry date has already passed", "expiry_date"],
  ["active supplier", "supplier_id"],
  ["that supplier does not exist", "supplier_id"],
  ["no longer stocked", "product_id"],
  ["cannot be removed", "quantity"],
  ["other than zero", "quantity"],
  ["quantity", "quantity"],
];

const LINKED_ERRORS = {
  direction: ["quantity"],
  batch_id: ["quantity"],
  expiry_date: ["manufacturing_date"]
};

export function MovementForm() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { products, suppliers, recordMovement } = useInventory();

  const type = TYPES[searchParams.get("type")] ? searchParams.get("type") : "stock_in";
  const config = TYPES[type];

  const [formData, setFormData] = useState(() => {
    const initial = products.find((p) => p.id === searchParams.get("product_id"));
    return {
      ...EMPTY,
      product_id: initial ? initial.id : "",
      supplier_id: initial?.supplier_id || "",
      unit_cost: initial ? String(initial.unit_cost) : "",
    };
  });
  const [formErrors, setFormErrors] = useState({});
  const [error, setError] = useState(null);
  const [popup, setPopup] = useState(null);
  const [lastRecorded, setLastRecorded] = useState(null);
  const [saving, setSaving] = useState(false);
  const allowLeave = useLeaveGuard(
    Boolean(formData.quantity !== "" || formData.note.trim() || formData.manufacturing_date || formData.expiry_date)
  );

  const product = useMemo(
    () => products.find((p) => p.id === formData.product_id) || null,
    [products, formData.product_id]
  );

  const change = (field, value) => {
    setFormData((c) => ({ ...c, [field]: value }));
    setFormErrors((e) => ({ ...e, [field]: undefined, ...Object.fromEntries((LINKED_ERRORS[field] || []).map((linked) => [linked, undefined])) }));
    setError(null);
  };

  const set = (field) => (event) => change(field, event.target.value);

  const chooseProduct = (id) => {
    const chosen = products.find((p) => p.id === id);
    setFormData((c) => ({
      ...c,
      product_id: id,

      supplier_id: lastRecorded && c.supplier_id ? c.supplier_id : chosen?.supplier_id || "",
      unit_cost: chosen ? String(chosen.unit_cost) : "",
      batch_id: "",
    }));
    setFormErrors((e) => ({ ...e, product_id: undefined, quantity: undefined, supplier_id: undefined, unit_cost: undefined }));
    setError(null);
  };

  const switchType = (next) => {
    setSearchParams({ type: next }, { replace: true });
    setFormErrors({});
    setError(null);
  };

  const qty = Number(formData.quantity);
  const hasQty = Number.isInteger(qty) && qty > 0;
  const signed = !hasQty
    ? 0
    : type === "stock_in"
    ? qty
    : type === "stock_out"
    ? -qty
    : formData.direction === "decrease"
    ? -qty
    : qty;
  const current = product?.quantity ?? 0;
  const after = current + signed;
  const unitCost = parseFloat(formData.unit_cost);
  const todayIso = new Date().toLocaleDateString("en-CA");

  const batches = product?.batches || [];
  const expiredQty = product?.expired_quantity || 0;
  const perishable = batches.some((b) => b.expiry_date);
  const sellable = batches.filter((b) => !b.is_expired);
  const chosenBatch =
    type === "stock_in"
      ? null
      : (type === "stock_out" ? sellable : batches).find((b) => b.batch_id === formData.batch_id) || null;
  const available = chosenBatch ? chosenBatch.quantity : type === "stock_out" ? current - expiredQty : current;
  const expiresSooner =
    type === "stock_out" && chosenBatch
      ? sellable.filter(
          (b) => b.batch_id !== chosenBatch.batch_id && b.expiry_date && (!chosenBatch.expiry_date || b.expiry_date < chosenBatch.expiry_date)
        )
      : [];
  const soonerQty = expiresSooner.reduce((sum, b) => sum + b.quantity, 0);
  const insufficient = Boolean(product) && signed < 0 && -signed > available;

  const drawnFrom = [];
  if (product && signed < 0 && !insufficient) {
    const pool = chosenBatch ? [chosenBatch] : batches.filter((b) => type !== "stock_out" || !b.is_expired);
    let remaining = -signed;
    for (const batch of pool) {
      if (remaining <= 0) break;
      const used = Math.min(batch.quantity, remaining);
      drawnFrom.push({ ...batch, used });
      remaining -= used;
    }
  }

  const expiredTaken = drawnFrom.reduce((sum, b) => sum + (b.is_expired ? b.used : 0), 0);
  const expiredAdded = signed > 0 && chosenBatch?.is_expired ? signed : 0;
  const expiredAfter = Math.max(expiredQty - expiredTaken + expiredAdded, 0);
  const sellableNow = current - expiredQty;
  const sellableAfter = after - expiredAfter;
  const afterStatus = statusFor(after, sellableAfter, product);

  const notes = [];
  if (product && type === "adjustment" && expiredQty > 0) {
    if (expiredTaken >= expiredQty) {
      notes.push({ tone: "good", text: `This disposes of all ${units(expiredQty, product.unit)} of expired stock.` });
    } else {
      notes.push({
        tone: "warning",
        text: `${units(expiredQty, product.unit)} ${expiredQty === 1 ? "has" : "have"} expired and cannot be sold, so only ${units(Math.max(sellableNow, 0), product.unit)} can be sold now. To dispose of them, choose Decrease and enter ${expiredQty}.`,
      });
    }
  }
  if (product && hasQty) {
    if (insufficient) {
      notes.push({
        tone: "error",
        text: `Only ${units(available, product.unit)} ${
          chosenBatch ? "in that batch" : type === "stock_out" && expiredQty > 0 ? "can be sold; the rest has expired" : "in stock"
        }.`,
      });
    } else if (after === 0) {
      notes.push({ tone: "error", text: "This leaves the product out of stock." });
    } else if (sellableAfter <= 0 && sellableNow > 0) {
      notes.push({ tone: "error", text: "This leaves nothing that can be sold. The rest has expired." });
    } else if (sellableAfter <= product.min_stock_level && sellableNow > product.min_stock_level) {
      notes.push({ tone: "warning", text: `Stock falls to its minimum of ${product.min_stock_level} or below.` });
    } else if (product.max_stock_level > 0 && after > product.max_stock_level && current <= product.max_stock_level) {
      notes.push({ tone: "info", text: `Stock rises above its maximum of ${product.max_stock_level}.` });
    } else if (sellableNow <= product.min_stock_level && sellableAfter > product.min_stock_level) {
      notes.push({ tone: "good", text: "This brings the product back above its minimum." });
    }
  }
  if (soonerQty > 0) {
    notes.push({
      tone: "warning",
      text: `${units(soonerQty, product.unit)} in other batches expire sooner, from ${formatDateOnly(
        expiresSooner[0].expiry_date
      )}. Selling this batch first may leave them to expire.`,
    });
  }
  if (product && type === "stock_out" && expiredQty > 0) {
    notes.push({
      tone: "warning",
      text: `${units(expiredQty, product.unit)} ${expiredQty === 1 ? "has" : "have"} expired and will not be sold. Record an adjustment to dispose of them.`,
    });
  }

  const scale = product ? Math.max(product.max_stock_level * 1.15, current, after, 1) : 1;
  const pct = (value) => `${Math.min(100, Math.max(0, (value / scale) * 100))}%`;

  const validate = () => {
    const errors = {};
    if (!product) errors.product_id = "Choose the product this movement is for.";
    if (!hasQty) errors.quantity = "Quantity must be a whole number greater than zero.";
    if (hasQty && insufficient) {
      errors.quantity = chosenBatch
        ? `Only ${units(available, product.unit)} in that batch.`
        : type === "stock_out" && expiredQty > 0
          ? `Only ${units(available, product.unit)} can be sold; ${expiredQty} ${expiredQty === 1 ? "has" : "have"} expired.`
          : `Only ${units(available, product.unit)} in stock.`;
    }
    if (type === "stock_in") {
      const supplier = suppliers.find((s) => s.id === formData.supplier_id);
      if (!formData.supplier_id) errors.supplier_id = "Choose the supplier who delivered it.";
      else if (supplier && supplier.is_active === false)
        errors.supplier_id = `${supplier.name} is no longer an active supplier. Choose another, or make it active again on the Suppliers page.`;
      if (isNaN(unitCost) || unitCost < 0) errors.unit_cost = "Enter the cost per unit for this delivery.";

      if (formData.expiry_date && formData.expiry_date < todayIso) errors.expiry_date = "The expiry date has already passed.";

      if (formData.manufacturing_date && formData.manufacturing_date > todayIso) {
        errors.manufacturing_date = "The manufacturing date is in the future. Check the date printed on the pack.";
      } else if (formData.manufacturing_date && formData.expiry_date && formData.manufacturing_date >= formData.expiry_date) {
        errors.manufacturing_date = "The manufacturing date must be before the expiry date.";
      }
    }
    if (type === "adjustment" && !formData.reason.trim()) {
      errors.reason = "Say why the count is being corrected.";
    }
    setFormErrors(errors);
    return Object.values(errors);
  };

  const failTitle = `Could not record the ${config.label.toLowerCase()}`;

  const record = async (another) => {
    setError(null);
    const problems = validate();
    if (problems.length > 0) {
      setPopup({
        title: failTitle,
        message: problems.length === 1 ? problems[0] : `${problems[0]} Please also check the other fields marked in red.`,
      });
      return;
    }
    setSaving(true);

    try {
      const movement = await recordMovement({
        product_id: product.id,
        movement_type: type,

        quantity: type === "adjustment" ? signed : qty,
        supplier_id: type === "stock_in" ? formData.supplier_id : null,
        unit_cost: type === "stock_in" ? unitCost : null,
        reference: formData.reference.trim() || null,
        reason: type === "adjustment" ? formData.reason.trim() : null,
        note: formData.note.trim() || null,
        manufacturing_date:
          type === "stock_in" && formData.manufacturing_date ? `${formData.manufacturing_date}T00:00:00` : null,
        expiry_date: type === "stock_in" && formData.expiry_date ? `${formData.expiry_date}T00:00:00` : null,
        batch_id: chosenBatch ? chosenBatch.batch_id : null,
      });

      const summary =
        `${movement.quantity > 0 ? "+" : ""}${units(movement.quantity, product.unit)} · ` +
        `${product.name}. Stock is now ${movement.quantity_after}.`;

      if (another) {
        setLastRecorded(summary);

        setFormData((c) => ({
          ...EMPTY,
          supplier_id: c.supplier_id,
          reference: c.reference,
          direction: c.direction,
          reason: c.reason,
        }));
        setFormErrors({});
      } else {
        allowLeave();
        navigate("/movements", { state: { success: `Recorded ${config.label.toLowerCase()}: ${summary}` } });
      }
    } catch (err) {
      const message = err.message.toLowerCase();
      const field = SERVER_PROBLEMS.find(([text]) => message.includes(text))?.[1];
      if (field) {
        setFormErrors((current) => ({ ...current, [field]: err.message }));
        setPopup({ title: failTitle, message: err.message });
      } else {
        setError(err.message);
        revealFormErrors();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Stock Movements", to: "/movements" },
        { label: `New ${config.label}` },
      ]}
      title={config.title}
      subtitle={config.blurb}
      onSave={(event) => {
        event.preventDefault();
        record(false);
      }}
      saveLabel={config.confirm}
      saving={saving}
      onClose={() => navigate("/movements")}
      actions={
        <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => record(true)}>
          <Icon name="plus" /> Save &amp; Record Another
        </button>
      }
    >
      {error && <ErrorMessage title="Could not record the movement" message={error} />}
      <ErrorDialog
        error={popup}
        onClose={() => {
          setPopup(null);
          revealFormErrors();
        }}
      />

      {type === "stock_in" && (
        <div className="do-hint">
          <Icon name="truck" size={18} />
          <span>
            <strong>Many products on one delivery note?</strong> Receive them together on one delivery order, typed in or read
            from the PDF or photo with AI.
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate("/movements/delivery-orders/new")}>
            <Icon name="plus" size={15} /> Receive Delivery Order
          </button>
        </div>
      )}

      {lastRecorded && (
        <div className="alert-banner-success">
          <Icon name="checkCircle" /> Recorded {lastRecorded} Ready for the next item.
        </div>
      )}

      <div className="movement-layout">
        <div className="movement-main">
          <FormSection title="Movement Type" description="What is happening to the stock.">
            <div className="form-field span-3">
              <div className="type-picker" role="radiogroup" aria-label="Movement type">
                {Object.entries(TYPES).map(([key, t]) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={type === key}
                    className={`type-option type-${key} ${type === key ? "is-active" : ""}`.trim()}
                    onClick={() => switchType(key)}
                  >
                    <span className="type-option-icon">
                      <Icon name={t.icon} size={18} />
                    </span>
                    <span className="type-option-text">
                      <span className="type-option-label">{t.label}</span>
                      <span className="type-option-blurb">{t.blurb}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </FormSection>

          <FormSection title="Details" description={config.details}>
            <FormField label="Product" htmlFor="product_id" required error={formErrors.product_id} span="3">
              <Select
                id="product_id"
                value={formData.product_id}
                placeholder="Choose a product"
                className={formErrors.product_id ? "input-error" : ""}
                options={products.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` }))}
                onChange={chooseProduct}
              />
            </FormField>

            {type === "adjustment" && (
              <FormField label="Direction" required>
                <div className="direction-toggle" role="radiogroup" aria-label="Adjustment direction">
                  {[
                    ["increase", "Increase", "plus"],
                    ["decrease", "Decrease", "minus"],
                  ].map(([value, label, icon]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={formData.direction === value}
                      className={`direction-option ${formData.direction === value ? "is-active" : ""}`.trim()}
                      onClick={() => change("direction", value)}
                    >
                      <Icon name={icon} size={15} /> {label}
                    </button>
                  ))}
                </div>
              </FormField>
            )}

            {type === "adjustment" && batches.length > 0 && (
              <FormField
                label="Batch"
                htmlFor="batch_id"
                hint={
                  formData.direction === "decrease"
                    ? "Left as it is, units are taken from the batch that expires first, expired stock included. Choose a batch only if you know which delivery they came from."
                    : "Left as it is, extra units are added to the batch that expires soonest, so they are sold first. Choose another batch only if you know which delivery they came from."
                }
              >
                <Select
                  id="batch_id"
                  value={formData.batch_id}
                  options={[
                    {
                      value: "",
                      label: formData.direction === "decrease" ? "Oldest stock first" : "Soonest-expiring batch",
                    },
                    ...batches.map((b) => ({ value: b.batch_id, label: batchLabel(b, product.unit) })),
                  ]}
                  onChange={(next) => change("batch_id", next)}
                />
              </FormField>
            )}

            {type === "stock_out" && sellable.length > 1 && (
              <FormField
                label="Batch"
                htmlFor="batch_id"
                hint="Left as it is, the batch that expires first is sold first. Choose another only when that stock must go out."
                span="3"
              >
                <Select
                  id="batch_id"
                  value={chosenBatch ? chosenBatch.batch_id : ""}
                  options={[
                    { value: "", label: "Earliest expiry first (recommended)" },
                    ...sellable.map((b) => ({ value: b.batch_id, label: saleBatchLabel(b, product.unit) })),
                  ]}
                  onChange={(next) => change("batch_id", next)}
                />
              </FormField>
            )}

            <FormField label={config.quantityLabel} htmlFor="quantity" required error={formErrors.quantity}>
              <div className={`input-suffix ${formErrors.quantity ? "input-error" : ""}`.trim()}>
                <input
                  id="quantity"
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  placeholder="0"
                  value={formData.quantity}
                  onChange={set("quantity")}
                />
                <span>{product?.unit || "units"}</span>
              </div>
            </FormField>

            {type === "stock_in" && (
              <>

                <FormField
                  label="Supplier"
                  htmlFor="supplier_id"
                  required
                  error={formErrors.supplier_id}
                  hint={
                    !product
                      ? undefined
                      : formData.supplier_id === product.supplier_id
                      ? "Filled in from the product. Change it only if someone else delivered."
                      : `Usually ${product.supplier_name}.`
                  }
                >
                  <Select
                    id="supplier_id"
                    value={formData.supplier_id}
                    placeholder="Choose a supplier"
                    className={formErrors.supplier_id ? "input-error" : ""}

                    options={suppliers
                      .filter((s) => s.is_active !== false || s.id === formData.supplier_id)
                      .map((s) => ({ value: s.id, label: s.is_active === false ? `${s.name} (inactive)` : s.name }))}
                    onChange={(next) => change("supplier_id", next)}
                  />
                </FormField>

                <FormField
                  label="Unit Cost (RM)"
                  htmlFor="unit_cost"
                  required
                  error={formErrors.unit_cost}
                  hint={product ? `Usually ${formatCurrency(product.unit_cost)}` : undefined}
                >
                  <input
                    id="unit_cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.unit_cost}
                    onChange={set("unit_cost")}
                    className={formErrors.unit_cost ? "input-error" : ""}
                  />
                </FormField>

                <FormField
                  label="Manufacturing Date"
                  htmlFor="manufacturing_date"
                  error={formErrors.manufacturing_date}
                  hint="Optional. Printed on the pack."
                >
                  <input
                    id="manufacturing_date"
                    type="date"
                    max={todayIso}
                    value={formData.manufacturing_date}
                    onChange={set("manufacturing_date")}
                    className={formErrors.manufacturing_date ? "input-error" : ""}
                  />
                </FormField>

                <FormField
                  label="Expiry Date"
                  htmlFor="expiry_date"
                  error={formErrors.expiry_date}
                  hint={
                    perishable
                      ? "Optional. Printed on the delivery; kept as its own batch, so older stock keeps its date."
                      : "Optional. Leave empty if this product does not expire."
                  }
                >
                  <input
                    id="expiry_date"
                    type="date"
                    min={todayIso}
                    value={formData.expiry_date}
                    onChange={set("expiry_date")}
                    className={formErrors.expiry_date ? "input-error" : ""}
                  />
                </FormField>
              </>
            )}

            <FormField label={config.referenceLabel} htmlFor="reference">
              <input
                id="reference"
                type="text"
                placeholder={config.referencePlaceholder}
                value={formData.reference}
                onChange={set("reference")}
              />
            </FormField>

            {type === "adjustment" && (
              <FormField
                label="Reason"
                htmlFor="reason"
                required
                error={formErrors.reason}
                hint="Kept on the record so the change can always be explained."
              >
                <input
                  id="reason"
                  type="text"
                  placeholder="e.g. Damaged in handling"
                  value={formData.reason}
                  onChange={set("reason")}
                  className={formErrors.reason ? "input-error" : ""}
                />
              </FormField>
            )}

            <FormField label="Notes" htmlFor="note" span="3">
              <textarea
                id="note"
                rows="2"
                placeholder="Anything worth remembering about this movement"
                value={formData.note}
                onChange={set("note")}
              />
            </FormField>
          </FormSection>
        </div>

        <aside className="movement-aside">
          <div className="preview-card">
            <div className="preview-head">
              <span className="preview-eyebrow">Stock Preview</span>
              <span className="preview-caption">Updates as you type</span>
            </div>

            {!product ? (
              <p className="preview-empty">Choose a product to see what this movement will do to its stock.</p>
            ) : (
              <>
                <div className="preview-product">
                  <Avatar name={product.name} src={product.image_url} size={40} />
                  <span className="cell-primary-text">
                    <span className="cell-primary-name">{product.name}</span>
                    <span className="cell-primary-sub">
                      {product.sku} · {product.location}
                    </span>
                  </span>
                </div>

                <div className="preview-figures">
                  <div className="preview-figure">
                    <span className="preview-label">Now</span>
                    <span className="preview-value">{current}</span>
                  </div>
                  <span className={`preview-delta ${signed > 0 ? "is-up" : signed < 0 ? "is-down" : ""}`.trim()}>
                    {signed === 0 ? "—" : `${signed > 0 ? "+" : ""}${signed}`}
                  </span>
                  <div className="preview-figure">
                    <span className="preview-label">After</span>
                    <span className={`preview-value is-after status-${afterStatus}`}>{after}</span>
                  </div>
                </div>
                <span className="preview-unit">{product.unit}</span>

                <div className="stock-meter" aria-hidden="true">
                  <div
                    className={`stock-meter-fill status-${afterStatus}`}
                    style={{ width: pct(Math.max(after, 0)) }}
                  />
                  {signed !== 0 && <span className="stock-meter-now" style={{ left: pct(current) }} />}
                  <span className="stock-meter-tick" style={{ left: pct(product.min_stock_level) }} />
                  {product.max_stock_level > 0 && (
                    <span className="stock-meter-tick" style={{ left: pct(product.max_stock_level) }} />
                  )}
                </div>
                <div className="stock-meter-legend">
                  <span>Min {product.min_stock_level}</span>
                  <span>Max {product.max_stock_level}</span>
                </div>

                <div className="preview-row">
                  <span className="preview-label">Status after</span>
                  <StockStatusBadge status={afterStatus} />
                </div>

                {drawnFrom.length > 0 && (
                  <div className="preview-batches">
                    <span className="preview-label">Taken from</span>
                    {drawnFrom.map((b) => (
                      <div key={b.batch_id} className="preview-batch-row">
                        <span>
                          {units(b.used, product.unit)}
                        </span>
                        <span className={b.is_expired ? "tone-expired" : ""}>
                          {b.expiry_date
                            ? `${b.is_expired ? "expired" : "expires"} ${formatDateOnly(b.expiry_date)}`
                            : "no expiry date"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {type === "stock_in" && hasQty && (
                  <div className="preview-row">
                    <span className="preview-label">New batch</span>
                    <strong>
                      {[
                        formData.manufacturing_date && `made ${formatDateOnly(formData.manufacturing_date)}`,
                        formData.expiry_date ? `expires ${formatDateOnly(formData.expiry_date)}` : "no expiry date",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </strong>
                  </div>
                )}

                {type === "stock_in" && hasQty && !isNaN(unitCost) && (
                  <div className="preview-row">
                    <span className="preview-label">Batch value</span>
                    <strong>{formatCurrency(qty * unitCost)}</strong>
                  </div>
                )}

                {notes.map((n) => (
                  <p key={n.text} className={`preview-note tone-${n.tone}`}>
                    <Icon
                      name={n.tone === "error" || n.tone === "warning" ? "warning" : n.tone === "good" ? "checkCircle" : "info"}
                      size={15}
                    />
                    {n.text}
                  </p>
                ))}
              </>
            )}
          </div>
        </aside>
      </div>
    </FormPage>
  );
}
