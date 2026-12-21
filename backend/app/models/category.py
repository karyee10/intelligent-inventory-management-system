"""Pydantic models for the categories collection."""

from pydantic import BaseModel, Field, model_validator

from app.models.common import Required, UtcDatetime, refuse_nulls


class CategoryCreate(BaseModel):
    """What the frontend sends when creating a new category."""

    name: Required(100)
    description: str | None = Field(default=None, max_length=500)


class CategoryUpdate(BaseModel):
    """What the frontend sends when editing an existing category."""

    name: Required(100) | None = None
    description: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _no_empty_name(self):
        return refuse_nulls(self, {"name": "The name"})


class CategoryResponse(BaseModel):
    """What the backend sends back to the frontend."""

    id: str
    name: str
    description: str | None = None
    created_at: UtcDatetime
    updated_at: UtcDatetime
