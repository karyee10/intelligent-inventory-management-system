import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { recallFilters, rememberFilters } from "../utils/filterMemory";
import { useInventory } from "../context/InventoryContext";
import { formatTimestamp, formatTimeAgo } from "../utils/formatters";
import { usePagination } from "../hooks/usePagination";
import { useSort } from "../hooks/useSort";
import { Pagination, PageSizeSelect } from "../components/Pagination";
import { ErrorDialog } from "../components/ErrorDialog";
import { SortHeader } from "../components/SortHeader";
import { FilterPanel } from "../components/FilterPanel";
import { EmptyState } from "../components/EmptyState";
import { RowMenu } from "../components/RowMenu";
import { SelectCheckbox } from "../components/SelectCheckbox";
import { Icon } from "../components/Icon";
import { ExportMenu } from "../components/ExportMenu";
import { alertsExport, scopeNote } from "../utils/exportSpecs";
import { ALERT_TYPES as TYPES, SEVERITY_LABEL, alertDetail, latestEvent } from "../utils/alerts";

const DETAIL_GROUP = { expired: 0, low_stock: 1, expiring_soon: 2, overstock: 3 };

const SORTS = {
  type: (a) => TYPES[a.alert_type]?.label || a.alert_type,
  product: (a) => a.product_name,
  status: (a) => (a.status === "active" ? 0 : 10) + (a.severity_rank ?? 9),
  detail: (a) => {
    const group = DETAIL_GROUP[a.alert_type] ?? 4;
    const figure =
      a.alert_type === "overstock" ? -(a.quantity ?? 0) : a.alert_type === "low_stock" ? a.quantity ?? 0 : a.days_to_expiry ?? 0;
    return group * 1000000 + figure + 500000;
  },
  timestamp: (a) => new Date(latestEvent(a).at).getTime(),
};

