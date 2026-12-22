import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { ErrorDialog } from "../components/ErrorDialog";
import { revealFormErrors } from "../utils/revealFormErrors";
import { ImageUpload } from "../components/ImageUpload";
import { Avatar } from "../components/Avatar";
import { StockStatusBadge } from "../components/Badge";
import { Icon } from "../components/Icon";
import { SupplierEmailLink } from "../components/SupplierEmailLink";
import { formatCurrency, formatDateOnly, formatTimeAgo } from "../utils/formatters";

const EMPTY = {
  name: "",
  contact_person: "",
  email: "",
  phone: "",
  address: "",
  lead_time_days: 5,
  notes: "",
  image_url: null,
  is_active: true
};

const LEAD_PRESETS = [1, 3, 5, 7, 14];

const URGENCY = { out: 0, low: 1, over: 2, normal: 3 };

function fromSupplier(supplier) {
  return {
    name: supplier.name,
    contact_person: supplier.contact_person || "",
    email: supplier.email || "",
    phone: supplier.phone || "",
    address: supplier.address || "",
    lead_time_days: supplier.lead_time_days ?? 5,
    notes: supplier.notes || "",
    image_url: supplier.image_url || null,
    is_active: supplier.is_active !== false
  };
}

function arrivalText(days) {
  if (Number.isNaN(days) || days < 0) return "Enter a lead time to see when an order would arrive.";
  if (days === 0) return "Ordered today, arrives today.";
  const arrives = new Date();
  arrives.setDate(arrives.getDate() + days);
  const when = arrives.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `Ordered today, arrives ${when}.`;
}

