"""Read a delivery note with AI and match it to the records."""

import csv
import io
import re
import zipfile
from datetime import date, timedelta
from difflib import SequenceMatcher
from xml.etree import ElementTree

from google.genai import types
from pydantic import BaseModel

from app.assistant import AssistantUnavailable, _get_client, generate
from app.config import settings


class _ReadLine(BaseModel):
    description: str
    item_code: str | None = None
    quantity: float | None = None
    unit_price: float | None = None
    manufacturing_date: str | None = None
    expiry_date: str | None = None


class _ReadNote(BaseModel):
    is_delivery_document: bool
    do_number: str | None = None
    supplier_name: str | None = None
    delivery_date: str | None = None
    lines: list[_ReadLine] = []


INSTRUCTION = """You read delivery orders, delivery notes, goods received notes and supplier invoices for a shop's inventory system.

Read the document exactly as printed. Do not guess or invent anything: if a value is not printed, leave it null.
- is_delivery_document: false if this is not a delivery order, delivery note, packing list or invoice for goods.
- do_number: the delivery order / DO / delivery note number. If there is none, use the invoice number.
- supplier_name: the company that sent the goods (the letterhead), not the shop receiving them.
- delivery_date: the date on the document, as YYYY-MM-DD.
- lines: one entry per product line, in the order printed. Skip subtotal, tax, discount and delivery charge lines.
  - description: the product name as printed.
  - item_code: the item code, SKU or product code printed for the line, if any.
  - quantity: the quantity delivered, as a number of units.
  - unit_price: the price per unit, if printed. Not the line total.
  - manufacturing_date and expiry_date: only if printed for that line, as YYYY-MM-DD.
Dates written like 05/09/2026 are day/month/year (Malaysia)."""


async def read_document(data: bytes, content_type: str) -> _ReadNote:
    """Ask Gemini to read the document into the fixed shape above."""
    client = _get_client()
    if content_type in TEXT_FORMATS:
        text = TEXT_FORMATS[content_type](data)
        if not text.strip():
            raise DocumentUnreadable("That file has no text or rows in it.")
        document = types.Part(text=f"The document, converted to text (cells separated by |):\n\n{text[:MAX_TEXT]}")
    else:
        document = types.Part.from_bytes(data=data, mime_type=content_type)
    response = await generate(
        client,
        model=settings.gemini_model,
        contents=[types.Content(role="user", parts=[document, types.Part(text="Read this delivery document.")])],
        config=types.GenerateContentConfig(
            system_instruction=INSTRUCTION,
            temperature=0,
            response_mime_type="application/json",
            response_schema=_ReadNote,
        ),
    )
    if response.parsed is None:
        try:
            return _ReadNote.model_validate_json(response.text or "")
        except ValueError:
            raise AssistantUnavailable("The AI could not read that document. Try a clearer photo or the PDF.")
    return response.parsed


MAX_TEXT = 60_000
MAX_ROWS = 400


class DocumentUnreadable(Exception):
    """The file is not a readable spreadsheet or document."""


_SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_DATE_FORMAT_IDS = set(range(14, 23)) | {27, 30, 36, 45, 46, 47, 50, 57}


def _zip(data: bytes) -> zipfile.ZipFile:
    try:
        return zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise DocumentUnreadable("That file could not be opened. Save it as .xlsx or .docx and try again.")


def _column_index(reference: str) -> int:
    letters = "".join(ch for ch in reference if ch.isalpha())
    index = 0
    for ch in letters:
        index = index * 26 + (ord(ch.upper()) - 64)
    return index - 1


def xlsx_text(data: bytes) -> str:
    """Every sheet of a workbook as rows of cells, with dates written as dates."""
    book = _zip(data)
    names = set(book.namelist())

    shared: list[str] = []
    if "xl/sharedStrings.xml" in names:
        for item in ElementTree.fromstring(book.read("xl/sharedStrings.xml")).iter(f"{_SHEET}si"):
            shared.append("".join(t.text or "" for t in item.iter(f"{_SHEET}t")))

    date_styles: set[int] = set()
    if "xl/styles.xml" in names:
        styles = ElementTree.fromstring(book.read("xl/styles.xml"))
        custom_dates = {
            int(fmt.get("numFmtId"))
            for fmt in styles.iter(f"{_SHEET}numFmt")
            if re.search(r"[dmy]", re.sub(r'"[^"]*"|\[[^\]]*\]', "", fmt.get("formatCode", "").lower()))
        }
        cell_formats = styles.find(f"{_SHEET}cellXfs")
        for index, xf in enumerate(cell_formats if cell_formats is not None else []):
            fmt = int(xf.get("numFmtId", 0))
            if fmt in _DATE_FORMAT_IDS or fmt in custom_dates:
                date_styles.add(index)

    sheets: list[tuple[str, str]] = []
    try:
        workbook = ElementTree.fromstring(book.read("xl/workbook.xml"))
        rels = ElementTree.fromstring(book.read("xl/_rels/workbook.xml.rels"))
        targets = {rel.get("Id"): rel.get("Target") for rel in rels}
        for sheet in workbook.iter(f"{_SHEET}sheet"):
            target = targets.get(sheet.get(f"{_REL}id"), "")
            path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
            sheets.append((sheet.get("name", "Sheet"), path))
    except (KeyError, ElementTree.ParseError):
        raise DocumentUnreadable("That spreadsheet could not be read. Save it again as .xlsx and try again.")

    out: list[str] = []
    for name, path in sheets:
        if path not in names:
            continue
        rows = []
        for row in ElementTree.fromstring(book.read(path)).iter(f"{_SHEET}row"):
            cells: dict[int, str] = {}
            for cell in row.iter(f"{_SHEET}c"):
                kind = cell.get("t")
                value = cell.find(f"{_SHEET}v")
                raw = value.text if value is not None else None
                if kind == "s" and raw is not None:
                    text = shared[int(raw)] if int(raw) < len(shared) else ""
                elif kind == "inlineStr":
                    text = "".join(t.text or "" for t in cell.iter(f"{_SHEET}t"))
                elif raw is None:
                    continue
                elif int(cell.get("s", 0)) in date_styles:
                    try:
                        text = (date(1899, 12, 30) + timedelta(days=float(raw))).isoformat()
                    except (ValueError, OverflowError):
                        text = raw
                else:
                    text = raw[:-2] if raw.endswith(".0") else raw
                if text.strip():
                    cells[_column_index(cell.get("r", "A"))] = text.strip()
            if cells:
                rows.append(" | ".join(cells.get(i, "") for i in range(max(cells) + 1)))
            if len(rows) >= MAX_ROWS:
                break
        if rows:
            out.append(f"Sheet: {name}\n" + "\n".join(rows))
    return "\n\n".join(out)


