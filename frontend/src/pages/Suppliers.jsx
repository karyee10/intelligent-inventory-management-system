import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { ErrorDialog } from "../components/ErrorDialog";
import { SortHeader } from "../components/SortHeader";
import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { ExportMenu } from "../components/ExportMenu";
import { suppliersExport, scopeNote } from "../utils/exportSpecs";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { useSuccessMessage } from "../hooks/useSuccessMessage";
import { Avatar } from "../components/Avatar";
import { RowMenu } from "../components/RowMenu";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { FilterPanel } from "../components/FilterPanel";
import { useConfirm } from "../components/ConfirmDialog";
import { matchesSearch } from "../utils/search";

const SORTS = {
  name: (s) => s.name,
  contact: (s) => s.contact_person,
  status: (s) => (s.is_active ? 0 : 1),
  lead_time: (s) => s.lead_time_days,
  products: (s) => s.product_count,
};

export function Suppliers() {
  const navigate = useNavigate();
  const [success, setSuccess] = useSuccessMessage();
  const confirm = useConfirm();
  const { suppliers, products, deleteSupplier } = useInventory();

  const defaults = { search: "", status: "", lead_time: "" };
  const initialFilters = recallFilters("suppliers", defaults);
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);

  const updateDraft = (name, value) => setDraft((current) => ({ ...current, [name]: value }));
  const applyFilters = () => {
    setApplied(draft);
    rememberFilters("suppliers", draft);
    setSelectedIds(new Set());
  };
  const resetFilters = () => {
    setDraft(defaults);
    setApplied(defaults);
    rememberFilters("suppliers", defaults);
    setSelectedIds(new Set());
  };
  const activeFilterCount = Object.values(applied).filter(Boolean).length;

  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const toggleRow = (id) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const [error, setError] = useState(null);

  const filteredSuppliers = useMemo(() => {
    return suppliers.filter((s) => {
      if (!matchesSearch(applied.search, [s.name, s.contact_person, s.email, s.phone], { digitFields: [s.phone] })) return false;

      if (applied.status === "active" && !s.is_active) return false;
      if (applied.status === "inactive" && s.is_active) return false;

      if (applied.lead_time === "fast" && s.lead_time_days > 3) return false;
      if (applied.lead_time === "standard" && (s.lead_time_days < 4 || s.lead_time_days > 7)) return false;
      if (applied.lead_time === "slow" && s.lead_time_days <= 7) return false;

      return true;
    });
  }, [suppliers, applied]);

  const { sorted, sort, toggle } = useSort(filteredSuppliers, SORTS);
  const paged = usePagination(sorted, 10);

  const selectedRows = filteredSuppliers.filter((sup) => selectedIds.has(sup.id));
  const exportRows = selectedRows.length > 0 ? selectedRows : filteredSuppliers;

  const buildExport = () => {
    const exportSorted = selectedRows.length > 0 ? sorted.filter((row) => selectedIds.has(row.id)) : sorted;
    const scope = scopeNote({ selected: selectedRows.length > 0, filtered: activeFilterCount > 0 });
    return suppliersExport(exportSorted, { scope });
  };

  const handleDelete = async (id, name) => {
    setError(null);
    const ok = await confirm({
      title: "Deactivate this supplier?",
      message: `"${name}" will be marked inactive and cannot be used for new deliveries. Past records are kept, and you can make it active again from its page.`,
      confirmLabel: "Deactivate supplier",
      danger: true
    });
    if (!ok) return;

    try {
      await deleteSupplier(id);
      setSuccess(`${name} is now inactive.`);
    } catch (err) {
      setError({ title: "Could not deactivate this supplier", message: err.message });
    }
  };

  return (
    <div className="page-container">

      <div className="page-header">
        <div>
          <h1 className="page-title">Suppliers Directory</h1>
          <p className="page-subtitle">Manage supplier contacts, supply agreements, and lead time tracking</p>
        </div>
        <div className="page-actions">
          <ExportMenu count={exportRows.length} selected={selectedRows.length > 0} build={buildExport} onError={setError} />
          <button type="button" className="btn btn-primary" onClick={() => navigate("/suppliers/new")}>
            <Icon name="plus" /> Add Supplier
          </button>
        </div>
      </div>

      {success && <div className="alert-banner-success"><Icon name="checkCircle" /> {success}</div>}
      <ErrorDialog error={error} title="Could not create the file" onClose={() => setError(null)} />

      <FilterPanel
        values={draft}
        onChange={updateDraft}
        onSearch={applyFilters}
        onReset={resetFilters}
        activeCount={activeFilterCount}
        fields={[
          {
            name: "search",
            label: "Search Suppliers",
            type: "text",
            placeholder: "Search by supplier name, contact person, email, phone..."
          },
          {
            name: "status",
            label: "Status",
            type: "select",
            options: [
              { value: "", label: "All Statuses" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" }
            ]
          },
          {
            name: "lead_time",
            label: "Lead Time",
            type: "select",
            options: [
              { value: "", label: "Any Lead Time" },
              { value: "fast", label: "Up to 3 days" },
              { value: "standard", label: "4 to 7 days" },
              { value: "slow", label: "More than 7 days" }
            ]
          }
        ]}
      />

      <div className="table-card">
        {filteredSuppliers.length === 0 ? (
          <EmptyState
            title="No suppliers found"
            message={activeFilterCount > 0 ? "No suppliers match the active filters." : "No suppliers registered yet."}
            actionLabel={activeFilterCount > 0 ? "Clear Filters" : "Add Supplier"}
            onAction={activeFilterCount > 0 ? resetFilters : () => navigate("/suppliers/new")}
          />
        ) : (
          <>
          <div className="table-toolbar">
            <PageSizeSelect pageSize={paged.pageSize} onPageSizeChange={paged.setPageSize} />
          </div>

          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="select-col">
                    <SelectCheckbox
                      label="Select all suppliers"
                      checked={filteredSuppliers.length > 0 && selectedIds.size === filteredSuppliers.length}
                      indeterminate={selectedIds.size > 0}
                      onChange={(checked) =>
                        setSelectedIds(checked ? new Set(filteredSuppliers.map((s) => s.id)) : new Set())
                      }
                    />
                  </th>
                  <SortHeader field="name" sort={sort} onSort={toggle} className="col-primary">
                    Supplier
                  </SortHeader>
                  <SortHeader field="contact" sort={sort} onSort={toggle} className="col-text">
                    Contact
                  </SortHeader>
                  <SortHeader field="status" sort={sort} onSort={toggle} className="col-badge">
                    Status
                  </SortHeader>
                  <SortHeader field="lead_time" sort={sort} onSort={toggle} className="col-num">
                    Lead Time
                  </SortHeader>
                  <SortHeader field="products" sort={sort} onSort={toggle} className="col-num">
                    Products
                  </SortHeader>
                  <th className="actions-col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((sup) => {
                  const count = products.filter((p) => p.supplier_id === sup.id).length;
                  return (
                    <tr
                      key={sup.id}
                      className={`is-clickable ${selectedIds.has(sup.id) ? "is-selected" : ""}`.trim()}
                      onClick={() => navigate(`/suppliers/${sup.id}/edit`)}
                    >
                      <td className="select-col" onClick={(event) => event.stopPropagation()}>
                        <SelectCheckbox
                          label={`Select ${sup.name}`}
                          checked={selectedIds.has(sup.id)}
                          onChange={() => toggleRow(sup.id)}
                        />
                      </td>

                      <td>
                        <div className="cell-primary">
                          <Avatar name={sup.name} src={sup.image_url} />
                          <span className="cell-primary-text">
                            <span className="cell-primary-name" title={sup.name}>{sup.name}</span>
                          </span>
                        </div>
                      </td>

                      <td>
                        <span className="cell-primary-text">
                          <span>{sup.contact_person || "-"}</span>
                          <span className="cell-primary-sub">{sup.phone}</span>
                        </span>
                      </td>

                      <td>
                        <span className={`status-pill ${sup.is_active ? "is-active" : "is-inactive"}`}>
                          {sup.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>

                      <td className="cell-nowrap cell-muted">{sup.lead_time_days} days</td>

                      <td className="cell-nowrap">
                        <span className="badge-count">{count}</span>
                      </td>

                      <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                        <RowMenu
                          items={[
                            { label: "Edit supplier", icon: "edit", onClick: () => navigate(`/suppliers/${sup.id}/edit`) },
                            ...(sup.is_active
                              ? [{
                                  label: "Deactivate supplier",
                                  icon: "trash",
                                  danger: true,
                                  onClick: () => handleDelete(sup.id, sup.name)
                                }]
                              : [])
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            page={paged.page}
            pageSize={paged.pageSize}
            total={paged.total}
            onPageChange={paged.setPage}
            noun="suppliers"
          />
          </>
        )}
      </div>

    </div>
  );
}
