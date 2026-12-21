"""Small helpers shared by all routers."""

from bson import ObjectId
from fastapi import HTTPException, status


def to_object_id(value: str) -> ObjectId:
    """Convert a string from the URL into a MongoDB ObjectId."""
    if not ObjectId.is_valid(value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{value}' is not a valid id.",
        )
    return ObjectId(value)


def serialize(document: dict) -> dict:
    """Prepare a MongoDB document to be sent to the frontend."""
    result = dict(document)
    result["id"] = str(result.pop("_id"))
    return result
