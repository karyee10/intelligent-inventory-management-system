"""Pydantic models for the AI assistant, proposal Section 3.5."""

from typing import Any

from pydantic import BaseModel, Field

from app.models.common import UtcDatetime
from app.models.movement import MovementResponse


class ChatRequest(BaseModel):
    """A question, and the conversation it continues, if any."""

    message: str = Field(min_length=1, max_length=1000)
    conversation_id: str | None = None


class Source(BaseModel):
    """A record the answer was grounded in, shown beneath the reply."""

    type: str
    id: str | None = None
    sku: str | None = None
    name: str


class ActionDetail(BaseModel):
    """One line of the confirmation card, so the user can check the figures."""

    label: str
    value: str


class ActionField(BaseModel):
    """One value on a card that can be corrected before it is confirmed."""

    key: str
    label: str
    type: str
    value: Any = None
    options: list[str] = []


class PendingAction(BaseModel):
    """A change the assistant has prepared but not made."""

    id: str
    kind: str
    summary: str
    details: list[ActionDetail]
    warnings: list[str] = []
    movement_type: str | None = None
    product_id: str | None = None
    product_name: str | None = None
    product_sku: str | None = None
    quantity_before: int | None = None
    quantity_after: int | None = None
    fields: list[ActionField] = []
    edited: bool = False


class ChatResponse(BaseModel):
    """The reply, the conversation to continue, and what the reply was built from."""

    conversation_id: str
    reply: str
    sources: list[Source]
    choices: list[str] = []
    action: PendingAction | None = None
    replaced_action_ids: list[str] = []


class ActionEdit(BaseModel):
    """Corrections made on a card, keyed by the field's `key`."""

    changes: dict[str, Any] = Field(min_length=1)


class ActionEditResult(BaseModel):
    """The card prepared again with the corrections, and its new summary line."""

    action: PendingAction
    reply: str


class ActionResult(BaseModel):
    """What happened when a prepared action was confirmed or cancelled."""

    action_id: str
    status: str
    message: str
    movement: MovementResponse | None = None
    link: str | None = None
    link_label: str | None = None


class SummaryPoint(BaseModel):
    """One line of the dashboard summary."""

    tone: str
    text: str
    sku: str | None = None
    product_id: str | None = None


class DashboardSummary(BaseModel):
    """The AI summary on the dashboard."""

    headline: str
    points: list[SummaryPoint]
    generated_at: UtcDatetime
    stale: bool = False
    cached: bool = False
