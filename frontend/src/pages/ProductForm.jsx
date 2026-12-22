import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { revealFormErrors } from "../utils/revealFormErrors";
import { ImageUpload } from "../components/ImageUpload";
import { Select } from "../components/Select";
import { Modal } from "../components/Modal";
import { Icon } from "../components/Icon";
import { formatDateOnly } from "../utils/formatters";
import { fieldForMessage } from "../utils/fieldForMessage";

const UNIT_OPTIONS = ["bag", "block", "bottle", "can", "carton", "pack", "piece", "roll", "tin"];

const EMPTY = {
  sku: "",
  name: "",
  description: "",
  category_id: "",
  supplier_id: "",
  unit: "carton",
  unit_cost: "",
  unit_price: "",
  quantity: 0,
  min_stock_level: 20,
  max_stock_level: 150,
  location: "",
  manufacturing_date: "",
  expiry_date: "",
  image_url: null
};

const LINKED_ERRORS = {
  min_stock_level: ["max_stock_level"],
  expiry_date: ["manufacturing_date"],
  quantity: ["manufacturing_date"]
};

function fromProduct(product) {
  return {
    sku: product.sku,
    name: product.name,
    description: product.description || "",
    category_id: product.category_id,
    supplier_id: product.supplier_id,
    unit: product.unit,
    unit_cost: String(product.unit_cost),
    unit_price: String(product.unit_price),
    quantity: product.quantity,
    min_stock_level: product.min_stock_level,
    max_stock_level: product.max_stock_level,
    location: product.location || "",
    expiry_date: product.expiry_date ? product.expiry_date.slice(0, 10) : "",
    image_url: product.image_url || null
  };
}

