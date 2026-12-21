import { useMemo, useState } from "react";

const EMPTY = (value) => value === null || value === undefined || value === "";

function compare(a, b) {
  if (EMPTY(a) && EMPTY(b)) return 0;
  if (EMPTY(a)) return 1;
  if (EMPTY(b)) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a instanceof Date && b instanceof Date) return a - b;

  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function useSort(items, readers, initialField = null, initialDirection = "asc") {
  const [chosen, setSort] = useState(
    initialField ? { field: initialField, direction: initialDirection } : null
  );

  const sort = chosen && readers[chosen.field] ? chosen : null;

  const sorted = useMemo(() => {
    const read = sort && readers[sort.field];
    if (!read) return items;
    const factor = sort.direction === "desc" ? -1 : 1;

    return [...items].sort((a, b) => compare(read(a), read(b)) * factor);
  }, [items, readers, sort]);

  const toggle = (field) =>
    setSort((current) => {
      if (!current || current.field !== field) return { field, direction: "asc" };
      if (current.direction === "asc") return { field, direction: "desc" };
      return null;
    });

  return { sorted, sort, toggle };
}
