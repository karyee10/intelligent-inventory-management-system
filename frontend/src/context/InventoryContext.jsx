import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api } from "../api/client";

const InventoryContext = createContext(null);

const FULL_PAGE = 500;

async function getAll(path) {
  const join = path.includes("?") ? "&" : "?";
  const first = await api.get(`${path}${join}page_size=${FULL_PAGE}&page=1`);
  const pages = Math.ceil(first.total / FULL_PAGE);
  if (pages <= 1) return first.items;
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) => api.get(`${path}${join}page_size=${FULL_PAGE}&page=${i + 2}`))
  );
  return [first, ...rest].flatMap((page) => page.items);
}

const trimmed = (value) => (typeof value === "string" ? value.trim() : value) || null;

const productPayload = (data, { withQuantity = false } = {}) => {
  const payload = {
    sku: data.sku?.trim(),
    name: data.name?.trim(),
    description: trimmed(data.description),
    category_id: data.category_id,
    supplier_id: data.supplier_id,
    unit: data.unit || "piece",
    unit_cost: Number(data.unit_cost) || 0,
    unit_price: Number(data.unit_price) || 0,
    min_stock_level: Number(data.min_stock_level) || 0,
    max_stock_level: Number(data.max_stock_level) || 0,
    expiry_date: data.expiry_date || null,
    location: trimmed(data.location),
    image_url: data.image_url || null
  };

  if (withQuantity) {
    payload.quantity = Number(data.quantity) || 0;

    payload.manufacturing_date = data.manufacturing_date || null;
  }
  return payload;
};

const allSuppliers = async () => {
  const [active, retired] = await Promise.all([api.get("/api/suppliers"), api.get("/api/suppliers?is_active=false")]);
  return [...active, ...retired].sort((a, b) => a.name.localeCompare(b.name));
};

const supplierPayload = (data) => ({
  name: data.name?.trim(),
  contact_person: trimmed(data.contact_person),
  email: trimmed(data.email),
  phone: trimmed(data.phone),
  address: trimmed(data.address),
  lead_time_days: Number(data.lead_time_days) || 0,
  notes: trimmed(data.notes),
  image_url: data.image_url || null,

  ...(data.is_active === undefined ? {} : { is_active: Boolean(data.is_active) })
});

