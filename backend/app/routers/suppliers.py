"""API endpoints for the suppliers collection."""

import re

from fastapi import APIRouter, HTTPException, Query, status
from pymongo import ReturnDocument

from app.db import get_database
from app.inventory import now_utc, products_view
from app.models.product import ProductResponse
from app.models.supplier import SupplierCreate, SupplierResponse, SupplierUpdate
from app.utils import serialize, to_object_id

router = APIRouter(prefix="/api/suppliers", tags=["Suppliers"])

CASE_INSENSITIVE = {"locale": "en", "strength": 2}


async def _product_counts(database, supplier_ids: list) -> dict:
    """How many active products each supplier provides, in one query."""
    pipeline = [
        {"$match": {"supplier_id": {"$in": supplier_ids}, "is_active": True}},
        {"$group": {"_id": "$supplier_id", "count": {"$sum": 1}}},
    ]
    return {row["_id"]: row["count"] async for row in database.products.aggregate(pipeline)}


def _view(document: dict, counts: dict) -> dict:
    data = serialize(document)
    data["product_count"] = counts.get(document["_id"], 0)
    return data


@router.get("", response_model=list[SupplierResponse])
async def list_suppliers(
    search: str | None = Query(default=None, description="Match on name or contact person"),
    is_active: bool | None = Query(default=True, description="Pass false for deactivated suppliers"),
):
    """Every supplier, sorted by name."""
    database = get_database()

    query: dict = {}
    if is_active is not None:
        query["is_active"] = is_active
    if search and search.strip():
        pattern = re.compile(re.escape(search.strip()), re.IGNORECASE)
        query["$or"] = [{"name": pattern}, {"contact_person": pattern}]

    documents = await database.suppliers.find(query).sort("name", 1).to_list(length=None)
    counts = await _product_counts(database, [document["_id"] for document in documents])
    return [_view(document, counts) for document in documents]


@router.post("", response_model=SupplierResponse, status_code=status.HTTP_201_CREATED)
async def create_supplier(payload: SupplierCreate):
    """Add a supplier."""
    database = get_database()

    name = payload.name.strip()
    existing = await database.suppliers.find_one({"name": name}, collation=CASE_INSENSITIVE)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A supplier named '{existing['name']}' already exists.",
        )

    now = now_utc()
    document = payload.model_dump()
    document["name"] = name
    document["is_active"] = True
    document["created_at"] = now
    document["updated_at"] = now

    result = await database.suppliers.insert_one(document)
    document["_id"] = result.inserted_id
    return _view(document, {})


@router.get("/{supplier_id}", response_model=SupplierResponse)
async def get_supplier(supplier_id: str):
    """One supplier, with the number of products it provides."""
    database = get_database()
    object_id = to_object_id(supplier_id)

    document = await database.suppliers.find_one({"_id": object_id})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found.")

    counts = await _product_counts(database, [object_id])
    return _view(document, counts)


@router.get("/{supplier_id}/products", response_model=list[ProductResponse])
async def list_supplier_products(supplier_id: str):
    """The products this supplier provides."""
    database = get_database()
    object_id = to_object_id(supplier_id)

    if await database.suppliers.count_documents({"_id": object_id}) == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found.")

    documents = await database.products.find({"supplier_id": object_id, "is_active": True}).sort("name", 1).to_list(length=None)
    return await products_view(database, documents)


async def _refuse_if_in_use(database, object_id) -> None:
    """Stop a supplier being made inactive while active products still use it."""
    in_use = await database.products.count_documents({"supplier_id": object_id, "is_active": True})
    if in_use:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"This supplier cannot be deactivated: {in_use} active "
                + ("product still uses it. Move it" if in_use == 1 else "products still use it. Move them")
                + " to another supplier first."
            ),
        )


@router.put("/{supplier_id}", response_model=SupplierResponse)
async def update_supplier(supplier_id: str, payload: SupplierUpdate):
    """Change a supplier."""
    database = get_database()
    object_id = to_object_id(supplier_id)

    changes = payload.model_dump(exclude_unset=True)

    if changes.get("is_active") is False:
        current = await database.suppliers.find_one({"_id": object_id}, {"is_active": 1})
        if current is not None and current.get("is_active", True):
            await _refuse_if_in_use(database, object_id)

    if changes.get("name"):
        changes["name"] = changes["name"].strip()
        clash = await database.suppliers.find_one(
            {"name": changes["name"], "_id": {"$ne": object_id}}, collation=CASE_INSENSITIVE
        )
        if clash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A supplier named '{clash['name']}' already exists.",
            )

    changes["updated_at"] = now_utc()

    document = await database.suppliers.find_one_and_update(
        {"_id": object_id}, {"$set": changes}, return_document=ReturnDocument.AFTER
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found.")

    counts = await _product_counts(database, [object_id])
    return _view(document, counts)


@router.delete("/{supplier_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deactivate_supplier(supplier_id: str):
    """Deactivate a supplier."""
    database = get_database()
    object_id = to_object_id(supplier_id)

    await _refuse_if_in_use(database, object_id)

    result = await database.suppliers.update_one(
        {"_id": object_id}, {"$set": {"is_active": False, "updated_at": now_utc()}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found.")

    return None