export function Alerts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { alerts, acknowledgeAlert } = useInventory();

  const [error, setError] = useState(null);

  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const toggleRow = (id) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const defaults = { status: "active", alert_type: "", severity: "" };
  const initialFilters = [...searchParams.keys()].some((key) => key in defaults)
    ? {
        status: searchParams.get("status") || "active",
        alert_type: searchParams.get("alert_type") || "",
        severity: searchParams.get("severity") || "",
      }
    : recallFilters("alerts", defaults);
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);

  const updateDraft = (name, value) => setDraft((current) => ({ ...current, [name]: value }));

  const commit = (next) => {
    setDraft(next);
    setApplied(next);
    rememberFilters("alerts", next);
    setSearchParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)), { replace: true });
  };

  const applyFilters = () => commit(draft);
  const resetFilters = () => commit(defaults);

  const activeFilterCount = [applied.alert_type, applied.severity].filter(Boolean).length;

  const openCounts = useMemo(() => {
    const open = alerts.filter((a) => a.status === "active");
    return {
      total: open.length,
      critical: open.filter((a) => a.severity === "critical").length,
      byType: Object.fromEntries(
        Object.keys(TYPES).map((type) => [type, open.filter((a) => a.alert_type === type).length])
      ),
    };
  }, [alerts]);

  const filteredAlerts = useMemo(
    () =>
      alerts
        .filter((a) => {
          if (applied.status && applied.status !== "all" && a.status !== applied.status) return false;
          if (applied.alert_type && a.alert_type !== applied.alert_type) return false;
          if (applied.severity && a.severity !== applied.severity) return false;
          return true;
        })

        .sort((a, b) => {
          const group = { active: 0, acknowledged: 1, resolved: 2 };
          const byGroup = (group[a.status] ?? 3) - (group[b.status] ?? 3);
          if (byGroup) return byGroup;
          if (a.status !== "resolved" && a.severity_rank !== b.severity_rank) return a.severity_rank - b.severity_rank;
          return new Date(latestEvent(b).at) - new Date(latestEvent(a).at);
        }),
    [alerts, applied]
  );

  const { sorted, sort, toggle } = useSort(filteredAlerts, SORTS);
  const paged = usePagination(sorted, 10);

  const handleAcknowledge = async (ids) => {
    setError(null);
    try {
      await Promise.all(ids.map((id) => acknowledgeAlert(id)));
      setSelectedIds((current) => {
        const next = new Set(current);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    } catch (err) {
      setError({ title: "Could not acknowledge", message: err.message });
    }
  };

  const exportSelected = sorted.filter((a) => selectedIds.has(a.id));
  const exportRows = exportSelected.length > 0 ? exportSelected : sorted;
  const buildExport = () =>
    alertsExport(exportRows, {
      scope: scopeNote({
        selected: exportSelected.length > 0,
        filtered: activeFilterCount > 0 || applied.status !== "active",
      }),
    });

  const selectableOnPage = paged.pageItems;
  const selectedOpen = [...selectedIds].filter((id) =>
    alerts.some((a) => a.id === id && a.status === "active")
  );

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Real-Time Monitoring</h1>
          <p className="page-subtitle">
            {openCounts.total === 0
              ? "Every product is within its thresholds."
              : `${openCounts.total} open alert${openCounts.total === 1 ? "" : "s"}, ${openCounts.critical} critical.`}
          </p>
        </div>
        <div className="page-actions">
          <ExportMenu count={exportRows.length} selected={exportSelected.length > 0} build={buildExport} onError={setError} />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigate("/products?stock_status=restock")}
          >
            <Icon name="package" /> View Flagged Products
          </button>
        </div>
      </div>

      <ErrorDialog error={error} title="Could not create the file" onClose={() => setError(null)} />

      <div className="alert-summary">
        {Object.entries(TYPES).map(([type, config]) => {
          const count = openCounts.byType[type];
          const selected = applied.alert_type === type;
          return (
            <button
              key={type}
              type="button"
              className={`alert-summary-tile tone-${config.tone} ${selected ? "is-selected" : ""} ${count === 0 ? "is-empty" : ""}`.trim()}
              onClick={() => commit({ ...applied, alert_type: selected ? "" : type })}
              aria-pressed={selected}
            >
              <span className="alert-summary-icon"><Icon name={config.icon} size={16} /></span>
              <span className="alert-summary-count">{count}</span>
              <span className="alert-summary-label">{config.label}</span>
            </button>
          );
        })}
      </div>

      <FilterPanel
        values={draft}
        onChange={updateDraft}
        onSearch={applyFilters}
        onReset={resetFilters}
        activeCount={activeFilterCount}
        fields={[
          {
            name: "status",
            label: "Status",
            type: "select",
            options: [
              { value: "active", label: "Active Alerts" },
              { value: "acknowledged", label: "Acknowledged" },
              { value: "resolved", label: "Resolved" },
              { value: "all", label: "All Records" },
            ],
          },
          {
            name: "alert_type",
            label: "Alert Type",
            type: "select",
            options: [
              { value: "", label: "All Types" },
              ...Object.entries(TYPES).map(([value, c]) => ({ value, label: c.label })),
            ],
          },
          {
            name: "severity",
            label: "Severity",
            type: "select",
            options: [
              { value: "", label: "All Severities" },
              { value: "critical", label: "Critical" },
              { value: "warning", label: "Warning" },
              { value: "info", label: "Info" },
            ],
          },
        ]}
      />

      <div className="table-card">
        {filteredAlerts.length === 0 ? (
          <EmptyState
            title={activeFilterCount > 0 ? "No alerts found" : "Nothing needs attention"}
            message={
              activeFilterCount > 0
                ? "No alerts match the active filters."
                : "Every product is within its stock thresholds and none are near expiry."
            }
            actionLabel={activeFilterCount > 0 ? "Clear Filters" : null}
            onAction={activeFilterCount > 0 ? resetFilters : null}
          />
        ) : (
          <>
            <div className="table-toolbar">
              <PageSizeSelect pageSize={paged.pageSize} onPageSizeChange={paged.setPageSize} />

              {selectedIds.size > 0 && (
                <div className="bulk-bar">
                  <span className="bulk-count">
                    {selectedIds.size} selected
                  </span>
                  {selectedOpen.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleAcknowledge(selectedOpen)}
                    >
                      <Icon name="check" size={14} /> Acknowledge
                      {selectedOpen.length !== selectedIds.size ? ` ${selectedOpen.length} active` : ""}
                    </button>
                  )}
                  <button type="button" className="link-clear" onClick={() => setSelectedIds(new Set())}>
                    Clear
                  </button>
                </div>
              )}
            </div>

            <div className="table-responsive">
              <table className="data-table alerts-table">
                <thead>
                  <tr>
                    <th className="select-col">
                      <SelectCheckbox
                        label="Select all alerts on this page"
                        checked={
                          selectableOnPage.length > 0 &&
                          selectableOnPage.every((a) => selectedIds.has(a.id))
                        }
                        indeterminate={selectedIds.size > 0}
                        onChange={(checked) =>
                          setSelectedIds(checked ? new Set(selectableOnPage.map((a) => a.id)) : new Set())
                        }
                      />
                    </th>
                    <SortHeader field="type" sort={sort} onSort={toggle} className="col-type">
                      Alert Type
                    </SortHeader>
                    <SortHeader field="product" sort={sort} onSort={toggle} className="col-primary">
                      Product
                    </SortHeader>
                    <SortHeader field="status" sort={sort} onSort={toggle} className="col-status">
                      Status
                    </SortHeader>
                    <SortHeader field="detail" sort={sort} onSort={toggle}>
                      Detail
                    </SortHeader>
                    <SortHeader field="timestamp" sort={sort} onSort={toggle} className="col-timestamp">
                      Last Update
                    </SortHeader>
                    <th className="actions-col" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {paged.pageItems.map((alert) => {
                    const config = TYPES[alert.alert_type] || { label: alert.alert_type };
                    const open = alert.status === "active";

                    const faded = !open && applied.status !== "acknowledged" && applied.status !== "resolved";
                    return (
                      <tr
                        key={alert.id}
                        className={`is-clickable severity-${alert.severity} ${selectedIds.has(alert.id) ? "is-selected" : ""} ${faded ? "is-resolved" : ""}`.trim()}
                        onClick={() => navigate(`/alerts/${alert.id}`)}
                      >
                        <td className="select-col" onClick={(event) => event.stopPropagation()}>
                          <SelectCheckbox
                            label={`Select alert for ${alert.product_name}`}
                            checked={selectedIds.has(alert.id)}
                            onChange={() => toggleRow(alert.id)}
                          />
                        </td>

                        <td className="cell-headline">{config.label}</td>

                        <td>
                          <span className="cell-primary-text">
                            <span className="cell-primary-name" title={alert.product_name}>
                              {alert.product_name}
                            </span>
                            <span className="cell-primary-sub">{alert.product_sku}</span>
                          </span>
                        </td>

                        <td>

                          <span className={`status-badge ${open ? `badge-${alert.severity}` : `badge-${alert.status}`}`}>
                            {open ? SEVERITY_LABEL[alert.severity] : alert.status === "resolved" ? "Resolved" : "Acknowledged"}
                          </span>
                        </td>

                        <td className="cell-muted" title={alert.message}>
                          {alertDetail(alert)}
                        </td>

                        <td title={`Raised ${formatTimestamp(alert.created_at)}`}>
                          <span className="cell-primary-text">
                            <span className="cell-muted">{formatTimestamp(latestEvent(alert).at)}</span>
                            <span className="cell-primary-sub">
                              {latestEvent(alert).label} · {formatTimeAgo(latestEvent(alert).at).toLowerCase()}
                            </span>
                          </span>
                        </td>

                        <td className="actions-col" onClick={(event) => event.stopPropagation()}>
                          <RowMenu
                            items={[
                              { label: "View details", icon: "eye", onClick: () => navigate(`/alerts/${alert.id}`) },
                              ...(open
                                ? [{ label: "Acknowledge", icon: "check", onClick: () => handleAcknowledge([alert.id]) }]
                                : []),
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
              noun="alerts"
            />
          </>
        )}
      </div>
    </div>
  );
}
