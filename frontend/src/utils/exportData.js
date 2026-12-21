const BRAND = "Intelligent Inventory Management System";
const NAVY = "0A4174";
const TONE_COLOURS = { critical: "B3261E", warning: "B45309", good: "2E7D4F" };

function letterhead(shop) {
  const contact = [
    shop?.registration_number && `Reg. No. ${shop.registration_number}`,
    shop?.address?.replace(/\s*\n\s*/g, ", "),
    shop?.phone && `Tel ${shop.phone}`,
    shop?.email,
  ].filter(Boolean);
  return { name: shop?.name || BRAND, contact: contact.join(" · ") };
}

function calendarDate(value) {
  if (!value) return null;
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

function moment(value) {
  if (!value) return null;
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

function toDate(value, type) {
  return type === "date" ? calendarDate(value) : moment(value);
}

const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function displayDate(date, withTime) {
  if (!date) return "";
  const day = `${pad(date.getDate())} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  if (!withTime) return day;
  const hours = date.getHours() % 12 || 12;
  return `${day}, ${hours}:${pad(date.getMinutes())} ${date.getHours() < 12 ? "am" : "pm"}`;
}

function displayValue(raw, type) {
  if (raw === null || raw === undefined || raw === "") return "";
  switch (type) {
    case "money":
      return `RM ${Number(raw).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case "integer":
      return Number(raw).toLocaleString("en-MY", { maximumFractionDigits: 0 });
    case "number":
      return Number(raw).toLocaleString("en-MY");
    case "date":
      return displayDate(calendarDate(raw), false);
    case "datetime":
      return displayDate(moment(raw), true);
    default:
      return String(raw);
  }
}

function stampForFilename(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function save(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function forExcel(date) {
  if (!date) return null;
  return new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds())
  );
}

const EXCEL_FORMATS = {
  money: '"RM" #,##0.00',
  integer: "#,##0",
  number: "#,##0.##",
  date: "dd mmm yyyy",
  datetime: "dd mmm yyyy, h:mm AM/PM",
};

async function buildWorkbook({ title, subtitle, details = [], totals, columns, rows, shop, now = new Date() }) {
  const head = letterhead(shop);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = head.name;
  workbook.created = now;

  const sheet = workbook.addWorksheet(title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), {
    views: [{ showGridLines: true }],
  });
  const lastColumn = columns.length;

  sheet.addRow([head.name]).font = { bold: true, size: 10, color: { argb: "FF334155" } };
  if (head.contact) sheet.addRow([head.contact]).font = { size: 9, color: { argb: "FF64748B" } };
  sheet.addRow([title]).font = { bold: true, size: 14, color: { argb: `FF${NAVY}` } };
  sheet.addRow([`Exported ${displayDate(now, true)} · ${rows.length} record${rows.length === 1 ? "" : "s"}`]).font = {
    size: 9,
    color: { argb: "FF64748B" },
  };
  if (subtitle) sheet.addRow([subtitle]).font = { size: 9, color: { argb: "FF64748B" } };
  for (const [label, value, type] of details) {
    const row = sheet.addRow([label, (type ? displayValue(value, type) : value) ?? ""]);
    row.getCell(1).font = { bold: true, size: 10 };
  }
  sheet.addRow([]);

  const header = sheet.addRow(columns.map((c) => c.header));
  const headerRowNumber = header.number;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${NAVY}` } };
    cell.alignment = { vertical: "middle" };
    cell.border = { bottom: { style: "thin", color: { argb: `FF${NAVY}` } } };
  });
  header.height = 20;
  sheet.views = [{ state: "frozen", ySplit: headerRowNumber, showGridLines: true }];
  sheet.autoFilter = { from: { row: headerRowNumber, column: 1 }, to: { row: headerRowNumber, column: lastColumn } };

  for (const item of rows) {
    const values = columns.map((column) => {
      const raw = column.value(item);
      if (raw === null || raw === undefined || raw === "") return null;
      if (column.type === "date" || column.type === "datetime") return forExcel(toDate(raw, column.type));
      if (["money", "integer", "number"].includes(column.type)) {
        const number = Number(raw);
        return Number.isFinite(number) ? number : String(raw);
      }

      return String(raw);
    });
    const row = sheet.addRow(values);
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      if (EXCEL_FORMATS[column.type]) cell.numFmt = EXCEL_FORMATS[column.type];
      if (["money", "integer", "number"].includes(column.type)) cell.alignment = { horizontal: "right" };
      const tone = column.tone?.(item);
      if (tone && TONE_COLOURS[tone]) cell.font = { bold: true, color: { argb: `FF${TONE_COLOURS[tone]}` } };
    });
  }

  if (totals) {
    const row = sheet.addRow(
      columns.map((column, index) => (index === 0 ? "Total" : totals[column.header] ?? null))
    );
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      cell.font = { bold: true };
      cell.border = { top: { style: "thin", color: { argb: `FF${NAVY}` } } };
      if (EXCEL_FORMATS[column.type] && index > 0) cell.numFmt = EXCEL_FORMATS[column.type];
      if (["money", "integer", "number"].includes(column.type)) cell.alignment = { horizontal: "right" };
    });
  }

  columns.forEach((column, index) => {
    const longest = Math.max(
      column.header.length,
      ...rows.slice(0, 500).map((item) => displayValue(column.value(item), column.type).length)
    );
    sheet.getColumn(index + 1).width = column.width || Math.min(Math.max(longest + 2, 8), 48);
  });

  return workbook;
}

export async function exportExcel(options) {
  const workbook = await buildWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  save(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `${options.filename}_${stampForFilename(options.now)}.xlsx`
  );
}

const hex = (value) => [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];

async function buildPdf({ title, subtitle, details = [], totals, columns: allColumns, rows, shop, now = new Date(), orientation }) {
  const head = letterhead(shop);
  const columns = allColumns.filter((column) => column.pdf !== false);
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: orientation || (columns.length > 6 ? "landscape" : "portrait"), unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 36;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text(head.name.toUpperCase(), margin, margin);
  let top = margin;
  if (head.contact) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const lines = doc.splitTextToSize(head.contact, pageWidth - margin * 2).slice(0, 2);
    doc.text(lines, margin, margin + 11);
    top += lines.length * 9 + 2;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...hex(NAVY));
  doc.text(title, margin, top + 22);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  const exported = `Exported ${displayDate(now, true)} · ${rows.length} record${rows.length === 1 ? "" : "s"}`;
  doc.text(subtitle ? `${subtitle} · ${exported}` : exported, margin, top + 38);

  let y = top + 52;

  if (details.length) {
    const columnWidth = (pageWidth - margin * 2) / 2;
    details.forEach(([label, raw, type], index) => {
      const value = type ? displayValue(raw, type) : raw;
      const x = margin + (index % 2) * columnWidth;
      const lineY = y + 4 + Math.floor(index / 2) * 15;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      doc.text(`${label}:`, x, lineY);
      doc.setFont("helvetica", "normal");
      doc.text(String(value ?? "—"), x + 88, lineY, { maxWidth: columnWidth - 96 });
    });
    y += Math.ceil(details.length / 2) * 15 + 10;
  }

  const numeric = (column) => ["money", "integer", "number"].includes(column.type);
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: margin + 12 },
    head: [columns.map((c) => c.header)],
    body: rows.map((item) => columns.map((column) => displayValue(column.value(item), column.type))),
    foot: totals
      ? [columns.map((column, index) => (index === 0 ? "Total" : displayValue(totals[column.header], column.type)))]
      : undefined,
    showFoot: "lastPage",
    footStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: "bold" },
    styles: { font: "helvetica", fontSize: columns.length > 9 ? 7 : 8, cellPadding: 4, overflow: "linebreak", textColor: [30, 41, 59] },
    headStyles: { fillColor: hex(NAVY), textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 250, 252] },

    columnStyles: Object.fromEntries(
      columns.map((column, index) => [
        index,
        numeric(column) ? { halign: "right", cellWidth: "wrap" } : column.type === "date" ? { cellWidth: "wrap" } : {},
      ])
    ),
    didParseCell: (data) => {
      const column = columns[data.column.index];

      if ((data.section === "head" || data.section === "foot") && numeric(column)) data.cell.styles.halign = "right";
      if (data.section !== "body") return;
      const tone = column.tone?.(rows[data.row.index]);
      if (tone && TONE_COLOURS[tone]) {
        data.cell.styles.textColor = hex(TONE_COLOURS[tone]);
        data.cell.styles.fontStyle = "bold";
      }
    },
    didDrawPage: () => {
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(`${title} · ${displayDate(now, false)}`, margin, pageHeight - margin + 8);
    },
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`Page ${page} of ${pages}`, pageWidth - margin, pageHeight - margin + 8, { align: "right" });
  }
  return doc;
}

export async function exportPdf(options) {
  const doc = await buildPdf(options);
  save(doc.output("blob"), `${options.filename}_${stampForFilename(options.now)}.pdf`);
}
