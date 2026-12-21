import { Icon } from "./Icon";
import { Select } from "./Select";

const PAGE_SIZES = [10, 25, 50, 100];

function pageItems(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const items = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(total - 1, current + 1);

  if (from > 2) items.push("gap-start");
  for (let page = from; page <= to; page += 1) items.push(page);
  if (to < total - 1) items.push("gap-end");

  items.push(total);
  return items;
}

export function PageSizeSelect({ pageSize, onPageSizeChange }) {
  return (
    <div className="pagination-size">
      <span>Rows</span>
      <Select
        value={pageSize}
        options={PAGE_SIZES.map((size) => ({ value: size, label: String(size) }))}
        onChange={(next) => onPageSizeChange(Number(next))}
        searchable={false}
      />
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPageChange, noun = "entries" }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <div className="pagination">
      <p className="pagination-summary">
        {total === 0
          ? `No ${noun}`
          : `Showing ${first} to ${last} of ${total} ${noun}`}
      </p>

      <div className="pagination-controls">
        <nav className="pagination-pages" aria-label="Pagination">
          <button
            type="button"
            className="page-btn"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            <Icon name="chevronLeft" size={15} />
            <span>Previous</span>
          </button>

          {pageItems(page, pageCount).map((item) =>
            typeof item === "number" ? (
              <button
                key={item}
                type="button"
                className={`page-btn page-num ${item === page ? "is-current" : ""}`.trim()}
                onClick={() => onPageChange(item)}
                aria-current={item === page ? "page" : undefined}
              >
                {item}
              </button>
            ) : (
              <span key={item} className="page-gap" aria-hidden="true">…</span>
            )
          )}

          <button
            type="button"
            className="page-btn"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= pageCount}
            aria-label="Next page"
          >
            <span>Next</span>
            <Icon name="chevronRight" size={15} />
          </button>
        </nav>
      </div>
    </div>
  );
}
