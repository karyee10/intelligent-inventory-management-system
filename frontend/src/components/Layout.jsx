import { useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useInventory } from "../context/InventoryContext";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { LoadingSpinner } from "./LoadingSpinner";
import { ErrorMessage } from "./ErrorMessage";
import { PageErrorBoundary } from "./PageErrorBoundary";

export function Layout() {
  const { user, signOut } = useAuth();
  const { alerts, shop, dataLoading, dataError, reloadAll } = useInventory();

  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  const activeAlertsCount = alerts.filter((a) => a.status === "active").length;

  const navItems = [
    { to: "/", label: "Dashboard", icon: "dashboard" },
    { to: "/products", label: "Products", icon: "package" },
    { to: "/categories", label: "Categories", icon: "tag" },
    { to: "/suppliers", label: "Suppliers", icon: "supplier" },
    { to: "/movements", label: "Stock Movements", icon: "movements" },
    {
      to: "/alerts",
      label: "Real-Time Monitoring",
      icon: "bell",
      badge: activeAlertsCount > 0 ? activeAlertsCount : null
    },
    { to: "/ai-assistant", label: "AI Assistant", icon: "sparkles" }
  ];

  return (
    <div className="layout-container">

      <aside className="sidebar">
        <div className="sidebar-inner">
          <div className="sidebar-brand">
            <div className="brand-logo"><Logo size={20} /></div>
            <div className="brand-info">
              <h2>IIMS</h2>
              <span className="brand-shop" title={shop?.name || undefined}>{shop?.name || "SME Inventory AI"}</span>
            </div>
          </div>

          <nav className="sidebar-nav">
            <span className="nav-section-title">Menu</span>
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
              >
                <span className="nav-icon"><Icon name={item.icon} size={18} /></span>
                <span className="nav-label">{item.label}</span>
                {item.badge && (
                  <span className="nav-badge">{item.badge}</span>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="sidebar-footer">

            <NavLink to="/settings" className={({ isActive }) => `user-profile ${isActive ? "active" : ""}`}>
              <div className="user-avatar">{user?.full_name ? user.full_name.charAt(0).toUpperCase() : "U"}</div>
              <div className="user-details">
                <span className="user-name">{user?.full_name || "SME User"}</span>
                <span className="user-email">{user?.email}</span>
              </div>
              <Icon name="chevronRight" size={15} className="user-profile-chevron" />
            </NavLink>
            <button type="button" className="sidebar-signout" onClick={signOut}>
              <Icon name="logOut" size={16} /> Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="main-wrapper">
        <header className="top-header">
          <div className="header-left">
            <span className="app-tagline">Intelligent Inventory Management System</span>
          </div>
          <div className="header-right">
            <span className="header-date">
              <Icon name="calendar" /> {new Date().toLocaleDateString("en-MY", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
            </span>
          </div>
        </header>

        <main className="content-area">

          {dataLoading ? (
            <div className="page-container">
              <LoadingSpinner message="Loading your inventory…" />
            </div>
          ) : dataError ? (
            <div className="page-container">
              <ErrorMessage
                title="Could not reach the server"
                message={
                  /backend/i.test(dataError) ? dataError : `${dataError} Check that the backend is running, then try again.`
                }
                onRetry={reloadAll}
              />
            </div>
          ) : (
            <PageErrorBoundary key={pathname}>
              <Outlet />
            </PageErrorBoundary>
          )}
        </main>
      </div>
    </div>
  );
}
