import { useMemo, useState } from "react";

export function usePagination(items, initialSize = 10) {
  const [chosenPage, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialSize);

  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const page = Math.min(chosenPage, pageCount);

  const pageItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, page, pageSize]);

  const changePageSize = (size) => {
    setPageSize(size);

    setPage(1);
  };

  return {
    page,
    pageSize,
    total,
    pageCount,
    pageItems,
    setPage,
    setPageSize: changePageSize,
    resetPage: () => setPage(1),
  };
}
