"""API endpoints for the shop's own details: its name, registration and contact."""

from fastapi import APIRouter
from pymongo import ReturnDocument

from app.db import get_database
from app.inventory import now_utc
from app.models.shop import ShopDetailsResponse, ShopDetailsUpdate

router = APIRouter(prefix="/api/shop", tags=["Shop"])

SHOP_ID = "shop"
FIELDS = ("name", "registration_number", "address", "phone", "email")


def shop_view(document: dict | None) -> dict:
    """The details in the shape the API returns, empty when none are saved."""
    document = document or {}
    return {field: document.get(field) for field in (*FIELDS, "updated_at")}


def cleaned(payload: ShopDetailsUpdate) -> dict:
    """The values to store: surrounding spaces removed, an empty field stored as nothing."""
    return {field: (getattr(payload, field) or "").strip() or None for field in FIELDS}


@router.get("", response_model=ShopDetailsResponse)
async def get_shop():
    """The shop's details, or empty fields if none have been saved yet."""
    return shop_view(await get_database().shop_details.find_one({"_id": SHOP_ID}))


@router.put("", response_model=ShopDetailsResponse)
async def update_shop(payload: ShopDetailsUpdate):
    """Save the shop's details, replacing what was there."""
    document = await get_database().shop_details.find_one_and_update(
        {"_id": SHOP_ID},
        {"$set": {**cleaned(payload), "updated_at": now_utc()}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return shop_view(document)
