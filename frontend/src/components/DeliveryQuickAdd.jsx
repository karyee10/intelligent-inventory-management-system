import { useState } from "react";
import { createPortal } from "react-dom";

import { useInventory } from "../context/InventoryContext";
import { ErrorMessage } from "./ErrorMessage";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { Select } from "./Select";
import { fieldForMessage } from "../utils/fieldForMessage";

const UNIT_OPTIONS = ["bag", "block", "bottle", "box", "can", "carton", "jar", "pack", "piece", "roll", "tin"];

function FieldError({ message }) {
  return message ? <span className="field-error">{message}</span> : null;
}

const marked = (message) => (message ? "input-error" : "");

const codeFrom = (name) =>
  name
    .toUpperCase()
    .replace(/\(.*?\)/g, " ")
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .slice(0, 3)
    .join("-")
    .slice(0, 30);

export function QuickAddProduct({ from, supplier, onClose, onCreated }) {
  const { categories, addProduct } = useInventory();
  const [data, setData] = useState(() => ({
    name: from?.description || "",
    sku: from?.item_code || codeFrom(from?.description || ""),
    category_id: "",
    unit: "piece",
    unit_cost: from?.unit_cost != null ? String(from.unit_cost) : "",
    unit_price: "",
    min_stock_level: "0",
  }));
  const [error, setError] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (field) => (event) => {
    setData((d) => ({ ...d, [field]: event?.target ? event.target.value : event }));
    setErrors((e) => ({ ...e, [field]: undefined }));
    setError(null);
  };

  const save = async () => {
    const found = {};
    if (!data.name.trim()) found.name = "Enter the product's name.";
    if (!data.sku.trim()) found.sku = "Enter the product's code.";
    if (!data.category_id) found.category_id = "Choose a category.";
    if (data.unit_cost === "" || Number(data.unit_cost) < 0) found.unit_cost = "Enter the cost price.";
    if (data.unit_price === "" || Number(data.unit_price) < 0) found.unit_price = "Enter the selling price.";
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setError(null);
    try {
      const created = await addProduct({ ...data, supplier_id: supplier.id, quantity: 0, max_stock_level: 0 });
      onCreated(created);
    } catch (err) {
      const field = fieldForMessage(err.message, [
        ["sku", "sku"],
        ["product named", "name"],
        ["category", "category_id"],
        ["cost", "unit_cost"],
        ["selling price", "unit_price"],
        ["minimum", "min_stock_level"],
      ]);
      if (field) setErrors({ [field]: err.message });
      else setError(err.message);
      setSaving(false);
    }
  };

  return createPortal(
    <Modal isOpen title="New Product" onClose={onClose} maxWidth="560px">
      <div className="quick-add">
        {error && <ErrorMessage message={error} />}
        {from?.description && (
          <p className="quick-add-note">
            <Icon name="fileText" size={14} /> On the note: {from.description}
          </p>
        )}

        <div className="quick-add-grid">
          <div className="form-field span-2">
            <label htmlFor="qp_name">Product Name <span className="text-required">*</span></label>
            <input id="qp_name" type="text" autoFocus maxLength={200} value={data.name} onChange={set("name")} className={marked(errors.name)} />
            <FieldError message={errors.name} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_sku">Product Code (SKU) <span className="text-required">*</span></label>
            <input id="qp_sku" type="text" maxLength={50} value={data.sku} onChange={set("sku")} className={marked(errors.sku)} />
            <FieldError message={errors.sku} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_category">Category <span className="text-required">*</span></label>
            <Select
              id="qp_category"
              value={data.category_id}
              placeholder="Choose a category"
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
              onChange={set("category_id")}
              className={marked(errors.category_id)}
            />
            <FieldError message={errors.category_id} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_unit">Unit</label>
            <Select id="qp_unit" value={data.unit} options={UNIT_OPTIONS.map((u) => ({ value: u, label: u }))} onChange={set("unit")} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_min">Minimum Stock Level</label>
            <input id="qp_min" type="number" min="0" value={data.min_stock_level} onChange={set("min_stock_level")} className={marked(errors.min_stock_level)} />
            <FieldError message={errors.min_stock_level} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_cost">Cost Price (RM) <span className="text-required">*</span></label>
            <input id="qp_cost" type="number" min="0" step="0.01" value={data.unit_cost} onChange={set("unit_cost")} className={marked(errors.unit_cost)} />
            <FieldError message={errors.unit_cost} />
          </div>
          <div className="form-field">
            <label htmlFor="qp_price">Selling Price (RM) <span className="text-required">*</span></label>
            <input id="qp_price" type="number" min="0" step="0.01" value={data.unit_price} onChange={set("unit_price")} className={marked(errors.unit_price)} />
            <FieldError message={errors.unit_price} />
          </div>
        </div>

        <p className="field-hint">
          Supplier: <strong>{supplier.name}</strong>. Stock starts at 0 and comes in with this delivery order.
        </p>

        <div className="quick-add-actions">
          <button type="button" className="btn btn-cancel" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            <Icon name="check" size={15} /> {saving ? "Saving…" : "Save and use on this line"}
          </button>
        </div>
      </div>
    </Modal>,
    document.body
  );
}

