"""API endpoints for the products collection."""

import re

from bson import ObjectId
from fastapi import APIRouter, HTTPException, Query, status
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.batches import batch_date_problem, earliest_expiry, receive
from app.db import get_database
from app.inventory import now_utc, product_stock_status, products_view, refresh_alerts_for_product, today_local
from app.models.common import Page
from app.models.product import ProductCreate, ProductResponse, ProductUpdate
from app.utils import to_object_id

router = APIRouter(prefix="/api/products", tags=["Products"])

CASE_INSENSITIVE = {"locale": "en", "strength": 2}

async def _check_references(database, category_id, supplier_id) -> None:
    """Refuse a product that points at a category or supplier which is not there."""
    if category_id is not None:
        if await database.categories.count_documents({"_id": category_id}) == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="That category does not exist."
            )
    if supplier_id is not None:
        supplier = await database.suppliers.find_one({"_id": supplier_id}, {"name": 1, "is_active": 1})
        if supplier is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="That supplier does not exist."
            )
        if not supplier.get("is_active", True):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"{supplier['name']} is no longer an active supplier. Choose another.",
            )


def _sku_taken(clash: dict) -> HTTPException:
    """A deleted product keeps its code, so say so: it is not on any list to be found."""
    detail = f"A product with SKU '{clash['sku']}' already exists."
    if not clash.get("is_active", True):
        detail = f"The SKU '{clash['sku']}' belongs to a deleted product, {clash['name']}, so it cannot be used again. Choose a different SKU."
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


async def _check_name_free(database, name: str, exclude_id=None) -> None:
    """Refuse a second active product with the same name, in any letter case."""
    query: dict = {"name": name, "is_active": True}
    if exclude_id is not None:
        query["_id"] = {"$ne": exclude_id}
    clash = await database.products.find_one(query, {"name": 1, "sku": 1}, collation=CASE_INSENSITIVE)
    if clash:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A product named '{clash['name']}' already exists ({clash['sku']}).",
        )


@router.get("", response_model=Page[ProductResponse])
async def list_products(
    search: str | None = Query(default=None, description="Match on SKU, name or description"),
    category_id: str | None = None,
    supplier_id: str | None = None,
    stock_status: str | None = Query(default=None, pattern="^(out|low|normal|over)$"),
    is_active: bool | None = Query(default=True),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=500),
):
    """A page of products, filtered as the contract describes."""
    database = get_database()

    query: dict = {}
    if is_active is not None:
        query["is_active"] = is_active
    if category_id:
        query["category_id"] = to_object_id(category_id)
    if supplier_id:
        query["supplier_id"] = to_object_id(supplier_id)
    if search and search.strip():
        pattern = re.compile(re.escape(search.strip()), re.IGNORECASE)
        query["$or"] = [{"sku": pattern}, {"name": pattern}, {"description": pattern}]
    if stock_status:
        today = today_local()
        candidates = await database.products.find(query).sort("name", 1).to_list(length=None)
        matching = [doc for doc in candidates if product_stock_status(doc, today) == stock_status]
        total = len(matching)
        documents = matching[(page - 1) * page_size : page * page_size]
    else:
        total = await database.products.count_documents(query)
        documents = (
            await database.products.find(query)
            .sort("name", 1)
            .skip((page - 1) * page_size)
            .limit(page_size)
            .to_list(length=page_size)
        )

    return {
        "items": await products_view(database, documents),
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", response_model=ProductResponse, status_code=status.HTTP_201_CREATED)
async def create_product(payload: ProductCreate):
    """Add a product, and record its opening stock as a movement."""
    database = get_database()

    sku = payload.sku.strip().upper()
    existing = await database.products.find_one({"sku": sku}, collation=CASE_INSENSITIVE)
    if existing:
        raise _sku_taken(existing)

    category_id = to_object_id(payload.category_id)
    supplier_id = to_object_id(payload.supplier_id)
    await _check_references(database, category_id, supplier_id)
    await _check_name_free(database, payload.name)

    if payload.quantity > 0 and payload.expiry_date is not None:
        if payload.expiry_date.date() < today_local().date():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="That expiry date has already passed, so the opening stock could not be sold.",
            )
    problem = batch_date_problem(payload.manufacturing_date, payload.expiry_date, today_local())
    if payload.quantity > 0 and problem:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=problem)

    now = now_utc()
    movement_id = ObjectId()

    batches: list[dict] = []
    if payload.quantity > 0:
        batches, _ = receive(
            [],
            payload.quantity,
            expiry_date=payload.expiry_date,
            manufacturing_date=payload.manufacturing_date,
            received_at=now,
            reference="Opening stock",
            movement_id=movement_id,
        )

    document = payload.model_dump()
    document.pop("manufacturing_date", None)
    document.update(
        {
            "sku": sku,
            "name": payload.name.strip(),
            "category_id": category_id,
            "supplier_id": supplier_id,
            "batches": batches,
            "expiry_date": earliest_expiry(batches),
            "is_active": True,
            "created_at": now,
            "updated_at": now,
        }
    )

    try:
        result = await database.products.insert_one(document)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A product with SKU '{sku}' was just added by someone else.",
        )
    document["_id"] = result.inserted_id

    if batches:
        await database.movements.insert_one(
            {
                "_id": movement_id,
                "product_id": document["_id"],
                "product_sku": document["sku"],
                "product_name": document["name"],
                "movement_type": "stock_in",
                "quantity": document["quantity"],
                "quantity_before": 0,
                "quantity_after": document["quantity"],
                "supplier_id": supplier_id,
                "unit_cost": document["unit_cost"],
                "reference": "Opening stock",
                "reason": None,
                "note": "Recorded when the product was added.",
                "batch_id": batches[0]["batch_id"],
                "manufacturing_date": payload.manufacturing_date,
                "expiry_date": payload.expiry_date,
                "allocations": [],
                "created_at": now,
                "updated_at": now,
            }
        )

    await refresh_alerts_for_product(database, document)
    return (await products_view(database, [document]))[0]


