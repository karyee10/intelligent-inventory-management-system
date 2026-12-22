import { createBrowserRouter, RouterProvider, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ChatProvider } from "./context/ChatContext";
import { InventoryProvider } from "./context/InventoryContext";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { Layout } from "./components/Layout";
import { LoadingSpinner } from "./components/LoadingSpinner";

import { Dashboard } from "./pages/Dashboard";
import { Products } from "./pages/Products";
import { ProductForm } from "./pages/ProductForm";
import { ProductDetail } from "./pages/ProductDetail";
import { Categories } from "./pages/Categories";
import { CategoryForm } from "./pages/CategoryForm";
import { Suppliers } from "./pages/Suppliers";
import { SupplierForm } from "./pages/SupplierForm";
import { Movements } from "./pages/Movements";
import { MovementDetail } from "./pages/MovementDetail";
import { MovementForm } from "./pages/MovementForm";
import { DeliveryOrders } from "./pages/DeliveryOrders";
import { DeliveryOrderForm } from "./pages/DeliveryOrderForm";
import { DeliveryOrderDetail } from "./pages/DeliveryOrderDetail";
import { Alerts } from "./pages/Alerts";
import { AlertDetail } from "./pages/AlertDetail";
import { AiAssistant } from "./pages/AiAssistant";
import { Settings } from "./pages/Settings";
import { SetPassword } from "./pages/SetPassword";
import { SignIn } from "./pages/SignIn";

import "./App.css";

function AppRoutes() {
  return (
    <Routes>
      <Route path="/delivery-orders/*" element={<Navigate to="/movements/delivery-orders" replace />} />

      <Route
        path="/"
        element={<Layout />}
      >
        <Route index element={<Dashboard />} />
        <Route path="products" element={<Products />} />
        <Route path="products/new" element={<ProductForm />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="products/:id/edit" element={<ProductForm />} />
        <Route path="categories" element={<Categories />} />
        <Route path="categories/new" element={<CategoryForm />} />
        <Route path="categories/:id/edit" element={<CategoryForm />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="suppliers/new" element={<SupplierForm />} />
        <Route path="suppliers/:id/edit" element={<SupplierForm />} />
        <Route path="movements" element={<Movements />} />
        <Route path="movements/new" element={<MovementForm />} />
        <Route path="movements/:id" element={<MovementDetail />} />

        <Route path="movements/delivery-orders" element={<DeliveryOrders />} />
        <Route path="movements/delivery-orders/new" element={<DeliveryOrderForm />} />
        <Route path="movements/delivery-orders/:id" element={<DeliveryOrderDetail />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="alerts/:id" element={<AlertDetail />} />
        <Route path="ai-assistant" element={<AiAssistant />} />
        <Route path="settings" element={<Settings />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function SignedInGate() {
  const { status, user } = useAuth();
  if (status === "checking") {
    return (
      <div className="signin-page">
        <LoadingSpinner message="Opening your inventory…" />
      </div>
    );
  }
  if (status !== "signed-in") return <SignIn />;
  if (user?.must_change_password) return <SetPassword />;
  return (
    <InventoryProvider>
      <ChatProvider>
        <ConfirmProvider>
          <AppRoutes />
        </ConfirmProvider>
      </ChatProvider>
    </InventoryProvider>
  );
}

const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <AuthProvider>
        <SignedInGate />
      </AuthProvider>
    ),
  },
]);

function App() {
  return <RouterProvider router={router} />;
}

export default App;