export function InventoryProvider({ children }) {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [movements, setMovements] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [shop, setShop] = useState({});

  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState(null);

  const reloadAll = useCallback(async () => {
    setDataLoading(true);
    setDataError(null);
    try {
      const [categoryList, supplierList, productList, movementList, alertList, shopDetails] = await Promise.all([
        api.get("/api/categories"),
        allSuppliers(),
        getAll("/api/products"),
        getAll("/api/movements"),
        api.get("/api/alerts?status=all"),
        api.get("/api/shop")
      ]);

      setShop(shopDetails);
      setCategories(categoryList);
      setSuppliers(supplierList);
      setProducts(productList);
      setMovements(movementList);
      setAlerts(alertList);
    } catch (error) {
      setDataError(error.message);
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  const refreshQuietly = useCallback(async () => {
    const [categoryList, supplierList, productList, movementList, alertList] = await Promise.all([
      api.get("/api/categories"),
      allSuppliers(),
      getAll("/api/products"),
      getAll("/api/movements"),
      api.get("/api/alerts?status=all")
    ]);
    setCategories(categoryList);
    setSuppliers(supplierList);
    setProducts(productList);
    setMovements(movementList);
    setAlerts(alertList);
  }, []);

  const byName = (a, b) => a.name.localeCompare(b.name);

  const refreshAlerts = useCallback(async () => {
    setAlerts(await api.get("/api/alerts?status=all"));
  }, []);

  const addProduct = async (productData) => {
    const created = await api.post("/api/products", productPayload(productData, { withQuantity: true }));
    setProducts((prev) => [created, ...prev]);

    const [movementList] = await Promise.all([getAll("/api/movements"), refreshAlerts()]);
    setMovements(movementList);
    return created;
  };

  const updateProduct = async (id, productData) => {
    const updated = await api.put(`/api/products/${id}`, productPayload(productData));
    setProducts((prev) => prev.map((p) => (p.id === id ? updated : p)));
    await refreshAlerts();
    return updated;
  };

  const deleteProduct = async (id) => {
    await api.delete(`/api/products/${id}`);
    setProducts((prev) => prev.filter((p) => p.id !== id));
    await refreshAlerts();
  };

  const addCategory = async (categoryData) => {
    const created = await api.post("/api/categories", {
      name: categoryData.name.trim(),
      description: trimmed(categoryData.description)
    });
    setCategories((prev) => [...prev, created].sort(byName));
    return created;
  };

  const updateCategory = async (id, categoryData) => {
    const updated = await api.put(`/api/categories/${id}`, {
      name: categoryData.name.trim(),
      description: trimmed(categoryData.description)
    });
    setCategories((prev) => prev.map((c) => (c.id === id ? updated : c)).sort(byName));

    await refreshQuietly();
    return updated;
  };

  const deleteCategory = async (id) => {
    await api.delete(`/api/categories/${id}`);
    setCategories((prev) => prev.filter((c) => c.id !== id));
  };

  const addSupplier = async (supplierData) => {
    const created = await api.post("/api/suppliers", supplierPayload(supplierData));
    setSuppliers((prev) => [...prev, created].sort(byName));
    return created;
  };

  const updateSupplier = async (id, supplierData) => {
    const updated = await api.put(`/api/suppliers/${id}`, supplierPayload(supplierData));
    setSuppliers((prev) => prev.map((s) => (s.id === id ? updated : s)).sort(byName));

    await refreshQuietly();
    return updated;
  };

  const updateShop = async (details) => {
    const saved = await api.put("/api/shop", {
      name: details.name?.trim(),
      registration_number: trimmed(details.registration_number),
      address: trimmed(details.address),
      phone: trimmed(details.phone),
      email: trimmed(details.email)
    });
    setShop(saved);
    return saved;
  };

  const deleteSupplier = async (id) => {
    await api.delete(`/api/suppliers/${id}`);
    setSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, is_active: false } : s)));
  };

  const recordMovement = async ({
    product_id,
    movement_type,
    quantity,
    supplier_id,
    unit_cost,
    reference,
    reason,
    note,
    manufacturing_date,
    expiry_date,
    batch_id
  }) => {
    const isStockIn = movement_type === "stock_in";
    const hasCost = unit_cost !== "" && unit_cost !== null && unit_cost !== undefined && !Number.isNaN(Number(unit_cost));

    const movement = await api.post("/api/movements", {
      product_id,
      movement_type,
      quantity: parseInt(quantity, 10),
      supplier_id: isStockIn ? supplier_id || null : null,
      unit_cost: isStockIn && hasCost ? Number(unit_cost) : null,
      reference: trimmed(reference),
      reason: trimmed(reason),
      note: trimmed(note),

      manufacturing_date: isStockIn && manufacturing_date ? manufacturing_date : null,
      expiry_date: isStockIn && expiry_date ? expiry_date : null,
      batch_id: !isStockIn && batch_id ? batch_id : null
    });

    setMovements((prev) => [movement, ...prev]);

    Promise.all([api.get(`/api/products/${product_id}`), refreshAlerts()])
      .then(([product]) => setProducts((prev) => prev.map((p) => (p.id === product.id ? product : p))))
      .catch(() => refreshQuietly().catch(() => {}));

    return movement;
  };

  const receiveDeliveryOrder = async (payload) => {
    const order = await api.post("/api/delivery-orders", payload);
    refreshQuietly().catch(() => {});
    return order;
  };

  const finishDeliveryOrder = async (orderId) => {
    const order = await api.post(`/api/delivery-orders/${orderId}/finish`);
    refreshQuietly().catch(() => {});
    return order;
  };

  const confirmAssistantAction = async (actionId) => {
    const result = await api.post(`/api/assistant/actions/${actionId}/confirm`);

    refreshQuietly().catch(() => {});
    return result;
  };

  const cancelAssistantAction = (actionId) => api.post(`/api/assistant/actions/${actionId}/cancel`);

  const acknowledgeAlert = async (alertId) => {
    const updated = await api.post(`/api/alerts/${alertId}/acknowledge`);
    setAlerts((prev) => prev.map((a) => (a.id === alertId ? updated : a)));
    return updated;
  };

  return (
    <InventoryContext.Provider
      value={{
        products,
        setProducts,
        categories,
        setCategories,
        suppliers,
        setSuppliers,
        movements,
        setMovements,
        alerts,
        setAlerts,
        shop,
        updateShop,
        dataLoading,
        dataError,
        reloadAll,
        addProduct,
        updateProduct,
        deleteProduct,
        addCategory,
        updateCategory,
        deleteCategory,
        addSupplier,
        updateSupplier,
        deleteSupplier,
        recordMovement,
        receiveDeliveryOrder,
        finishDeliveryOrder,
        confirmAssistantAction,
        cancelAssistantAction,
        acknowledgeAlert
      }}
    >
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory() {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error("useInventory must be used within an InventoryProvider");
  }
  return context;
}
