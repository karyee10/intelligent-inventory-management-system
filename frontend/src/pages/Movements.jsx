import { useState, useMemo, useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { ErrorDialog } from "../components/ErrorDialog";
import { SortHeader } from "../components/SortHeader";
import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { formatTimestamp, localDay } from "../utils/formatters";
import { ExportMenu } from "../components/ExportMenu";
import { movementsExport, scopeNote } from "../utils/exportSpecs";
import { MovementTypeBadge } from "../components/Badge";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { RowMenu } from "../components/RowMenu";
import { FilterPanel } from "../components/FilterPanel";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { MovementTabs } from "../components/MovementTabs";

const SORTS = {
  product: (m) => m.product_name,
  type: (m) => m.movement_type,
  change: (m) => m.quantity,
  reference: (m) => m.reference,
  recorded: (m) => new Date(m.created_at).getTime(),
};

export function Movements() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { movements, products } = useInventory();

  const defaults = { product_id: "", movement_type: "", date_from: "", date_to: "" };
  const initialFilters = [...searchParams.keys()].some((key) => key in defaults)
    ? {
        ...defaults,
        product_id: searchParams.get("product_id") || "",
        movement_type: searchParams.get("movement_type") || ""
      }
    : recallFilters("movements", defaults);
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
    rememberFilters("movements", draft);
    setSelectedIds(new Set());
    const params = Object.fromEntries(Object.entries(draft).filter(([, v]) => v));
    setSearchParams(params, { replace: true });
  };

  const activeFilterCount = Object.values(applied).filter(Boolean).length;

  const location = useLocation();

  const [successMsg, setSuccessMsg] = useState(location.state?.success || "");
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!location.state?.success) return undefined;

    navigate(location.pathname + location.search, { replace: true, state: null });
    const timer = setTimeout(() => setSuccessMsg(""), 6000);
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      if (applied.product_id && m.product_id !== applied.product_id) return false;
      if (applied.movement_type && m.movement_type !== applied.movement_type) return false;

      if (applied.date_from && localDay(m.created_at) < applied.date_from) return false;
      if (applied.date_to && localDay(m.created_at) > applied.date_to) return false;
      return true;
    });
  }, [movements, applied]);

  const { sorted, sort, toggle } = useSort(filteredMovements, SORTS, "recorded", "desc");
  const paged = usePagination(sorted, 10);

  useEffect(() => {
    if (searchParams.get("action") === "new") navigate("/movements/new?type=stock_in", { replace: true });
  }, [searchParams, navigate]);

  const selectedRows = filteredMovements.filter((m) => selectedIds.has(m.id));
  const exportRows = selectedRows.length > 0 ? selectedRows : filteredMovements;

  const buildExport = () => {
    const exportSorted = selectedRows.length > 0 ? sorted.filter((row) => selectedIds.has(row.id)) : sorted;
    const scope = scopeNote({ selected: selectedRows.length > 0, filtered: activeFilterCount > 0 });
    return movementsExport(exportSorted, { scope });
  };

  const resetFilters = () => {
    const cleared = { ...defaults };
    setDraft(cleared);
    setApplied(cleared);
    rememberFilters("movements", cleared);
    setSelectedIds(new Set());
    setSearchParams({}, { replace: true });
  };

  return (
    <div className="page-container">

      <div className="page-header">
        <div>
          <h1 className="page-title">Stock Movements & Transaction Log</h1>
          <p className="page-subtitle">Record stock-ins, stock-outs, and adjustments with complete audit trails</p>
        </div>
        <div className="page-actions">
          <ExportMenu count={exportRows.length} selected={selectedRows.length > 0} build={buildExport} onError={setError} />
          <button type="button" className="btn btn-success" onClick={() => navigate("/movements/new?type=stock_in")}>
            <Icon name="stockIn" /> Stock In
          </button>
          <button type="button" className="btn btn-danger" onClick={() => navigate("/movements/new?type=stock_out")}>
            <Icon name="stockOut" /> Stock Out
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => navigate("/movements/new?type=adjustment")}>
            <Icon name="adjust" /> Adjust Stock
          </button>
        </div>
      </div>

      <MovementTabs />

      {successMsg && <div className="alert-banner-success"><Icon name="checkCircle" /> {successMsg}</div>}
      <ErrorDialog error={error} title="Could not create the file" onClose={() => setError(null)} />

      <FilterPanel
        values={draft}
        onChange={updateDraft}
        onSearch={applyFilters}
        onReset={resetFilters}
        activeCount={activeFilterCount}
        fields={[
          {
            name: "product_id",
            label: "Filter by Product",
            type: "select",
            options: [
              { value: "", label: "All Products" },
              ...products.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` }))
            ]
          },
          {
            name: "movement_type",
            label: "Movement Type",
            type: "select",
            options: [
              { value: "", label: "All Types" },
              { value: "stock_in", label: "Stock In" },
              { value: "stock_out", label: "Stock Out" },
              { value: "adjustment", label: "Adjustment" }
            ]
          },
          { name: "date_from", label: "Date From", type: "date" },
          { name: "date_to", label: "Date To", type: "date" }
        ]}
      />

      <div className="table-card">
        {filteredMovements.length === 0 ? (
          <EmptyState
            title="No movement records found"
            message={
              activeFilterCount > 0
                ?"No inventory transactions match the active filter criteria."
                : "No movements recorded in the system yet."
            }
            actionLabel={activeFilterCount > 0 ? "Clear Filters" : "Record First Movement"}
            onAction={activeFilterCount > 0 ? resetFilters : () => navigate("/movements/new?type=stock_in")}
          />
        ) : (
          <>
          <div className="table-toolbar">
            <PageSizeSelect pageSize={paged.pageSize} onPageSizeChange={paged.setPageSize} />
          </div>

          <div className="table-responsive">
            <table className="data-table movements-table">
              <thead>
                <tr>
                  <th className="select-col">
                    <SelectCheckbox
                      label="Select all movements"
                      checked={filteredMovements.length > 0 && selectedRows.length === filteredMovements.length}
                      indeterminate={selectedRows.length > 0}
                      onChange={(checked) =>
                        setSelectedIds(checked ? new Set(filteredMovements.map((m) => m.id)) : new Set())
                      }
                    />
                  </th>
                  <SortHeader field="product" sort={sort} onSort={toggle} className="col-primary">
                    Product
                  </SortHeader>
                  <SortHeader field="type" sort={sort} onSort={toggle} className="col-badge">
                    Type
                  </SortHeader>
                  <SortHeader field="change" sort={sort} onSort={toggle} className="col-change">
                    Change
                  </SortHeader>
                  <SortHeader field="reference" sort={sort} onSort={toggle} className="col-code">
                    Reference
                  </SortHeader>
                  <SortHeader field="recorded" sort={sort} onSort={toggle} className="col-recorded">
                    Recorded
                  </SortHeader>
                  <th className="actions-col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((m) => (
                  <tr
                    key={m.id}
                    className={`is-clickable ${selectedIds.has(m.id) ? "is-selected" : ""}`.trim()}
                    onClick={() => navigate(`/movements/${m.id}`)}
                  >

                    <td className="select-col" onClick={(event) => event.stopPropagation()}>
                      <SelectCheckbox
                        label={`Select movement for ${m.product_name}`}
                        checked={selectedIds.has(m.id)}
                        onChange={() => toggleRow(m.id)}
                      />
                    </td>

                    <td>
                      <span className="cell-primary-text">
                        <span className="cell-primary-name" title={m.product_name}>{m.product_name}</span>
                        <span className="cell-primary-sub">{m.product_sku}</span>
                      </span>
                    </td>

                    <td>
                      <MovementTypeBadge type={m.movement_type} />
                    </td>

                    <td className="cell-change">
                      <span className={m.quantity < 0 ? "qty-negative" : "qty-positive"}>
                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                      </span>
                      <span className="change-arrow" aria-hidden="true">→</span>
                      <span className="change-after">{m.quantity_after}</span>
                    </td>

                    <td className="cell-reference">
                      {m.reference || <span className="cell-muted">—</span>}
                    </td>

                    <td>
                      <span className="cell-muted">{formatTimestamp(m.created_at)}</span>
                    </td>

                    <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                      <RowMenu
                        items={[
                          {
                            label: "View details",
                            icon: "eye",
                            onClick: () => navigate(`/movements/${m.id}`)
                          },
                          {
                            label: "Open product",
                            icon: "package",
                            onClick: () => navigate(`/products?search=${m.product_sku}`)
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
            noun="movements"
          />
          </>
        )}
      </div>

    </div>
  );
}
