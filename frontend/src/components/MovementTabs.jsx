import { NavLink } from "react-router-dom";
import { Icon } from "./Icon";

const TABS = [
  { to: "/movements", end: true, icon: "movements", label: "All Movements", hint: "Every stock in, out and adjustment" },
  { to: "/movements/delivery-orders", icon: "truck", label: "Delivery Orders", hint: "Many products on one delivery note" },
];

export function MovementTabs() {
  return (
    <nav className="view-tabs" aria-label="Stock movement views">
      {TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} title={tab.hint} className={({ isActive }) => `view-tab ${isActive ? "is-active" : ""}`.trim()}>
          <Icon name={tab.icon} size={16} />
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
