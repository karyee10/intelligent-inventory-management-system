"""API endpoints for delivery orders: receiving many products on one delivery note."""

import base64
import binascii
import re
from datetime import date, datetime, time, timedelta

from bson import Binary, ObjectId
from fastapi import APIRouter, HTTPException, Query, Response, status
from pymongo.errors import DuplicateKeyError
from google.genai import errors as genai_errors

from app.assistant import AssistantUnavailable
from app.batches import batch_date_problem
from app.db import get_database
from app.delivery_scan import DocumentUnreadable, clean_date, match_product, match_supplier, read_document, whole_quantity
from app.inventory import now_utc, today_local
from app.models.common import Page
from app.models.delivery_order import (
    DOCUMENT_TYPES,
    MAX_DOCUMENT_BYTES,
    TYPE_BY_EXTENSION,
    DeliveryOrderCreate,
    DeliveryOrderResponse,
    DocumentUpload,
    NextNumber,
    ScanResult,
)
from app.models.movement import MovementCreate
from app.routers.movements import apply_movement
from app.utils import to_object_id

router = APIRouter(prefix="/api/delivery-orders", tags=["Delivery Orders"])

UNUSED_DOCUMENT_AGE = timedelta(days=1)
STALLED_AFTER = timedelta(minutes=2)


def _refuse(detail: str, code: int = status.HTTP_400_BAD_REQUEST):
    raise HTTPException(status_code=code, detail=detail)


def _number_key(value: str) -> str:
    """A DO number compared without case or spacing: "do 1001" = "DO-1001"."""
    return "".join(ch for ch in value.lower() if ch.isalnum())


NUMBER_DIGITS = 4


def next_in_sequence(numbers: list[str], year: int) -> str:
    """The next number in the shop's own sequence, DO-<year>-0001 upwards."""
    pattern = re.compile(rf"^DO-{year}-(\d+)$", re.IGNORECASE)
    highest = max((int(match.group(1)) for number in numbers if (match := pattern.match(number.strip()))), default=0)
    return f"DO-{year}-{highest + 1:0{NUMBER_DIGITS}d}"


async def next_do_number(database) -> str:
    year = today_local().year
    numbers = await database.delivery_orders.distinct("do_number", {"do_number": {"$regex": f"^DO-{year}-", "$options": "i"}})
    return next_in_sequence(numbers, year)


def order_view(document: dict) -> dict:
    items = []
    for line in document.get("items", []):
        items.append({
            **line,
            "product_id": str(line["product_id"]),
            "movement_id": str(line["movement_id"]) if line.get("received") and line.get("movement_id") else None,
        })
    return {
        "id": str(document["_id"]),
        "do_number": document["do_number"],
        "supplier_id": str(document["supplier_id"]),
        "supplier_name": document["supplier_name"],
        "delivery_date": document["delivery_date"],
        "note": document.get("note"),
        "status": document["status"],
        "items": items,
        "line_count": len(items),
        "total_quantity": sum(line["quantity"] for line in items),
        "total_cost": round(sum(line.get("line_total") or 0 for line in items), 2),
        "has_document": bool(document.get("document_id")),
        "document_name": document.get("document_name"),
        "created_at": document["created_at"],
        "updated_at": document["updated_at"],
    }


@router.get("", response_model=Page[DeliveryOrderResponse])
async def list_delivery_orders(
    supplier_id: str | None = None,
    date_from: str | None = Query(default=None, description="Delivery date, YYYY-MM-DD, inclusive"),
    date_to: str | None = Query(default=None, description="Delivery date, YYYY-MM-DD, inclusive"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=500),
):
    """Delivery orders, latest delivery first."""
    database = get_database()
    query: dict = {}
    if supplier_id:
        query["supplier_id"] = to_object_id(supplier_id)
    dates: dict = {}
    if date_from:
        dates["$gte"] = datetime.combine(_calendar_day(date_from), time.min)
    if date_to:
        dates["$lte"] = datetime.combine(_calendar_day(date_to), time.max)
    if dates:
        query["delivery_date"] = dates

    total = await database.delivery_orders.count_documents(query)
    documents = (
        await database.delivery_orders.find(query)
        .sort([("delivery_date", -1), ("created_at", -1)])
        .skip((page - 1) * page_size)
        .limit(page_size)
        .to_list(length=page_size)
    )
    return {"items": [order_view(d) for d in documents], "total": total, "page": page, "page_size": page_size}


def _calendar_day(value: str) -> date:
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        _refuse(f"'{value}' is not a date. Use the form YYYY-MM-DD, for example 2026-09-14.")


