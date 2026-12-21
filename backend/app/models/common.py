"""Shapes shared by more than one module."""

from datetime import UTC, datetime
from typing import Annotated, Generic, TypeVar

from pydantic import AfterValidator, BaseModel, PlainSerializer, StringConstraints

T = TypeVar("T")


def _with_utc_marker(value: datetime) -> str:
    """Say out loud that a stored timestamp is UTC."""
    return value.replace(tzinfo=UTC).isoformat() if value.tzinfo is None else value.isoformat()


UtcDatetime = Annotated[datetime, PlainSerializer(_with_utc_marker, return_type=str)]


class Page(BaseModel, Generic[T]):
    """One page of a list endpoint, as defined in the API contract."""

    items: list[T]
    total: int
    page: int
    page_size: int


def Required(max_length: int):
    """Text that must say something: surrounding spaces removed, then not empty."""
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=max_length)]


MAX_IMAGE_CHARACTERS = 2_900_000


def _image(value: str | None) -> str | None:
    if value is None:
        return None
    if len(value) > MAX_IMAGE_CHARACTERS:
        raise ValueError("the image is too large: choose one under 2MB")
    if not value.startswith(("data:image/", "https://", "http://")):
        raise ValueError("the image must be an uploaded picture or a web address")
    return value


ImageData = Annotated[str | None, AfterValidator(_image)]


def refuse_nulls(model: BaseModel, fields: dict[str, str]) -> BaseModel:
    """Refuse an update that sends null for a field that must have a value."""
    for field, label in fields.items():
        if field in model.model_fields_set and getattr(model, field) is None:
            raise ValueError(f"{label} cannot be empty")
    return model