def csv_text(data: bytes) -> str:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = data.decode("cp1252")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
    rows = list(csv.reader(io.StringIO(text)))[:MAX_ROWS]
    return "\n".join(" | ".join(cell.strip() for cell in row) for row in rows if any(cell.strip() for cell in row))


def docx_text(data: bytes) -> str:
    """A Word document's paragraphs and tables, in order, one table row a line."""
    document = _zip(data)
    try:
        root = ElementTree.fromstring(document.read("word/document.xml"))
    except (KeyError, ElementTree.ParseError):
        raise DocumentUnreadable("That Word file could not be read. Save it again as .docx and try again.")
    body = root.find(f"{_WORD}body")
    lines: list[str] = []

    def text_of(element) -> str:
        return "".join(t.text or "" for t in element.iter(f"{_WORD}t")).strip()

    for block in body if body is not None else []:
        if block.tag == f"{_WORD}p":
            text = text_of(block)
            if text:
                lines.append(text)
        elif block.tag == f"{_WORD}tbl":
            for row in block.iter(f"{_WORD}tr"):
                cells = [text_of(cell) for cell in row.findall(f"{_WORD}tc")]
                if any(cells):
                    lines.append(" | ".join(cells))
    return "\n".join(lines)


XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
TEXT_FORMATS = {XLSX: xlsx_text, "text/csv": csv_text, DOCX: docx_text}


def _code(value: str | None) -> str:
    """A code compared without case, spaces or punctuation: "mlk-1l" = "MLK 1L"."""
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def _words(value: str | None) -> set[str]:
    return {word for word in re.findall(r"[a-z0-9]+", (value or "").lower()) if len(word) > 1 or word.isdigit()}


def name_similarity(a: str, b: str) -> float:
    """How alike two product names are, from 0 to 1."""
    words_a, words_b = _words(a), _words(b)
    shared = len(words_a & words_b) / max(len(words_a | words_b), 1)
    letters = SequenceMatcher(None, " ".join(sorted(words_a)), " ".join(sorted(words_b))).ratio()
    return max(shared, letters)


LIKELY = 0.6


def match_product(line: dict, products: list[dict], supplier_id=None) -> tuple[dict | None, str]:
    """The product a line is, and how sure: "exact", "likely" or "none"."""
    code = _code(line.get("item_code"))
    if code:
        for product in products:
            if _code(product.get("sku")) == code:
                return product, "exact"

    best, best_score = None, 0.0
    for product in products:
        score = name_similarity(line.get("description") or "", product.get("name") or "")
        if code and code in _code(product.get("name")):
            score = max(score, 0.75)
        if supplier_id is not None and product.get("supplier_id") == supplier_id:
            score += 0.05
        if score > best_score:
            best, best_score = product, score
    if best is not None and best_score >= LIKELY:
        return best, "likely"
    return None, "none"


def match_supplier(name: str | None, suppliers: list[dict]) -> dict | None:
    """The supplier whose name is closest to the letterhead, if close enough."""
    if not name:
        return None
    noise = {"sdn", "bhd", "berhad", "enterprise", "trading", "co", "ltd", "plt", "the"}

    def clean(value):
        return " ".join(word for word in re.findall(r"[a-z0-9]+", value.lower()) if word not in noise)

    target = clean(name)
    best, best_score = None, 0.0
    for supplier in suppliers:
        candidate = clean(supplier.get("name") or "")
        if not candidate:
            continue
        score = SequenceMatcher(None, target, candidate).ratio()
        if candidate in target or target in candidate:
            score = max(score, 0.9)
        if score > best_score:
            best, best_score = supplier, score
    return best if best_score >= 0.7 else None


def clean_date(value: str | None) -> str | None:
    """A YYYY-MM-DD date the AI gave, or None when it is not a real date."""
    if not value:
        return None
    try:
        return date.fromisoformat(value.strip()[:10]).isoformat()
    except ValueError:
        return None


def whole_quantity(value) -> int | None:
    """A quantity as a whole number of units, or None if there is not one."""
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number <= 0 or number != int(number):
        return None
    return int(number)