@router.get("/next-number", response_model=NextNumber)
async def next_number():
    """The number a delivery order without one would be given now."""
    return {"do_number": await next_do_number(get_database())}


@router.get("/{order_id}", response_model=DeliveryOrderResponse)
async def get_delivery_order(order_id: str):
    database = get_database()
    document = await database.delivery_orders.find_one({"_id": to_object_id(order_id)})
    if document is None:
        _refuse("Delivery order not found.", status.HTTP_404_NOT_FOUND)
    return order_view(document)


@router.post("", response_model=DeliveryOrderResponse, status_code=status.HTTP_201_CREATED)
async def receive_delivery_order(payload: DeliveryOrderCreate):
    """Check every line of a delivery order, then receive them all into stock."""
    database = get_database()
    today = today_local()
    now = now_utc()
    do_number = " ".join((payload.do_number or "").split())
    numbered_here = not do_number
    if numbered_here:
        do_number = await next_do_number(database)

    supplier = await database.suppliers.find_one({"_id": to_object_id(payload.supplier_id)})
    if supplier is None:
        _refuse("That supplier does not exist.")
    if not supplier.get("is_active", True):
        _refuse(f"{supplier['name']} is no longer an active supplier.")

    key = _number_key(do_number)
    if not key:
        _refuse("The DO number needs at least one letter or digit.")
    existing = await database.delivery_orders.find_one({"supplier_id": supplier["_id"], "do_number_key": key})
    if existing is not None:
        _refuse(
            f"{existing['do_number']} from {supplier['name']} was already received on "
            f"{existing['delivery_date']:%d %b %Y}. Check the DO number, or open that order.",
            status.HTTP_409_CONFLICT,
        )

    delivery_date = datetime.combine((payload.delivery_date or today).date(), time.min)
    if delivery_date.date() > today.date():
        _refuse("The delivery date is in the future. Use the date on the delivery note.")

    product_ids = [to_object_id(line.product_id) for line in payload.items]
    found = await database.products.find({"_id": {"$in": list(set(product_ids))}}).to_list(length=None)
    products = {p["_id"]: p for p in found}

    problems: list[str] = []
    lines: list[dict] = []
    for number, (line, product_id) in enumerate(zip(payload.items, product_ids), start=1):
        product = products.get(product_id)
        label = f"Line {number}" + (f" ({product['name']})" if product else "")
        if product is None:
            problems.append(f"{label}: that product does not exist.")
            continue
        if not product.get("is_active", True):
            problems.append(f"{label}: this product is no longer stocked.")
        if line.expiry_date is not None and line.expiry_date.date() < today.date():
            problems.append(f"{label}: the expiry date has already passed.")
        problem = batch_date_problem(line.manufacturing_date, line.expiry_date, today)
        if problem:
            problems.append(f"{label}: {problem[0].lower()}{problem[1:]}")
        unit_cost = line.unit_cost if line.unit_cost is not None else product.get("unit_cost")
        lines.append({
            "line": number,
            "product_id": product_id,
            "product_sku": product["sku"],
            "product_name": product["name"],
            "unit": product.get("unit", "unit"),
            "quantity": line.quantity,
            "unit_cost": unit_cost,
            "line_total": round(line.quantity * unit_cost, 2) if unit_cost is not None else None,
            "manufacturing_date": line.manufacturing_date,
            "expiry_date": line.expiry_date,
            "note": (line.note or "").strip() or None,
            "movement_id": ObjectId(),
            "received": False,
            "quantity_before": None,
            "quantity_after": None,
            "error": None,
        })
    if problems:
        shown = problems[:5]
        more = len(problems) - len(shown)
        _refuse(" ".join(shown) + (f" And {more} more." if more > 0 else "") + " Nothing was received.")

    document_id = to_object_id(payload.document_id) if payload.document_id else None
    document_name = None
    if document_id is not None:
        file = await database.delivery_order_files.find_one({"_id": document_id}, {"file_name": 1})
        if file is None:
            _refuse("The scanned delivery note is no longer available. Upload it again, or save without it.")
        document_name = file["file_name"]

    order = {
        "_id": ObjectId(),
        "do_number": do_number,
        "do_number_key": key,
        "numbered_by_shop": numbered_here,
        "supplier_id": supplier["_id"],
        "supplier_name": supplier["name"],
        "delivery_date": delivery_date,
        "note": (payload.note or "").strip() or None,
        "status": "receiving",
        "items": lines,
        "document_id": document_id,
        "document_name": document_name,
        "created_at": now,
        "updated_at": now,
    }
    try:
        await database.delivery_orders.insert_one(order)
    except DuplicateKeyError:
        if numbered_here:
            _refuse("Another delivery order took that number at the same moment. Please press Receive again.", status.HTTP_409_CONFLICT)
        _refuse(f"{do_number} from {supplier['name']} was already received.", status.HTTP_409_CONFLICT)
    if document_id is not None:
        await database.delivery_order_files.update_one({"_id": document_id}, {"$set": {"delivery_order_id": order["_id"]}})

    return await _receive_lines(database, order)


