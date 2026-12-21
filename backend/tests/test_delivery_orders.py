"""Tests for delivery orders and reading delivery notes."""

import pytest
from bson import ObjectId

from app.delivery_scan import clean_date, match_product, match_supplier, name_similarity, whole_quantity
from app.models.delivery_order import DeliveryOrderCreate
from app.routers.delivery_orders import _number_key

NESTLE, F_N = ObjectId(), ObjectId()
PRODUCTS = [
    {"_id": ObjectId(), "sku": "BEV-MILO-1KG", "name": "Milo Activ-Go 1kg Tin", "supplier_id": NESTLE},
    {"_id": ObjectId(), "sku": "BEV-NES-500", "name": "Nescafe Classic 500g", "supplier_id": NESTLE},
    {"_id": ObjectId(), "sku": "DRK-100P-325", "name": "100 Plus Isotonic 325ml Can", "supplier_id": F_N},
]


def test_a_code_equal_to_a_sku_is_an_exact_match_whatever_the_punctuation():
    product, how = match_product({"item_code": "bev milo 1kg", "description": "Chocolate drink"}, PRODUCTS)
    assert how == "exact" and product["sku"] == "BEV-MILO-1KG"


def test_a_close_name_is_a_likely_match():
    product, how = match_product({"description": "MILO ACTIV GO TIN 1KG"}, PRODUCTS)
    assert how == "likely" and product["sku"] == "BEV-MILO-1KG"


def test_an_unknown_line_matches_nothing():
    product, how = match_product({"description": "Colgate Toothpaste 150g"}, PRODUCTS)
    assert product is None and how == "none"


def test_supplier_names_match_without_company_suffixes():
    suppliers = [{"_id": NESTLE, "name": "Nestle Products"}, {"_id": F_N, "name": "F&N Beverages"}]
    assert match_supplier("NESTLE PRODUCTS SDN. BHD.", suppliers)["_id"] == NESTLE
    assert match_supplier("Dutch Lady Milk Industries Berhad", suppliers) is None
    assert match_supplier(None, suppliers) is None


def test_name_similarity_ignores_word_order_and_case():
    assert name_similarity("Nescafe Classic 500g", "CLASSIC NESCAFE 500G") == 1


def test_dates_and_quantities_read_by_the_ai_are_checked():
    assert clean_date("2026-09-31") is None
    assert clean_date("2026-09-15T00:00:00") == "2026-09-15"
    assert whole_quantity(24.0) == 24
    assert whole_quantity(2.5) is None
    assert whole_quantity(0) is None


def test_the_do_number_is_compared_without_case_or_spacing():
    assert _number_key("do 1001") == _number_key("DO-1001")


def test_a_delivery_order_needs_a_product_and_a_number():
    with pytest.raises(ValueError, match="at least one product"):
        DeliveryOrderCreate(do_number="DO-1", supplier_id=str(NESTLE), items=[])
    assert DeliveryOrderCreate(do_number="   ", supplier_id=str(NESTLE), items=[{"product_id": str(ObjectId()), "quantity": 1}])
    with pytest.raises(ValueError):
        DeliveryOrderCreate(do_number="DO-1", supplier_id=str(NESTLE), items=[{"product_id": str(ObjectId()), "quantity": 0}])


import io
import zipfile

from app.delivery_scan import DocumentUnreadable, csv_text, docx_text, xlsx_text
from app.models.delivery_order import DocumentUpload
from app.routers.delivery_orders import document_type

S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'


def _zip(files: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, text in files.items():
            archive.writestr(name, text)
    return buffer.getvalue()


def test_a_workbook_is_read_as_rows_with_dates_as_dates():
    book = _zip({
        "xl/workbook.xml": f'<workbook {S} {R}><sheets><sheet name="DO" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        "xl/sharedStrings.xml": f'<sst {S}><si><t>Item</t></si><si><t>Qty</t></si><si><t>Expiry</t></si><si><t>Milo 1kg</t></si></sst>',
        "xl/styles.xml": f'<styleSheet {S}><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>'
        '<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
        "xl/worksheets/sheet1.xml": f'<worksheet {S}><sheetData>'
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
        '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>24</v></c><c r="C2" s="1"><v>46599</v></c></row>'
        '</sheetData></worksheet>',
    })
    text = xlsx_text(book)
    assert "Item | Qty | Expiry" in text
    assert "Milo 1kg | 24 | 2027-07-31" in text


def test_a_word_file_keeps_its_table_rows():
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    cell = lambda t: f"<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>"
    document = _zip({
        "word/document.xml": f"<w:document {w}><w:body>"
        "<w:p><w:r><w:t>DELIVERY ORDER DO-7</w:t></w:r></w:p>"
        f"<w:tbl><w:tr>{cell('Nescafe 500g')}{cell('12')}</w:tr></w:tbl>"
        "</w:body></w:document>"
    })
    assert docx_text(document) == "DELIVERY ORDER DO-7\nNescafe 500g | 12"


def test_csv_and_broken_files():
    assert csv_text("Item,Qty\r\nMilo,24\r\n,\r\n".encode()) == "Item | Qty\nMilo | 24"
    with pytest.raises(DocumentUnreadable):
        xlsx_text(b"not a zip")


def test_the_type_is_known_from_the_name_when_the_browser_does_not_say():
    upload = lambda name, kind: DocumentUpload(file_name=name, content_type=kind, data="")
    assert document_type(upload("do.csv", "application/vnd.ms-excel")) == "text/csv"
    assert document_type(upload("DO.XLSX", "")) .endswith("spreadsheetml.sheet")
    assert document_type(upload("do.xls", "application/vnd.ms-excel")) is None
    assert document_type(upload("photo.jpg", "image/jpg")) == "image/jpeg"


from app.routers.delivery_orders import next_in_sequence


def test_numbering_continues_the_shops_own_sequence():
    assert next_in_sequence([], 2026) == "DO-2026-0001"
    assert next_in_sequence(["DO-2026-0001", "do-2026-0002", "FN-DO-55402", "DO-2025-0099"], 2026) == "DO-2026-0003"
    assert next_in_sequence(["DO-2026-9999"], 2026) == "DO-2026-10000"
