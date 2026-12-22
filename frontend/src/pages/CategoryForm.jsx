import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { useInventory } from "../context/InventoryContext";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { FormPage, FormSection, FormField } from "../components/FormPage";
import { ErrorMessage } from "../components/ErrorMessage";
import { revealFormErrors } from "../utils/revealFormErrors";

export function CategoryForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { categories, products, addCategory, updateCategory } = useInventory();

  const editing = useMemo(() => (id ? categories.find((c) => c.id === id) : null), [id, categories]);
  const linked = useMemo(
    () => (editing ? products.filter((p) => p.category_id === editing.id) : []),
    [editing, products]
  );

  const [formData, setFormData] = useState({ name: "", description: "" });
  const [formErrors, setFormErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) {
      setFormData({ name: "", description: "" });
      return;
    }
    if (!editing) return;
    setFormData({ name: editing.name, description: editing.description || "" });
  }, [id, editing]);

  const set = (field) => (event) => {
    setFormData((c) => ({ ...c, [field]: event.target.value }));
    setFormErrors((e) => ({ ...e, [field]: undefined }));
    setError(null);
  };

  const validate = () => {
    const errors = {};
    if (!formData.name.trim()) {
      errors.name = "Category name is required.";
    } else {
      const clash = categories.some(
        (c) => c.id !== id && c.name.trim().toLowerCase() === formData.name.trim().toLowerCase()
      );
      if (clash) errors.name = "A category with this name already exists.";
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const baseline = editing ? { name: editing.name, description: editing.description || "" } : { name: "", description: "" };
  const allowLeave = useLeaveGuard(JSON.stringify(formData) !== JSON.stringify(baseline));

  const close = () => navigate("/categories");

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validate()) {
      revealFormErrors();
      return;
    }
    setError(null);
    setSaving(true);

    try {
      if (editing) {
        await updateCategory(editing.id, formData);
      } else {
        await addCategory(formData);
      }
      const name = formData.name.trim();
      allowLeave();
      navigate("/categories", { state: { success: editing ? `Saved changes to ${name}.` : `Added category ${name}.` } });
    } catch (err) {
      if (err.message.toLowerCase().includes("already exists")) {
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
        <ErrorMessage message="That category could not be found." onRetry={close} />
      </div>
    );
  }

  return (
    <FormPage
      breadcrumb={[
        { label: "Inventory" },
        { label: "Categories", to: "/categories" },
        { label: editing ? editing.name : "New Category" }
      ]}
      title={editing ? editing.name : "New Category"}
      subtitle={editing ? "Editing category record" : "Create a category to organise products"}
      onSave={handleSubmit}
      onClose={close}
      saving={saving}
    >
      {error && <ErrorMessage message={error} />}

      <FormSection title="Category" description="Categories are user-defined, so they can follow how this business already groups its stock.">
        <FormField label="Category Name" htmlFor="name" required error={formErrors.name}>
          <input
            id="name"
            type="text"
            placeholder="e.g. Beverages"
            value={formData.name}
            onChange={set("name")}
            className={formErrors.name ? "input-error" : ""}
          />
        </FormField>

        <FormField label="Description" htmlFor="description" span="2">
          <input
            id="description"
            type="text"
            placeholder="e.g. Bottled and canned drinks"
            value={formData.description}
            onChange={set("description")}
          />
        </FormField>
      </FormSection>

      {editing && (
        <FormSection
          title="Products in this Category"
          description={
            linked.length
              ? `${linked.length} product${linked.length === 1 ? "" : "s"} use this category.`
              : "No products use this category yet."
          }
        >
          <div className="form-field span-3">
            {linked.length > 0 && (
              <ul className="linked-list">
                {linked.map((p) => (
                  <li key={p.id}>
                    <code>{p.sku}</code> {p.name}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </FormSection>
      )}
    </FormPage>
  );
}