async def _receive_lines(database, order: dict) -> dict:
    """Receive every line not yet in stock, then mark the order finished or not."""
    failed = []
    for index, line in enumerate(order["items"]):
        if line.get("received"):
            continue
        saved = await database.movements.find_one({"_id": line["movement_id"]})
        if saved is None:
            try:
                saved = await apply_movement(
                    database,
                    MovementCreate(
                        product_id=str(line["product_id"]),
                        movement_type="stock_in",
                        quantity=line["quantity"],
                        supplier_id=str(order["supplier_id"]),
                        unit_cost=line.get("unit_cost"),
                        reference=order["do_number"],
                        note=line.get("note"),
                        manufacturing_date=line.get("manufacturing_date"),
                        expiry_date=line.get("expiry_date"),
                    ),
                    movement_id=line["movement_id"],
                    links={"delivery_order_id": order["_id"]},
                )
            except HTTPException as problem:
                line["error"] = str(problem.detail)
                failed.append(line)
                await database.delivery_orders.update_one(
                    {"_id": order["_id"]}, {"$set": {f"items.{index}.error": line["error"], "updated_at": now_utc()}}
                )
                continue
        line.update(received=True, error=None, quantity_before=saved["quantity_before"], quantity_after=saved["quantity_after"])
        await database.delivery_orders.update_one(
            {"_id": order["_id"]},
            {"$set": {
                f"items.{index}.received": True,
                f"items.{index}.error": None,
                f"items.{index}.quantity_before": saved["quantity_before"],
                f"items.{index}.quantity_after": saved["quantity_after"],
            }},
        )

    order["status"] = "incomplete" if failed else "received"
    order["updated_at"] = now_utc()
    await database.delivery_orders.update_one(
        {"_id": order["_id"]}, {"$set": {"status": order["status"], "updated_at": order["updated_at"]}}
    )
    return order_view(order)


@router.post("/{order_id}/finish", response_model=DeliveryOrderResponse)
async def finish_delivery_order(order_id: str):
    """Receive the lines of an incomplete order that are not yet in stock."""
    database = get_database()
    object_id = to_object_id(order_id)
    order = await database.delivery_orders.find_one_and_update(
        {
            "_id": object_id,
            "$or": [
                {"status": "incomplete"},
                {"status": "receiving", "updated_at": {"$lt": now_utc() - STALLED_AFTER}},
            ],
        },
        {"$set": {"status": "receiving", "updated_at": now_utc()}},
    )
    if order is None:
        existing = await database.delivery_orders.find_one({"_id": object_id}, {"status": 1})
        if existing is None:
            _refuse("Delivery order not found.", status.HTTP_404_NOT_FOUND)
        if existing["status"] == "received":
            _refuse("Every line of this delivery order is already in stock.")
        _refuse("This delivery order is being received right now. Refresh in a moment.", status.HTTP_409_CONFLICT)
    return await _receive_lines(database, order)


@router.post("/scan", response_model=ScanResult)
async def scan_delivery_note(upload: DocumentUpload):
    """Read a delivery note with AI, to fill in the form."""
    return await scan_document(get_database(), upload)


def document_type(upload: DocumentUpload) -> str | None:
    """The file's type, from what the browser said or else from its name."""
    content_type = upload.content_type.lower().strip().split(";")[0]
    if content_type == "image/jpg":
        content_type = "image/jpeg"
    if content_type in DOCUMENT_TYPES:
        return content_type
    extension = upload.file_name.rsplit(".", 1)[-1].lower() if "." in upload.file_name else ""
    return TYPE_BY_EXTENSION.get(extension)


