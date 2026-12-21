import { api } from "../api/client";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SCAN_TIMEOUT_MS = 120000;

const TYPE_BY_EXTENSION = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const ACCEPTED_FILES = ".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.xlsx,.csv,.docx,image/*";
export const FILE_KINDS = "PDF, photo, Excel (.xlsx, .csv) or Word (.docx)";

const extensionOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

export function fileKind(name) {
  const extension = extensionOf(name);
  if (extension === "pdf") return "PDF";
  if (["xlsx", "csv"].includes(extension)) return "Excel";
  if (extension === "docx") return "Word";
  return "Photo";
}

export function fileProblem(file) {
  const extension = extensionOf(file.name);
  if (["xls", "doc"].includes(extension)) {
    return "That is an older Excel or Word file. Open it and save it as .xlsx or .docx, then upload it again.";
  }
  if (!TYPE_BY_EXTENSION[extension] && !file.type.startsWith("image/")) {
    return `Upload the delivery note as a ${FILE_KINDS}.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `That file is ${(file.size / 1024 / 1024).toFixed(1)}MB. Upload one under 8MB.`;
  }
  return null;
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.readAsDataURL(file);
  });
}

export async function scanFile(file) {
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const data = await readAsDataUrl(file);
  return api.post(
    "/api/delivery-orders/scan",
    {
      file_name: file.name,
      content_type: TYPE_BY_EXTENSION[extensionOf(file.name)] || file.type,
      data,
    },
    { timeoutMs: SCAN_TIMEOUT_MS }
  );
}

const today = () => new Date().toLocaleDateString("en-CA");

export function receiveBlockers(result, { products = [], movements = [] } = {}) {
  const blockers = [];
  if (!result.supplier_id) blockers.push("the supplier needs choosing");
  if (!result.items.length) blockers.push("no product lines were found");
  const unmatched = result.items.filter((item) => !item.product_id).length;
  if (unmatched) blockers.push(`${unmatched} line${unmatched === 1 ? "" : "s"} did not match a product`);
  const noQuantity = result.items.filter((item) => item.product_id && !item.quantity).length;
  if (noQuantity) blockers.push(`${noQuantity} line${noQuantity === 1 ? " has" : "s have"} no quantity`);
  if (result.items.some((item) => item.expiry_date && item.expiry_date < today())) blockers.push("an expiry date has already passed");

  const unusual = result.items.filter(
    (item) => item.product_id && !suppliedBefore(products.find((p) => p.id === item.product_id), result.supplier_id, movements)
  ).length;
  if (unusual) blockers.push(`${unusual} product${unusual === 1 ? " has" : "s have"} never come from this supplier`);
  return blockers;
}

export function orderFromScan(result, products) {
  const asDate = (value) => (value ? `${value}T00:00:00` : null);
  return {
    do_number: result.do_number,
    supplier_id: result.supplier_id,
    delivery_date: result.delivery_date && result.delivery_date <= today() ? asDate(result.delivery_date) : null,
    note: null,
    document_id: result.document_id,
    items: result.items.map((item) => ({
      product_id: item.product_id,
      quantity: item.quantity,
      unit_cost: item.unit_cost ?? products.find((p) => p.id === item.product_id)?.unit_cost ?? null,
      manufacturing_date: item.manufacturing_date && item.manufacturing_date <= today() ? asDate(item.manufacturing_date) : null,
      expiry_date: asDate(item.expiry_date),
    })),
  };
}

export function suppliedBefore(product, supplierId, movements) {
  if (!product || !supplierId) return true;
  if (product.supplier_id === supplierId) return true;
  return movements.some((m) => m.product_id === product.id && m.movement_type === "stock_in" && m.supplier_id === supplierId);
}
