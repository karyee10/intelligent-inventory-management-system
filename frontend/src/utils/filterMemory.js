const PREFIX = "iims.filters.";

export function rememberFilters(screen, filters) {
  try {
    sessionStorage.setItem(PREFIX + screen, JSON.stringify(filters));
  } catch {
  }
}

export function recallFilters(screen, fallback) {
  try {
    const saved = sessionStorage.getItem(PREFIX + screen);
    if (!saved) return fallback;
    const parsed = JSON.parse(saved);

    return Object.fromEntries(Object.keys(fallback).map((key) => [key, parsed[key] ?? fallback[key]]));
  } catch {
    return fallback;
  }
}
