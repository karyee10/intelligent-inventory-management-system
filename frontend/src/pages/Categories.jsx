import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { ErrorDialog } from "../components/ErrorDialog";
import { SortHeader } from "../components/SortHeader";
import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { formatTimestamp, localDay } from "../utils/formatters";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { useSuccessMessage } from "../hooks/useSuccessMessage";
import { Avatar } from "../components/Avatar";
import { RowMenu } from "../components/RowMenu";
import { FilterPanel } from "../components/FilterPanel";
import { useConfirm } from "../components/ConfirmDialog";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { ExportMenu } from "../components/ExportMenu";
import { categoriesExport, scopeNote } from "../utils/exportSpecs";
import { matchesSearch } from "../utils/search";

const SORTS = {
  name: (c) => c.name,
  description: (c) => c.description,
  products: (c) => c.product_count,
  created: (c) => new Date(c.created_at).getTime(),
};

export function Categories() {
  const navigate = useNavigate();
  const [success, setSuccess] = useSuccessMessage();
  const confirm = useConfirm();

  const defaults = { search: "", usage: "", created_from: "", created_to: "" };
  const initialFilters = recallFilters("categories", defaults);
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);

  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const toggleRow = (id) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const updateDraft = (name, value) => setDraft((current) => ({ ...current, [name]: value }));
  const applyFilters = () => {
    setApplied(draft);
    rememberFilters("categories", draft);
    setSelectedIds(new Set());
  };
  const resetFilters = () => {
    setDraft(defaults);
    setApplied(defaults);
    rememberFilters("categories", defaults);
    setSelectedIds(new Set());
  };
  const activeFilterCount = Object.values(applied).filter(Boolean).length;

  const { categories, products, deleteCategory } = useInventory();

  const [error, setError] = useState(null);

  const handleDelete = async (id, name) => {
    setError(null);

    const inUse = products.filter((p) => p.category_id === id).length;
    if (inUse > 0) {
      setError({
        title: "Cannot delete this category",
        message: `"${name}" is used by ${inUse} product${inUse === 1 ? "" : "s"}. Move ${inUse === 1 ? "it" : "them"} to another category before deleting it.`
      });
      return;
    }

    const ok = await confirm({
      title: "Delete this category?",
      message: `"${name}" will be removed. No products are using it.`,
      confirmLabel: "Delete category",
      danger: true
    });
    if (!ok) return;

    try {
      await deleteCategory(id);
      setSuccess(`Deleted category "${name}".`);
    } catch (err) {
      setError({ title: "Cannot delete this category", message: err.message });
    }
  };

  const filteredCategories = useMemo(() => {
    return categories.filter((c) => {
      if (!matchesSearch(applied.search, [c.name, c.description])) return false;

      if (applied.usage) {
        const inUse = products.some((p) => p.category_id === c.id);
        if (applied.usage === "used" && !inUse) return false;
        if (applied.usage === "unused" && inUse) return false;
      }

      const created = c.created_at ? localDay(c.created_at) : "";
      if (applied.created_from && created < applied.created_from) return false;
      if (applied.created_to && created > applied.created_to) return false;

      return true;
    });
  }, [categories, products, applied]);

  const { sorted, sort, toggle } = useSort(filteredCategories, SORTS);
  const paged = usePagination(sorted, 10);

  const selectedRows = filteredCategories.filter((c) => selectedIds.has(c.id));
  const exportRows = selectedRows.length > 0 ? selectedRows : filteredCategories;

  const buildExport = () => {
    const exportSorted = selectedRows.length > 0 ? sorted.filter((row) => selectedIds.has(row.id)) : sorted;
    const scope = scopeNote({ selected: selectedRows.length > 0, filtered: activeFilterCount > 0 });
    return categoriesExport(exportSorted, { scope, productCount: (c) => products.filter((p) => p.category_id === c.id).length });
  };

  return (
    <div className="page-container">

      <div className="page-header">
        <div>
          <h1 className="page-title">Categories Management</h1>
          <p className="page-subtitle">Organize products into custom business categories</p>
        </div>
        <div className="page-actions">
          <ExportMenu count={exportRows.length} selected={selectedRows.length > 0} build={buildExport} onError={setError} />
          <button type="button" className="btn btn-primary" onClick={() => navigate("/categories/new")}>
            <Icon name="plus" /> Add Category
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
            label: "Search Categories",
            type: "text",
            placeholder: "Search by category name or description..."
          },
          {
            name: "usage",
            label: "Usage",
            type: "select",
            options: [
              { value: "", label: "Any Usage" },
              { value: "used", label: "In use" },
              { value: "unused", label: "Not used by any product" }
            ]
          },
          { name: "created_from", label: "Created From", type: "date" },
          { name: "created_to", label: "Created To", type: "date" }
        ]}
      />

      <div className="table-card">
        {filteredCategories.length === 0 ? (
          <EmptyState
            title="No categories found"
            message={
              activeFilterCount > 0
                ? "No categories match the active filters."
                : "Create your first product category to organize inventory items."
            }
            actionLabel={activeFilterCount > 0 ? "Clear Filters" : "Add Category"}
            onAction={activeFilterCount > 0 ? resetFilters : () => navigate("/categories/new")}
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
                      label="Select all categories"
                      checked={filteredCategories.length > 0 && selectedRows.length === filteredCategories.length}
                      indeterminate={selectedRows.length > 0}
                      onChange={(checked) =>
                        setSelectedIds(checked ? new Set(filteredCategories.map((c) => c.id)) : new Set())
                      }
                    />
                  </th>
                  <SortHeader field="name" sort={sort} onSort={toggle} className="col-primary">
                    Category
                  </SortHeader>
                  <SortHeader field="description" sort={sort} onSort={toggle}>
                    Description
                  </SortHeader>
                  <SortHeader field="products" sort={sort} onSort={toggle} className="col-num">
                    Products
                  </SortHeader>
                  <SortHeader field="created" sort={sort} onSort={toggle} className="col-date-wide">
                    Date Created
                  </SortHeader>
                  <th className="actions-col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((cat) => {
                  const linkedCount = products.filter((p) => p.category_id === cat.id).length;
                  return (
                    <tr
                      key={cat.id}
                      className={`is-clickable ${selectedIds.has(cat.id) ? "is-selected" : ""}`.trim()}
                      onClick={() => navigate(`/categories/${cat.id}/edit`)}
                    >
                      <td className="select-col" onClick={(event) => event.stopPropagation()}>
                        <SelectCheckbox
                          label={`Select ${cat.name}`}
                          checked={selectedIds.has(cat.id)}
                          onChange={() => toggleRow(cat.id)}
                        />
                      </td>
                      <td>
                        <div className="cell-primary">
                          <Avatar name={cat.name} />
                          <span className="cell-primary-text">
                            <span className="cell-primary-name" title={cat.name}>{cat.name}</span>
                          </span>
                        </div>
                      </td>

                      <td className="cell-muted cell-truncate" title={cat.description || ""}>
                        {cat.description || "No description provided"}
                      </td>

                      <td className="cell-nowrap">
                        <span className="badge-count">{linkedCount}</span>
                      </td>

                      <td className="cell-muted">{formatTimestamp(cat.created_at)}</td>

                      <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                        <RowMenu
                          items={[
                            { label: "Edit category", icon: "edit", onClick: () => navigate(`/categories/${cat.id}/edit`) },
                            {
                              label: "Delete category",
                              icon: "trash",
                              danger: true,
                              onClick: () => handleDelete(cat.id, cat.name)
                            }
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
            noun="categories"
          />
          </>
        )}
      </div>

    </div>
  );
}