export function QuickAddSupplier({ name, onClose, onCreated }) {
  const { addSupplier } = useInventory();
  const [data, setData] = useState({ name: name || "", contact_person: "", phone: "", email: "", lead_time_days: "3" });
  const [error, setError] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (field) => (event) => {
    setData((d) => ({ ...d, [field]: event.target.value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
    setError(null);
  };

  const save = async () => {
    if (!data.name.trim()) return setErrors({ name: "Enter the supplier's name." });
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      onCreated(await addSupplier(data));
    } catch (err) {
      const field = fieldForMessage(err.message, [
        ["already exists", "name"],
        ["email", "email"],
        ["lead time", "lead_time_days"],
        ["phone", "phone"],
        ["name", "name"],
      ]);
      if (field) setErrors({ [field]: err.message });
      else setError(err.message);
      setSaving(false);
    }
  };

  return createPortal(
    <Modal isOpen title="New Supplier" onClose={onClose} maxWidth="520px">
      <div className="quick-add">
        {error && <ErrorMessage message={error} />}
        <div className="form-field">
          <label htmlFor="qs_name">Supplier Name <span className="text-required">*</span></label>
          <input id="qs_name" type="text" autoFocus maxLength={150} value={data.name} onChange={set("name")} className={marked(errors.name)} />
          <FieldError message={errors.name} />
        </div>
        <div className="quick-add-grid">
          <div className="form-field">
            <label htmlFor="qs_contact">Contact Person</label>
            <input id="qs_contact" type="text" value={data.contact_person} onChange={set("contact_person")} />
          </div>
          <div className="form-field">
            <label htmlFor="qs_phone">Phone</label>
            <input id="qs_phone" type="text" value={data.phone} onChange={set("phone")} className={marked(errors.phone)} />
            <FieldError message={errors.phone} />
          </div>
          <div className="form-field">
            <label htmlFor="qs_email">Email</label>
            <input id="qs_email" type="email" value={data.email} onChange={set("email")} className={marked(errors.email)} />
            <FieldError message={errors.email} />
          </div>
          <div className="form-field">
            <label htmlFor="qs_lead">Lead Time (days)</label>
            <input id="qs_lead" type="number" min="0" value={data.lead_time_days} onChange={set("lead_time_days")} className={marked(errors.lead_time_days)} />
            <FieldError message={errors.lead_time_days} />
          </div>
        </div>
        <div className="quick-add-actions">
          <button type="button" className="btn btn-cancel" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            <Icon name="check" size={15} /> {saving ? "Saving…" : "Save and select"}
          </button>
        </div>
      </div>
    </Modal>,
    document.body
  );
}