async def scan_document(database, upload: DocumentUpload) -> dict:
    content_type = document_type(upload)
    if content_type is None:
        name = upload.file_name.lower()
        if name.endswith((".xls", ".doc")):
            _refuse("That is an older Excel or Word file. Open it and save it as .xlsx or .docx, then upload it again.")
        _refuse("Upload the delivery note as a PDF, a photo (JPG, PNG, WebP or HEIC), Excel (.xlsx or .csv) or Word (.docx).")
    try:
        data = base64.b64decode(upload.data.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError):
        _refuse("That file could not be read. Try uploading it again.")
    if not data:
        _refuse("That file is empty.")
    if len(data) > MAX_DOCUMENT_BYTES:
        _refuse(f"That file is {len(data) / 1024 / 1024:.1f}MB. Upload one under 8MB.")

    try:
        note = await read_document(data, content_type)
    except DocumentUnreadable as error:
        _refuse(str(error), status.HTTP_422_UNPROCESSABLE_ENTITY)
    except AssistantUnavailable as error:
        _refuse(str(error), status.HTTP_503_SERVICE_UNAVAILABLE)
    except genai_errors.APIError as error:
        detail = "The AI service is busy. Please try again in a minute." if error.code in (429, 503) else (
            "The AI service could not read that file. Try a clearer photo or the PDF."
        )
        _refuse(detail, status.HTTP_503_SERVICE_UNAVAILABLE)

    if not note.is_delivery_document and not note.lines:
        _refuse("That does not look like a delivery order or invoice. Check the file and try again.", status.HTTP_422_UNPROCESSABLE_ENTITY)

    await database.delivery_order_files.delete_many(
        {"delivery_order_id": None, "uploaded_at": {"$lt": now_utc() - UNUSED_DOCUMENT_AGE}}
    )
    stored = await database.delivery_order_files.insert_one({
        "file_name": upload.file_name.strip() or "delivery-note",
        "content_type": content_type,
        "size": len(data),
        "data": Binary(data),
        "delivery_order_id": None,
        "uploaded_at": now_utc(),
    })

    suppliers = await database.suppliers.find({"is_active": {"$ne": False}}, {"name": 1}).to_list(length=None)
    products = await database.products.find(
        {"is_active": {"$ne": False}}, {"sku": 1, "name": 1, "supplier_id": 1}
    ).to_list(length=None)
    supplier = match_supplier(note.supplier_name, suppliers)
    supplier_id = supplier["_id"] if supplier else None

    warnings = []
    if note.supplier_name and supplier is None:
        warnings.append(f"The supplier \"{note.supplier_name}\" is not in your suppliers. Choose the supplier.")
    if not note.do_number:
        warnings.append("No DO number was found on the document, so it will be given the next number in your sequence.")

    items = []
    for line in note.lines:
        product, how = match_product(line.model_dump(), products, supplier_id)
        quantity = whole_quantity(line.quantity)
        if line.quantity is not None and quantity is None:
            warnings.append(f"\"{line.description}\": the quantity {line.quantity:g} is not a whole number of units.")
        items.append({
            "description": line.description,
            "item_code": line.item_code,
            "quantity": quantity,
            "unit_cost": round(line.unit_price, 2) if line.unit_price is not None and line.unit_price >= 0 else None,
            "manufacturing_date": clean_date(line.manufacturing_date),
            "expiry_date": clean_date(line.expiry_date),
            "product_id": str(product["_id"]) if product else None,
            "product_name": product["name"] if product else None,
            "match": how,
        })
    unmatched = sum(1 for item in items if item["match"] == "none")
    if unmatched:
        warnings.append(
            f"{unmatched} line{'s' if unmatched != 1 else ''} did not match a product. Choose the product, or remove the line."
        )

    return {
        "document_id": str(stored.inserted_id),
        "document_name": upload.file_name.strip() or "delivery-note",
        "do_number": (note.do_number or "").strip() or None,
        "supplier_name": note.supplier_name,
        "supplier_id": str(supplier_id) if supplier_id else None,
        "matched_supplier_name": supplier["name"] if supplier else None,
        "delivery_date": clean_date(note.delivery_date),
        "items": items,
        "warnings": warnings,
    }


@router.get("/{order_id}/document")
async def delivery_note_file(order_id: str):
    """The scanned delivery note saved with an order, to view or download."""
    database = get_database()
    order = await database.delivery_orders.find_one({"_id": to_object_id(order_id)}, {"document_id": 1})
    if order is None or not order.get("document_id"):
        _refuse("No delivery note was saved with this order.", status.HTTP_404_NOT_FOUND)
    file = await database.delivery_order_files.find_one({"_id": order["document_id"]})
    if file is None:
        _refuse("The delivery note file is missing.", status.HTTP_404_NOT_FOUND)
    safe_name = "".join(ch for ch in file["file_name"] if ch.isalnum() or ch in "._- ") or "delivery-note"
    return Response(
        content=bytes(file["data"]),
        media_type=file["content_type"],
        headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
    )
