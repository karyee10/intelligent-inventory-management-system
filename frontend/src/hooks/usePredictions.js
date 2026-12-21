import { useEffect, useState } from "react";

import { api } from "../api/client";
import { useInventory } from "../context/InventoryContext";

export function usePredictions(productId = null) {
  const { products } = useInventory();
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    api
      .get(productId ? `/api/predictions/${productId}` : "/api/predictions")
      .then((data) => !cancelled && setState({ data, error: null }))
      .catch((err) => !cancelled && setState((s) => ({ data: s.data, error: err.message })));
    return () => {
      cancelled = true;
    };
  }, [productId, products]);

  return state;
}
