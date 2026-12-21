import { Icon } from "./Icon";

const ARIA = { asc: "ascending", desc: "descending" };

export function SortHeader({ field, sort, onSort, className = "", children }) {
  const active = sort?.field === field;
  const direction = active ? sort.direction : null;

  return (
    <th className={`${className} col-sortable`.trim()} aria-sort={active ? ARIA[direction] : "none"}>
      <button
        type="button"
        className={`sort-btn ${active ? "is-active" : ""}`.trim()}
        onClick={() => onSort(field)}

        title={
          !active
            ? "Sort by this column"
            : direction === "asc"
              ? "Sort largest first"
              : "Stop sorting by this column"
        }
      >
        <span>{children}</span>
        <Icon
          name="chevronDown"
          size={13}
          className={`sort-arrow ${direction === "asc" ? "is-asc" : ""} ${active ? "is-on" : ""}`.trim()}
        />
      </button>
    </th>
  );
}
