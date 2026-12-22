import { useState, useMemo, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { ErrorDialog } from "../components/ErrorDialog";
import { SortHeader } from "../components/SortHeader";
import { usePredictions } from "../hooks/usePredictions";
import { predictionCell, predictionRank } from "../utils/prediction";
import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { formatCurrency } from "../utils/formatters";
import { ExportMenu } from "../components/ExportMenu";
import { productsExport, scopeNote } from "../utils/exportSpecs";
import { StockStatusBadge } from "../components/Badge";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { useSuccessMessage } from "../hooks/useSuccessMessage";
import { Avatar } from "../components/Avatar";
import { RowMenu } from "../components/RowMenu";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { FilterPanel } from "../components/FilterPanel";
import { useConfirm } from "../components/ConfirmDialog";
import { matchesSearch } from "../utils/search";

const STATUS_URGENCY = { out: 0, low: 1, over: 2, normal: 3 };

const SORTS = {
  name: (p) => p.name,
  category: (p) => p.category_name,
  status: (p) => STATUS_URGENCY[p.stock_status] ?? 9,
  stock: (p) => p.quantity,
  price: (p) => p.unit_price,
};

export function Products() {
  const navigate = useNavigate();
  const [success, setSuccess] = useSuccessMessage();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const { products, categories, suppliers, deleteProduct } = useInventory();

  const defaults = { search: "", category_id: "", supplier_id: "", stock_status: "" };
  const initialFilters = [...searchParams.keys()].some((key) => key in defaults)
    ? {
        search: searchParams.get("search") || "",
        category_id: searchParams.get("category_id") || "",
        supplier_id: searchParams.get("supplier_id") || "",
        stock_status: searchParams.get("stock_status") || ""
      }
    : recallFilters("products", defaults);
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);

  useEffect(() => {
    rememberFilters("products", applied);
  }, [applied]);

  const updateDraft = (name, value) => setDraft((current) => ({ ...current, [name]: value }));

  const applyFilters = () => {
    setApplied(draft);
    setSelectedIds(new Set());

    const params = Object.fromEntries(Object.entries(draft).filter(([, v]) => v));
    setSearchParams(params, { replace: true });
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

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (!matchesSearch(applied.search, [p.sku, p.name, p.description])) return false;

      if (applied.category_id && p.category_id !== applied.category_id) {
        return false;
      }

      if (applied.supplier_id && p.supplier_id !== applied.supplier_id) {
        return false;
      }

      if (applied.stock_status) {
        const wanted = applied.stock_status === "restock" ? ["out", "low"] : [applied.stock_status];
        if (!wanted.includes(p.stock_status)) return false;
      }

      return true;
    });
  }, [products, applied]);

  const { data: predictions } = usePredictions();
  const predictionFor = useMemo(
    () => Object.fromEntries((predictions || []).map((r) => [r.product_id, r])),
    [predictions]
  );

  const sorts = useMemo(
    () => ({ ...SORTS, prediction: (p) => predictionRank(predictionFor[p.id]) }),
    [predictionFor]
  );

  const { sorted, sort, toggle } = useSort(filteredProducts, sorts);
  const paged = usePagination(sorted, 10);

  const selectedRows = filteredProducts.filter((p) => selectedIds.has(p.id));
  const exportRows = selectedRows.length > 0 ? selectedRows : filteredProducts;

  const buildExport = () => {
    const exportSorted = selectedRows.length > 0 ? sorted.filter((row) => selectedIds.has(row.id)) : sorted;
    const scope = scopeNote({ selected: selectedRows.length > 0, filtered: activeFilterCount > 0 });
    return productsExport(exportSorted, { predictionFor, scope });
  };

  const handleDelete = async (id, name) => {
    setError(null);
    const ok = await confirm({
      title: "Delete this product?",
      message: `"${name}" will be removed from the catalogue. Its recorded stock movements are kept, so the history stays intact.`,
      confirmLabel: "Delete product",
      danger: true
    });
    if (!ok) return;

    try {
      await deleteProduct(id);
      setSuccess(`Deleted product "${name}".`);
    } catch (err) {
      setError({ title: "Could not delete this product", message: err.message });
    }
  };

  const resetFilters = () => {
    const cleared = { ...defaults };
    setDraft(cleared);
    setApplied(cleared);
    rememberFilters("products", cleared);
    setSelectedIds(new Set());
    setSearchParams({}, { replace: true });
  };

  return (
    <div className="page-container">

      <div className="page-header">
        <div>
          <h1 className="page-title">Products Management</h1>
          <p className="page-subtitle">
            Manage inventory catalog, monitor stock status, and view product thresholds
          </p>
        </div>
        <div className="page-actions">
          <ExportMenu count={exportRows.length} selected={selectedRows.length > 0} build={buildExport} onError={setError} />
          <button type="button" className="btn btn-primary" onClick={() => navigate("/products/new")}>
            <Icon name="plus" /> Add Product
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
            label: "Search Product / SKU",
            type: "text",
            placeholder: "Search by SKU, product name, keywords..."
          },
          {
            name: "category_id",
            label: "Category",
            type: "select",
            options: [
              { value: "", label: "All Categories" },
              ...categories.map((c) => ({ value: c.id, label: c.name }))
            ]
          },
          {
            name: "supplier_id",
            label: "Supplier",
            type: "select",
            options: [
              { value: "", label: "All Suppliers" },
              ...suppliers.map((sup) => ({ value: sup.id, label: sup.is_active === false ? `${sup.name} (inactive)` : sup.name }))
            ]
          },
          {
            name: "stock_status",
            label: "Stock Status",
            type: "select",
            options: [
              { value: "", label: "All Statuses" },
              { value: "out", label: "Out of Stock" },
              { value: "low", label: "Low Stock" },
              { value: "normal", label: "Normal" },
              { value: "over", label: "Overstock" },
              ...(draft.stock_status === "restock" ? [{ value: "restock", label: "Needs Restocking" }] : [])
            ]
          }
        ]}
      />

      <div className="table-card">
        {filteredProducts.length === 0 ? (
          <EmptyState
            title="No products found"
            message={
              activeFilterCount > 0
                ? "No products match the active filter criteria."
                : "No products in inventory yet. Click Add Product to create your first item."
            }
            actionLabel={activeFilterCount > 0 ? "Clear Filters" : "Add Product"}
            onAction={activeFilterCount > 0 ? resetFilters : () => navigate("/products/new")}
          />
        ) : (
          <>
          <div className="table-toolbar">
            <PageSizeSelect pageSize={paged.pageSize} onPageSizeChange={paged.setPageSize} />
          </div>

          <div className="table-responsive">
            <table className="data-table products-table">
              <thead>
                <tr>
                  <th className="select-col">
                    <SelectCheckbox
                      label="Select all products"
                      checked={filteredProducts.length > 0 && selectedIds.size === filteredProducts.length}
                      indeterminate={selectedIds.size > 0}
                      onChange={(checked) =>
                        setSelectedIds(checked ? new Set(filteredProducts.map((p) => p.id)) : new Set())
                      }
                    />
                  </th>
                  <SortHeader field="name" sort={sort} onSort={toggle} className="col-primary">
                    Name
                  </SortHeader>
                  <SortHeader field="category" sort={sort} onSort={toggle} className="col-text">
                    Category
                  </SortHeader>
                  <SortHeader field="status" sort={sort} onSort={toggle} className="col-badge">
                    Status
                  </SortHeader>
                  <SortHeader field="stock" sort={sort} onSort={toggle} className="col-num">
                    Stock
                  </SortHeader>
                  <SortHeader field="price" sort={sort} onSort={toggle} className="col-num">
                    Price
                  </SortHeader>
                  <SortHeader field="prediction" sort={sort} onSort={toggle} className="col-prediction">
                    Stock Prediction
                  </SortHeader>
                  <th className="actions-col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((p) => (
                  <tr
                      key={p.id}
                      className={`is-clickable ${selectedIds.has(p.id) ? "is-selected" : ""}`.trim()}
                      onClick={() => navigate(`/products/${p.id}`)}
                    >
                    <td className="select-col" onClick={(event) => event.stopPropagation()}>
                      <SelectCheckbox
                        label={`Select ${p.name}`}
                        checked={selectedIds.has(p.id)}
                        onChange={() => toggleRow(p.id)}
                      />
                    </td>

                    <td>
                      <div className="cell-primary">
                        <Avatar name={p.name} src={p.image_url} />
                        <span className="cell-primary-text">
                          <span className="cell-primary-name" title={p.name}>{p.name}</span>
                          <span className="cell-primary-sub">{p.sku}</span>
                        </span>
                      </div>
                    </td>

                    <td className="cell-muted" title={p.category_name}>
                      {p.category_name}
                    </td>

                    <td>
                      <StockStatusBadge status={p.stock_status} />
                    </td>

                    <td className="cell-nowrap">
                      <span className={p.quantity === 0 ? "text-rose font-semibold" : "font-semibold"}>
                        {p.quantity}
                      </span>{" "}
                      <span className="cell-muted">{p.unit}</span>
                      {p.expired_quantity > 0 && (
                        <span className="cell-primary-sub stock-expired">
                          {p.expired_quantity >= p.quantity ? "all expired" : `${p.expired_quantity} expired`}
                        </span>
                      )}
                    </td>

                    <td className="cell-nowrap">{formatCurrency(p.unit_price)}</td>

                    <td className="col-prediction">
                      {(() => {
                        const cell = predictionCell(predictionFor[p.id], p);
                        return (
                          <span className="prediction-cell" title={cell.detail ? `${cell.label}: ${cell.detail}` : cell.label}>
                            <span className={`prediction-cell-label tone-${cell.tone}`}>{cell.label}</span>
                            {cell.detail && (
                              <span className={`prediction-cell-detail ${cell.warn ? "is-warning" : ""}`.trim()}>
                                {cell.detail}
                              </span>
                            )}
                          </span>
                        );
                      })()}
                    </td>

                    <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                      <RowMenu
                        items={[
                          { label: "View details", icon: "eye", onClick: () => navigate(`/products/${p.id}`) },
                          { label: "Edit product", icon: "edit", onClick: () => navigate(`/products/${p.id}/edit`) },
                          {
                            label: "Delete product",
                            icon: "trash",
                            danger: true,
                            onClick: () => handleDelete(p.id, p.name)
                          }
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            page={paged.page}
            pageSize={paged.pageSize}
            total={paged.total}
            onPageChange={paged.setPage}
            noun="products"
          />
          </>
        )}
      </div>

    </div>
  );
}
