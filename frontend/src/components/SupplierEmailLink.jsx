import { useMemo } from "react";

import { useAuth } from "../context/AuthContext";
import { useInventory } from "../context/InventoryContext";
import { usePredictions } from "../hooks/usePredictions";
import { units } from "../utils/prediction";

const NEEDS_REORDER = new Set(["out", "low"]);

function reorderDraft({ supplier, products, predictionFor, senderName, shop }) {
  const items = products
    .filter((p) => p.supplier_id === supplier.id && NEEDS_REORDER.has(p.stock_status))
    .map((p) => {
      const target = p.max_stock_level > 0 ? p.max_stock_level : p.min_stock_level;
      const quantity = predictionFor[p.id]?.suggested_order || Math.max(target - p.quantity, 1);
      return `${p.name} (${p.sku}): ${units(quantity, p.unit)}`;
    });
  const greeting = `Dear ${supplier.contact_person?.trim() || supplier.name},`;
  const signature = ["Thank you,", senderName, shop?.name, shop?.phone && `Tel: ${shop.phone}`, shop?.email].filter(Boolean).join("\n");
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  if (!items.length) {
    return { subject: `Enquiry – ${date}`, body: `${greeting}\n\n\n\n${signature}` };
  }
  return {
    subject: `Restock order request – ${date}`,
    body: [
      greeting,
      "",
      "We would like to order the following items:",
      "",
      ...items.map((line) => `- ${line}`),
      "",
      "Please confirm availability, the total price and the expected delivery date.",
      "",
      signature,
    ].join("\n"),
  };
}

function gmailCompose({ to, subject, body, account }) {
  const params = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  if (account?.includes("@")) params.set("authuser", account.trim());
  return `https://mail.google.com/mail/?${params}`;
}

export function SupplierEmailLink({ supplier, className, children }) {
  const { user } = useAuth();
  const { products, shop } = useInventory();
  const { data: predictions } = usePredictions();

  const predictionFor = useMemo(
    () => Object.fromEntries((predictions || []).map((r) => [r.product_id, r])),
    [predictions]
  );
  const href = useMemo(() => {
    const draft = reorderDraft({ supplier, products, predictionFor, senderName: user?.full_name, shop });
    return gmailCompose({ to: supplier.email, subject: draft.subject, body: draft.body, account: user?.email });
  }, [supplier, products, predictionFor, user, shop]);

  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Opens a reorder email in Gmail, ready to edit and send"
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </a>
  );
}
