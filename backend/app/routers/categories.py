"""API endpoints for the categories collection."""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from pymongo import ReturnDocument

from app.db import get_database
from app.models.category import CategoryCreate, CategoryResponse, CategoryUpdate
from app.utils import serialize, to_object_id

router = APIRouter(prefix="/api/categories", tags=["Categories"])


@router.get("", response_model=list[CategoryResponse])
async def list_categories():
    """Return every category, sorted alphabetically by name."""
    database = get_database()

    cursor = database.categories.find().sort("name", 1)
    documents = await cursor.to_list(length=None)

    return [serialize(document) for document in documents]


@router.post("", response_model=CategoryResponse, status_code=status.HTTP_201_CREATED)
async def create_category(payload: CategoryCreate):
    """Create one category and return it with the id MongoDB assigned."""
    database = get_database()

    name = payload.name.strip()

    existing = await database.categories.find_one(
        {"name": name}, collation={"locale": "en", "strength": 2}
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A category named '{existing['name']}' already exists.",
        )

    now = datetime.now(UTC).replace(tzinfo=None)
    document = {
        "name": name,
        "description": payload.description.strip() if payload.description else None,
        "created_at": now,
        "updated_at": now,
    }

    result = await database.categories.insert_one(document)
    document["_id"] = result.inserted_id
    return serialize(document)


@router.get("/{category_id}", response_model=CategoryResponse)
async def get_category(category_id: str):
    """Return one category, or 404 if no record has that id."""
    database = get_database()

    document = await database.categories.find_one({"_id": to_object_id(category_id)})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")

    return serialize(document)


@router.put("/{category_id}", response_model=CategoryResponse)
async def update_category(category_id: str, payload: CategoryUpdate):
    """Change a category."""
    database = get_database()
    object_id = to_object_id(category_id)

    changes = payload.model_dump(exclude_unset=True)

    if changes.get("name"):
        changes["name"] = changes["name"].strip()
        clash = await database.categories.find_one(
            {"name": changes["name"], "_id": {"$ne": object_id}},
            collation={"locale": "en", "strength": 2},
        )
        if clash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A category named '{clash['name']}' already exists.",
            )

    if changes.get("description"):
        changes["description"] = changes["description"].strip()

    changes["updated_at"] = datetime.now(UTC).replace(tzinfo=None)

    document = await database.categories.find_one_and_update(
        {"_id": object_id},
        {"$set": changes},
        return_document=ReturnDocument.AFTER,
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")

    return serialize(document)


@router.delete("/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(category_id: str):
    """Delete a category, unless products are still filed under it."""
    database = get_database()
    object_id = to_object_id(category_id)

    in_use = await database.products.count_documents({"category_id": object_id, "is_active": True})
    if in_use:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"This category cannot be deleted: {in_use} product(s) still use it.",
        )

    result = await database.categories.delete_one({"_id": object_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")

    return None