@router.get("/{product_id}", response_model=ProductResponse)
async def get_product(product_id: str):
    """One product, with its category name, supplier name and stock status."""
    database = get_database()

    document = await database.products.find_one({"_id": to_object_id(product_id)})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")

    return (await products_view(database, [document]))[0]


@router.put("/{product_id}", response_model=ProductResponse)
async def update_product(product_id: str, payload: ProductUpdate):
    """Change a product."""
    database = get_database()
    object_id = to_object_id(product_id)

    changes = payload.model_dump(exclude_unset=True)

    if changes.get("sku"):
        changes["sku"] = changes["sku"].strip().upper()
        clash = await database.products.find_one(
            {"sku": changes["sku"], "_id": {"$ne": object_id}}, collation=CASE_INSENSITIVE
        )
        if clash:
            raise _sku_taken(clash)

    current = await database.products.find_one({"_id": object_id}, {"min_stock_level": 1, "max_stock_level": 1})
    if current is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")

    if changes.get("name"):
        await _check_name_free(database, changes["name"], exclude_id=object_id)
    if changes.get("category_id"):
        changes["category_id"] = to_object_id(changes["category_id"])
    if changes.get("supplier_id"):
        changes["supplier_id"] = to_object_id(changes["supplier_id"])
    await _check_references(database, changes.get("category_id"), changes.get("supplier_id"))

    minimum = changes.get("min_stock_level", current.get("min_stock_level", 0))
    maximum = changes.get("max_stock_level", current.get("max_stock_level", 0))
    if maximum and maximum <= minimum:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"The maximum level ({maximum}) must be above the minimum ({minimum}).",
        )

    changes["updated_at"] = now_utc()

    document = await database.products.find_one_and_update(
        {"_id": object_id}, {"$set": changes}, return_document=ReturnDocument.AFTER
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")

    await refresh_alerts_for_product(database, document, cause={"type": "product_edit"})
    return (await products_view(database, [document]))[0]


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deactivate_product(product_id: str):
    """Deactivate a product."""
    database = get_database()
    object_id = to_object_id(product_id)

    document = await database.products.find_one_and_update(
        {"_id": object_id},
        {"$set": {"is_active": False, "updated_at": now_utc()}},
        return_document=ReturnDocument.AFTER,
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")

    await refresh_alerts_for_product(database, document, cause={"type": "product_retired"})
    return None