export function ProductForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { products, categories, suppliers, addProduct, updateProduct, addCategory, addSupplier } =
    useInventory();

  const editing = useMemo(() => (id ? products.find((p) => p.id === id) : null), [id, products]);

  const [formData, setFormData] = useState(EMPTY);
  const [formErrors, setFormErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const [quickAdd, setQuickAdd] = useState(null);
  const [quickData, setQuickData] = useState({});
  const [quickError, setQuickError] = useState(null);
  const [quickErrors, setQuickErrors] = useState({});
  const [quickSaving, setQuickSaving] = useState(false);

  const openQuickAdd = (kind) => {
    setQuickError(null);
    setQuickErrors({});
    setQuickData(
      kind === "category"
        ? { name: "", description: "" }
        : { name: "", contact_person: "", phone: "", lead_time_days: 3 }
    );
    setQuickAdd(kind);
  };

  const setQuick = (field) => (event) => {
    setQuickData((current) => ({ ...current, [field]: event.target.value }));
    setQuickErrors((current) => ({ ...current, [field]: undefined }));
    setQuickError(null);
  };

  const saveQuickAdd = async (event) => {
    event.preventDefault();
    if (!quickData.name?.trim()) {
      setQuickErrors({ name: `Enter a ${quickAdd === "category" ? "category" : "supplier"} name.` });
      return;
    }
    setQuickError(null);
    setQuickErrors({});
    setQuickSaving(true);

    try {
      if (quickAdd === "category") {
        const created = await addCategory(quickData);
        setFormData((current) => ({ ...current, category_id: created.id }));
        setFormErrors((current) => ({ ...current, category_id: undefined }));
      } else {
        const created = await addSupplier(quickData);
        setFormData((current) => ({ ...current, supplier_id: created.id }));
        setFormErrors((current) => ({ ...current, supplier_id: undefined }));
      }
      setQuickAdd(null);
    } catch (err) {
      const field = fieldForMessage(err.message, [
        ["already exists", "name"],
        ["name", "name"],
        ["lead time", "lead_time_days"],
        ["phone", "phone"],
      ]);
      if (field) setQuickErrors({ [field]: err.message });
      else setQuickError(err.message);
    } finally {
      setQuickSaving(false);
    }
  };

  useEffect(() => {
    if (id) {
      if (!editing) return;
      setFormData(fromProduct(editing));
    } else {
      setFormData({
        ...EMPTY
      });
    }
  }, [id, editing]);

  const baseline = id ? (editing ? fromProduct(editing) : null) : EMPTY;
  const allowLeave = useLeaveGuard(Boolean(baseline) && JSON.stringify(formData) !== JSON.stringify(baseline));

  const change = (field, value) => {
    setFormData((c) => ({ ...c, [field]: value }));
    setFormErrors((e) => ({ ...e, [field]: undefined, ...Object.fromEntries((LINKED_ERRORS[field] || []).map((linked) => [linked, undefined])) }));
    setError(null);
  };

  const set = (field) => (event) => change(field, event.target.value);

  const validate = () => {
    const errors = {};
    if (!formData.sku.trim()) errors.sku = "Product SKU is required (e.g. BEV-001).";
    if (!formData.name.trim()) errors.name = "Product name is required.";
    if (!formData.category_id) errors.category_id = "Please select a category.";
    if (!formData.supplier_id) errors.supplier_id = "Please select a supplier.";
    if (isNaN(parseFloat(formData.unit_cost)) || parseFloat(formData.unit_cost) < 0) {
      errors.unit_cost = "Valid unit cost is required.";
    }
    if (isNaN(parseFloat(formData.unit_price)) || parseFloat(formData.unit_price) < 0) {
      errors.unit_price = "Valid unit price is required.";
    }
    const whole = (value) => {
      const number = value === "" ? NaN : Number(value);
      return Number.isInteger(number) && number >= 0 ? number : NaN;
    };
    const min = whole(formData.min_stock_level);
    const max = whole(formData.max_stock_level);
    if (isNaN(min)) errors.min_stock_level = "Minimum stock level must be a whole number, 0 or higher.";
    if (isNaN(max)) errors.max_stock_level = "Maximum stock level must be a whole number, 0 or higher.";
    if (!editing && isNaN(whole(formData.quantity))) errors.quantity = "Opening stock must be a whole number, 0 or higher.";

    if (!isNaN(min) && !isNaN(max) && max > 0 && max <= min) {
      errors.max_stock_level = "Maximum must be greater than the minimum, or 0 for no maximum.";
    }

    const today = new Date().toLocaleDateString("en-CA");
    if (!editing && Number(formData.quantity) > 0 && formData.manufacturing_date) {
      if (formData.manufacturing_date > today) {
        errors.manufacturing_date = "The manufacturing date is in the future. Check the date printed on the pack.";
      } else if (formData.expiry_date && formData.manufacturing_date >= formData.expiry_date) {
        errors.manufacturing_date = "The manufacturing date must be before the expiry date.";
      }
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const close = () => navigate("/products");

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validate()) {
      revealFormErrors();
      return;
    }
    setError(null);
    setSaving(true);

    const payload = {
      ...formData,
      unit_cost: parseFloat(formData.unit_cost),
      unit_price: parseFloat(formData.unit_price),
      min_stock_level: parseInt(formData.min_stock_level, 10),
      max_stock_level: parseInt(formData.max_stock_level, 10),
      expiry_date: formData.expiry_date ? `${formData.expiry_date}T00:00:00.000000` : null,

      manufacturing_date:
        !editing && Number(formData.quantity) > 0 && formData.manufacturing_date
          ? `${formData.manufacturing_date}T00:00:00.000000`
          : null
    };

    try {
      if (editing) {
        await updateProduct(editing.id, payload);
      } else {
        await addProduct(payload);
      }
      const name = payload.name.trim();
      allowLeave();
      navigate("/products", { state: { success: editing ? `Saved changes to ${name}.` : `Added product ${name}.` } });
    } catch (err) {
      if (err.message.toLowerCase().includes("sku")) {
        setFormErrors((current) => ({ ...current, sku: err.message }));
      } else if (err.message.toLowerCase().includes("product named")) {
        setFormErrors((current) => ({ ...current, name: err.message }));
      } else {
        setError(err.message);
      }
      revealFormErrors();
    } finally {
      setSaving(false);
    }
  };

  if (id && !editing) {
    return (
      <div className="page-container">
        <ErrorMessage message="That product could not be found." onRetry={close} />
      </div>
    );
  }

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Products", to: "/products" },
        { label: editing ? editing.sku : "New Product" }
      ]}
      title={editing ? editing.name : "New Product"}
      subtitle={editing ? `Editing product ${editing.sku}` : "Add a new item to the product catalogue"}
      onSave={handleSubmit}
      saving={saving}
      onClose={close}
    >
      {error && <ErrorMessage message={error} />}

      {!editing && (categories.length === 0 || suppliers.length === 0) && (
        <div className="form-notice">
          <Icon name="info" size={16} />
          <span>
            Every product belongs to a category and comes from a supplier, and{" "}
            {categories.length === 0 && suppliers.length === 0
              ? "neither has been set up yet"
              : categories.length === 0
              ? "no category has been set up yet"
              : "no supplier has been set up yet"}
            . Add what is missing here; nothing you have typed will be lost.
          </span>
          <span className="form-notice-actions">
            {categories.length === 0 && (
              <button type="button" className="btn btn-secondary" onClick={() => openQuickAdd("category")}>
                <Icon name="plus" size={14} /> Add category
              </button>
            )}
            {suppliers.length === 0 && (
              <button type="button" className="btn btn-secondary" onClick={() => openQuickAdd("supplier")}>
                <Icon name="plus" size={14} /> Add supplier
              </button>
            )}
          </span>
        </div>
      )}

      <FormSection title="Identification" description="How this product is recognised across the system.">
        <div className="form-field span-3">
          <ImageUpload
            label="Product Photo"
            shape="square"
            name={formData.name}
            value={formData.image_url}
            onChange={(url) => setFormData((c) => ({ ...c, image_url: url }))}
          />
        </div>

        <FormField label="Product SKU" htmlFor="sku" required error={formErrors.sku}>
          <input
            id="sku"
            type="text"
            placeholder="e.g. BEV-001"
            value={formData.sku}
            onChange={set("sku")}
            className={formErrors.sku ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Product Name" htmlFor="name" required error={formErrors.name} span="2">
          <input
            id="name"
            type="text"
            placeholder="e.g. Mineral Water 500ml (24 pack)"
            value={formData.name}
            onChange={set("name")}
            className={formErrors.name ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Description" htmlFor="description" span="3">
          <textarea
            id="description"
            rows="2"
            placeholder="Packaging size, specifications, or handling notes..."
            value={formData.description}
            onChange={set("description")}
          />
        </FormField>

        <FormField label="Category" htmlFor="category_id" required error={formErrors.category_id}>
          <Select
            id="category_id"
            value={formData.category_id}
            placeholder="Select Category"
            className={formErrors.category_id ? "input-error" : ""}
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(next) => change("category_id", next)}
            onCreate={() => openQuickAdd("category")}
            createLabel={"Add a new category"}
          />
        </FormField>

        <FormField label="Supplier" htmlFor="supplier_id" required error={formErrors.supplier_id}>
          <Select
            id="supplier_id"
            value={formData.supplier_id}
            placeholder="Select Supplier"
            className={formErrors.supplier_id ? "input-error" : ""}

            options={suppliers
              .filter((sup) => sup.is_active !== false || sup.id === formData.supplier_id)
              .map((sup) => ({ value: sup.id, label: sup.is_active === false ? `${sup.name} (inactive)` : sup.name }))}
            onChange={(next) => change("supplier_id", next)}
            onCreate={() => openQuickAdd("supplier")}
            createLabel={"Add a new supplier"}
          />
        </FormField>

        <FormField label="Unit of Measure" htmlFor="unit">
          <Select
            id="unit"
            value={formData.unit}
            options={UNIT_OPTIONS.map((u) => ({ value: u, label: u }))}
            onChange={(next) => setFormData((c) => ({ ...c, unit: next }))}
          />
        </FormField>
      </FormSection>

      <FormSection title="Pricing" description="Values are recorded in Malaysian Ringgit.">
        <FormField label="Unit Cost (RM)" htmlFor="unit_cost" required error={formErrors.unit_cost}>
          <input
            id="unit_cost"
            type="number"
            step="0.01"
            min="0"
            value={formData.unit_cost}
            onChange={set("unit_cost")}
            className={formErrors.unit_cost ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Unit Price (RM)" htmlFor="unit_price" required error={formErrors.unit_price}>
          <input
            id="unit_price"
            type="number"
            step="0.01"
            min="0"
            value={formData.unit_price}
            onChange={set("unit_price")}
            className={formErrors.unit_price ? "input-error" : ""}
          />
        </FormField>

        <FormField
          label={editing ? "Current Stock" : "Opening Stock"}
          htmlFor="quantity"
          error={formErrors.quantity}
          hint={
            editing
              ? "Stock changes only through recorded movements."
              : "What is on the shelf now. It is recorded as a stock-in movement."
          }
        >
          {editing ? (
            <input id="quantity" type="number" value={formData.quantity} readOnly className="input-readonly" />
          ) : (
            <input
              id="quantity"
              type="number"
              min="0"
              value={formData.quantity}
              onChange={set("quantity")}
              className={formErrors.quantity ? "input-error" : ""}
            />
          )}
        </FormField>
      </FormSection>

      <FormSection
        title="Stock Control"
        description="These thresholds drive the low-stock, overstock and expiry alerts."
      >
        <FormField
          label="Minimum Stock Level"
          htmlFor="min_stock_level"
          error={formErrors.min_stock_level}
          hint="A low-stock alert is raised at or below this figure."
        >
          <input
            id="min_stock_level"
            type="number"
            min="0"
            value={formData.min_stock_level}
            onChange={set("min_stock_level")}
            className={formErrors.min_stock_level ? "input-error" : ""}
          />
        </FormField>

        <FormField
          label="Maximum Stock Level"
          htmlFor="max_stock_level"
          error={formErrors.max_stock_level}
          hint="An overstock alert is raised above this figure. 0 means no maximum."
        >
          <input
            id="max_stock_level"
            type="number"
            min="0"
            value={formData.max_stock_level}
            onChange={set("max_stock_level")}
            className={formErrors.max_stock_level ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Storage Location" htmlFor="location">
          <input
            id="location"
            type="text"
            placeholder="e.g. Rack A-01"
            value={formData.location}
            onChange={set("location")}
          />
        </FormField>

        {editing ? (
          <FormField
            label="Earliest Expiry"
            htmlFor="expiry_date"
            hint="Each delivery has its own date, set when it is received. See Batches on the product page."
          >
            <input
              id="expiry_date"
              type="text"
              readOnly
              className="input-readonly"
              value={editing.expiry_date ? formatDateOnly(editing.expiry_date) : "No dated stock"}
            />
          </FormField>
        ) : (
          <>
            <FormField
              label="Manufacturing Date"
              htmlFor="manufacturing_date"
              error={formErrors.manufacturing_date}
              hint={
                Number(formData.quantity) > 0
                  ? "Optional. Printed on the pack."
                  : "Needs an opening stock. Otherwise each delivery's date is entered when it is received."
              }
            >
              <input
                id="manufacturing_date"
                type="date"
                max={new Date().toLocaleDateString("en-CA")}
                value={formData.manufacturing_date}
                onChange={set("manufacturing_date")}
                disabled={!(Number(formData.quantity) > 0)}
                className={formErrors.manufacturing_date ? "input-error" : ""}
              />
            </FormField>
            <FormField
              label="Expiry Date"
              htmlFor="expiry_date"
              hint={
                Number(formData.quantity) > 0
                  ? "Leave empty if this product does not expire."
                  : "Needs an opening stock. Otherwise each delivery's date is entered when it is received."
              }
            >
              <input
                id="expiry_date"
                type="date"
                value={formData.expiry_date}
                onChange={set("expiry_date")}
                disabled={!(Number(formData.quantity) > 0)}
              />
            </FormField>
          </>
        )}
      </FormSection>

      <Modal
        isOpen={quickAdd !== null}
        title={quickAdd === "category" ? "New Category" : "New Supplier"}
        onClose={() => setQuickAdd(null)}
        maxWidth="520px"
      >
        <div className="quick-add">
          {quickError && <ErrorMessage message={quickError} />}

          <div className="form-field">
            <label htmlFor="quick_name">
              {quickAdd === "category" ? "Category Name" : "Supplier Name"}{" "}
              <span className="text-required">*</span>
            </label>
            <input
              id="quick_name"
              type="text"
              autoFocus
              placeholder={quickAdd === "category" ? "e.g. Beverages" : "e.g. Sunrise Distributors Sdn Bhd"}
              value={quickData.name || ""}
              onChange={setQuick("name")}
              className={quickErrors.name ? "input-error" : ""}
            />
            {quickErrors.name && <span className="field-error">{quickErrors.name}</span>}
          </div>

          {quickAdd === "category" ? (
            <div className="form-field">
              <label htmlFor="quick_description">Description</label>
              <input
                id="quick_description"
                type="text"
                placeholder="e.g. Bottled and canned drinks"
                value={quickData.description || ""}
                onChange={setQuick("description")}
              />
            </div>
          ) : (
            <>
              <div className="form-field">
                <label htmlFor="quick_contact">Contact Person</label>
                <input
                  id="quick_contact"
                  type="text"
                  placeholder="e.g. Lim Wei Ming"
                  value={quickData.contact_person || ""}
                  onChange={setQuick("contact_person")}
                />
              </div>
              <div className="form-field">
                <label htmlFor="quick_phone">Phone</label>
                <input
                  id="quick_phone"
                  type="text"
                  placeholder="e.g. +60 3-7845 1200"
                  value={quickData.phone || ""}
                  onChange={setQuick("phone")}
                  className={quickErrors.phone ? "input-error" : ""}
                />
                {quickErrors.phone && <span className="field-error">{quickErrors.phone}</span>}
              </div>
              <div className="form-field">
                <label htmlFor="quick_lead">Lead Time (days)</label>
                <input
                  id="quick_lead"
                  type="number"
                  min="0"
                  value={quickData.lead_time_days ?? 3}
                  onChange={setQuick("lead_time_days")}
                  className={quickErrors.lead_time_days ? "input-error" : ""}
                />
                {quickErrors.lead_time_days ? (
                  <span className="field-error">{quickErrors.lead_time_days}</span>
                ) : (
                  <span className="field-hint">How long a delivery takes to arrive after ordering.</span>
                )}
              </div>
            </>
          )}

          <div className="quick-add-actions">
            <button type="button" className="btn btn-cancel" onClick={() => setQuickAdd(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={saveQuickAdd} disabled={quickSaving}>
              <Icon name="check" size={15} /> {quickSaving ? "Saving…" : "Save and select"}
            </button>
          </div>
        </div>
      </Modal>
    </FormPage>
  );
}