export function SupplierForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { suppliers, products, addSupplier, updateSupplier } = useInventory();

  const editing = useMemo(() => (id ? suppliers.find((s) => s.id === id) : null), [id, suppliers]);
  const supplied = useMemo(
    () =>
      editing
        ? products
            .filter((p) => p.supplier_id === editing.id)
            .sort((a, b) => (URGENCY[a.stock_status] ?? 9) - (URGENCY[b.stock_status] ?? 9) || a.name.localeCompare(b.name))
        : [],
    [editing, products]
  );

  const [formData, setFormData] = useState(EMPTY);
  const [formErrors, setFormErrors] = useState({});
  const [error, setError] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) {
      setFormData(EMPTY);
      return;
    }
    if (!editing) return;
    setFormData(fromSupplier(editing));
  }, [id, editing]);

  const change = (field, value) => {
    setFormData((c) => ({ ...c, [field]: value }));
    setFormErrors((e) => ({ ...e, [field]: undefined }));
    setError(null);
  };

  const set = (field) => (event) => change(field, event.target.value);

  const lead = formData.lead_time_days === "" ? NaN : Number(formData.lead_time_days);
  const needReorder = supplied.filter((p) => p.stock_status === "out" || p.stock_status === "low").length;
  const stockValue = supplied.reduce((sum, p) => sum + p.quantity * (p.unit_cost || 0), 0);

  const dirty = JSON.stringify(formData) !== JSON.stringify(editing ? fromSupplier(editing) : EMPTY);

  const validate = () => {
    const errors = {};
    if (!formData.name.trim()) errors.name = "Company name is required.";
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = "Enter a valid email address.";
    }
    if (!Number.isInteger(lead) || lead < 0) errors.lead_time_days = "Lead time must be a whole number of days, 0 or more.";
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const allowLeave = useLeaveGuard(dirty);

  const close = () => navigate("/suppliers");

  const openProduct = (productId) => {
    navigate(`/products/${productId}`);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validate()) {
      revealFormErrors();
      return;
    }
    setError(null);
    if (editing && editing.is_active !== false && !formData.is_active && supplied.length > 0) {
      setBlocked({
        title: "Could not deactivate this supplier",
        message: `This supplier cannot be deactivated: ${supplied.length} active ${supplied.length === 1 ? "product still uses it. Move it" : "products still use it. Move them"} to another supplier first.`,
      });
      return;
    }
    setSaving(true);

    const payload = { ...formData, lead_time_days: lead };

    try {
      if (editing) {
        await updateSupplier(editing.id, payload);
      } else {
        await addSupplier(payload);
      }
      const name = payload.name.trim();
      const statusChanged = editing && (editing.is_active !== false) !== payload.is_active;
      allowLeave();
      navigate("/suppliers", {
        state: {
          success: !editing
            ? `Added supplier ${name}.`
            : statusChanged
              ? `${name} is now ${payload.is_active ? "active" : "inactive"}.`
              : `Saved changes to ${name}.`,
        },
      });
    } catch (err) {
      if (err.message.toLowerCase().includes("already exists")) {
        setFormErrors((current) => ({ ...current, name: err.message }));
      } else if (err.message.includes("cannot be deactivated")) {
        setBlocked({ title: "Could not deactivate this supplier", message: err.message });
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
        <ErrorMessage message="That supplier could not be found." onRetry={close} />
      </div>
    );
  }

  const phone = formData.phone.trim();
  const email = formData.email.trim();

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Suppliers", to: "/suppliers" },
        { label: editing ? editing.name : "New Supplier" }
      ]}
      title={editing ? editing.name : "New Supplier"}
      subtitle={
        editing
          ? `Supplier since ${formatDateOnly(editing.created_at)} · last updated ${formatTimeAgo(editing.updated_at).toLowerCase()}`
          : "Register a new supplier"
      }
      onSave={handleSubmit}
      saving={saving}
      saveLabel={editing ? "Save Changes" : "Add Supplier"}
      onClose={close}
    >
      {error && <ErrorMessage message={error} />}
      <ErrorDialog error={blocked} onClose={() => setBlocked(null)} />

      <div className="supplier-layout">
        <div className="supplier-main">
          <FormSection title="Company" description="Who the supplier is, as it appears across the system.">
            <div className="form-field span-3">
              <ImageUpload
                label="Company Logo"
                name={formData.name}
                value={formData.image_url}
                onChange={(url) => setFormData((c) => ({ ...c, image_url: url }))}
              />
            </div>

            <FormField label="Company Name" htmlFor="name" required error={formErrors.name} span="3">
              <input
                id="name"
                type="text"
                placeholder="e.g. Sunrise Distributors Sdn Bhd"
                value={formData.name}
                onChange={set("name")}
                className={formErrors.name ? "input-error" : ""}
              />
            </FormField>
          </FormSection>

          <FormSection title="Contact" description="Who to call when reordering or chasing a late delivery.">
            <FormField label="Contact Person" htmlFor="contact_person">
              <div className="input-with-icon">
                <Icon name="user" size={15} />
                <input
                  id="contact_person"
                  type="text"
                  placeholder="e.g. Lim Wei Ming"
                  value={formData.contact_person}
                  onChange={set("contact_person")}
                />
              </div>
            </FormField>

            <FormField label="Phone" htmlFor="phone">
              <div className="input-with-icon">
                <Icon name="phone" size={15} />
                <input
                  id="phone"
                  type="tel"
                  placeholder="+60 3-7845 1200"
                  value={formData.phone}
                  onChange={set("phone")}
                />
              </div>
            </FormField>

            <FormField label="Email" htmlFor="email" error={formErrors.email} span="3">
              <div className="input-with-icon">
                <Icon name="mail" size={15} />
                <input
                  id="email"
                  type="email"
                  placeholder="sales@example.com"
                  value={formData.email}
                  onChange={set("email")}
                  className={formErrors.email ? "input-error" : ""}
                />
              </div>
            </FormField>

            <FormField label="Address" htmlFor="address" span="3">
              <textarea
                id="address"
                rows="2"
                placeholder="Street, city, postcode, state"
                value={formData.address}
                onChange={set("address")}
              />
            </FormField>
          </FormSection>

          <FormSection
            title="Ordering"
            description="How long their deliveries take. Reorder advice, including the assistant's, is worked out from this."
          >
            <FormField
              label="Lead Time"
              htmlFor="lead_time_days"
              error={formErrors.lead_time_days}
              hint="Days between placing an order and the stock arriving."
              span="3"
            >
              <div className="lead-time-control">
                <div className="input-with-suffix">
                  <input
                    id="lead_time_days"
                    type="number"
                    min="0"
                    value={formData.lead_time_days}
                    onChange={set("lead_time_days")}
                    className={formErrors.lead_time_days ? "input-error" : ""}
                  />
                  <span>days</span>
                </div>
                <div className="lead-presets" role="group" aria-label="Common lead times">
                  {LEAD_PRESETS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      className={`lead-preset ${lead === days ? "is-active" : ""}`.trim()}
                      aria-pressed={lead === days}
                      onClick={() => change("lead_time_days", days)}
                    >
                      {days === 14 ? "2 weeks" : `${days} day${days === 1 ? "" : "s"}`}
                    </button>
                  ))}
                </div>
              </div>
            </FormField>

            <FormField
              label="Status"
              htmlFor="is_active"
              span="3"
              hint={
                formData.is_active
                  ? supplied.length
                    ? `Offered when receiving stock. ${supplied.length} product${supplied.length === 1 ? " is" : "s are"} bought from them.`
                    : "Offered when receiving stock and emailing for reorders."
                  : supplied.length
                  ? editing?.is_active !== false
                    ? `Cannot be made inactive while ${supplied.length} product${supplied.length === 1 ? " uses" : "s use"} this supplier. Move ${supplied.length === 1 ? "it" : "them"} to another supplier first.`
                    : `Not offered for new deliveries. ${supplied.length} product${supplied.length === 1 ? " still lists" : " still list"} this supplier; make it active again to receive stock from it.`
                  : "Not offered for new deliveries. Past deliveries keep their name."
              }
            >
              <div className="direction-toggle" role="radiogroup" aria-label="Supplier status">
                {[
                  [true, "Active", "checkCircle"],
                  [false, "Inactive", "close"],
                ].map(([value, label, icon]) => (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={formData.is_active === value}
                    className={`direction-option ${formData.is_active === value ? "is-active" : ""}`.trim()}
                    onClick={() => setFormData((c) => ({ ...c, is_active: value }))}
                  >
                    <Icon name={icon} size={15} /> {label}
                  </button>
                ))}
              </div>
            </FormField>

            <FormField label="Notes" htmlFor="notes" span="3">
              <textarea
                id="notes"
                rows="3"
                placeholder="Delivery days, minimum order, payment terms, or anything worth remembering."
                value={formData.notes}
                onChange={set("notes")}
              />
            </FormField>
          </FormSection>

          {editing && (
            <FormSection
              title="Supplied Products"
              description={
                supplied.length
                  ? `${supplied.length} product${supplied.length === 1 ? " is" : "s are"} bought from this supplier${
                      needReorder ? `, ${needReorder} of them need${needReorder === 1 ? "s" : ""} reordering` : ""
                    }.`
                  : "Nothing is bought from this supplier yet. Choose them as the supplier on a product to link it."
              }
            >
              {supplied.length > 0 && (
                <div className="form-field span-3">
                  <ul className="supplied-list">
                    {supplied.map((p) => (
                      <li key={p.id}>
                        <button type="button" className="supplied-row" onClick={() => openProduct(p.id)}>
                          <Avatar name={p.name} src={p.image_url} size={34} />
                          <span className="cell-primary-text">
                            <span className="cell-primary-name">{p.name}</span>
                            <span className="cell-primary-sub">{p.sku}</span>
                          </span>
                          <span className="supplied-stock">
                            {p.quantity} <span>{p.unit}</span>
                          </span>
                          <StockStatusBadge status={p.stock_status} />
                          <Icon name="chevronRight" size={15} className="supplied-chevron" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </FormSection>
          )}
        </div>

        <aside className="supplier-aside" aria-label="Supplier card preview">
          <div className="preview-card supplier-card">
            <div className="preview-head">
              <span className="preview-eyebrow">Supplier card</span>
              <span className="preview-caption">Updates as you type</span>
            </div>

            <div className="supplier-card-identity">
              <Avatar name={formData.name || "?"} src={formData.image_url} size={56} />
              <span className="cell-primary-text">
                <span className={`supplier-card-name ${formData.name.trim() ? "" : "is-placeholder"}`.trim()}>
                  {formData.name.trim() || "Company name"}
                </span>
                <span className="cell-primary-sub">
                  {formData.contact_person.trim() || "No contact person yet"}
                </span>
              </span>
            </div>

            <div className="supplier-card-actions">
              {phone ? (
                <a className="btn btn-secondary btn-sm" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
                  <Icon name="phone" size={14} /> Call
                </a>
              ) : (
                <span className="btn btn-secondary btn-sm is-disabled" aria-disabled="true">
                  <Icon name="phone" size={14} /> No phone
                </span>
              )}
              {email && !formErrors.email ? (
                <SupplierEmailLink
                  className="btn btn-secondary btn-sm"
                  supplier={{
                    id: editing?.id,
                    name: formData.name.trim(),
                    contact_person: formData.contact_person,
                    email,
                  }}
                >
                  <Icon name="mail" size={14} /> Email
                </SupplierEmailLink>
              ) : (
                <span className="btn btn-secondary btn-sm is-disabled" aria-disabled="true">
                  <Icon name="mail" size={14} /> No email
                </span>
              )}
            </div>

            <div className="supplier-card-lead">
              <span className="preview-label">
                <Icon name="clock" size={13} /> Lead time
              </span>
              <span className="preview-value">
                {Number.isNaN(lead) ? "—" : lead}
                <span className="preview-unit"> {lead === 1 ? "day" : "days"}</span>
              </span>
              <span className="supplier-card-arrival">{arrivalText(lead)}</span>
            </div>

            {editing && (
              <dl className="supplier-card-stats">
                <div>
                  <dt>Products</dt>
                  <dd>{supplied.length}</dd>
                </div>
                <div className={needReorder ? "tone-warning" : ""}>
                  <dt>Need reorder</dt>
                  <dd>{needReorder}</dd>
                </div>
                <div>
                  <dt>Stock at cost</dt>
                  <dd>{formatCurrency(stockValue)}</dd>
                </div>
              </dl>
            )}

            {formData.address.trim() && (
              <p className="supplier-card-address">
                <Icon name="mapPin" size={14} />
                <span>{formData.address.trim()}</span>
              </p>
            )}
          </div>
        </aside>
      </div>
    </FormPage>
  );
}
