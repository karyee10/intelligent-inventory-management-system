"""API endpoints for the AI assistant, proposal Section 3.5."""

from bson import ObjectId
from fastapi import APIRouter, HTTPException, status
from google.genai import errors as genai_errors

from app.actions import (
    ActionNotPossible,
    aim_at_pending_card,
    choices_for_question,
    confirmation_line,
    editable_fields,
    execute,
    is_stale,
    prepare,
    revise,
)
from app.assistant import AssistantUnavailable, build_contents, generate_reply, retrieve_context
from app.config import settings
from app.db import get_database
from app.inventory import now_utc, today_local
from app.models.assistant import (
    ActionEdit,
    ActionEditResult,
    ActionResult,
    ChatRequest,
    ChatResponse,
    DashboardSummary,
)
from app.summary import get_summary
from app.utils import to_object_id

router = APIRouter(prefix="/api/assistant", tags=["AI Assistant"])


def _ai_failure(error: Exception) -> HTTPException:
    """A Gemini failure, described in words the owner of the system can act on."""
    if isinstance(error, AssistantUnavailable):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error))
    code = getattr(error, "code", None)
    if code == 429:
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="The free Gemini quota is used up for the moment. Wait a minute and try again.",
        )
    if code == 404:
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"The model '{settings.gemini_model}' is not available to this API key. "
            "Set GEMINI_MODEL in backend/.env.",
        )
    if code in (400, 401, 403):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini rejected the request. Check that GEMINI_API_KEY in backend/.env is correct.",
        )
    if isinstance(error, genai_errors.ServerError):
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The AI service is having trouble right now. Please try again shortly.",
        )
    return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="The AI service refused the request.")


@router.get("/summary", response_model=DashboardSummary)
async def dashboard_summary(refresh: bool = False):
    """The AI summary for the dashboard, written from the live records."""
    try:
        return await get_summary(get_database(), refresh=refresh)
    except (AssistantUnavailable, genai_errors.APIError) as error:
        raise _ai_failure(error)


@router.post("/chat", response_model=ChatResponse)
async def chat(payload: ChatRequest):
    """Answer a question about the inventory, grounded in the database."""
    database = get_database()
    question = payload.message.strip()

    conversation = None
    if payload.conversation_id:
        conversation = await database.conversations.find_one({"_id": to_object_id(payload.conversation_id)})
        if conversation is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    history = conversation.get("messages", []) if conversation else []
    history = await _with_cards(database, history)

    context, sources = await retrieve_context(database, question)
    contents = build_contents(history, context, question)

    try:
        reply, proposed, choices = await generate_reply(contents)
    except (AssistantUnavailable, genai_errors.APIError) as error:
        raise _ai_failure(error)

    now = now_utc()

    choices = choices_for_question(reply, choices, history, question)

    action_document = None
    replaced_ids: list = []
    if proposed is not None:
        name, arguments = aim_at_pending_card(*proposed, history)
        said = " ".join(turn["text"] for turn in history if turn["role"] == "user") + " " + question
        try:
            prepared = await prepare(database, name, arguments, today_local(), said)
        except ActionNotPossible as problem:
            reply = str(problem)
            choices = problem.choices
        else:
            action_document = {
                "_id": ObjectId(),
                "conversation_id": conversation["_id"] if conversation else None,
                "status": "pending",
                "asked": question,
                "said": said,
                **prepared,
                "edited": False,
                "prepared_at": now,
                "created_at": now,
                "updated_at": now,
            }
            await database.assistant_actions.insert_one(action_document)

            if conversation:
                earlier = await database.assistant_actions.find(
                    {
                        "conversation_id": conversation["_id"],
                        "status": "pending",
                        "kind": prepared["kind"],
                        "target": prepared.get("target"),
                        "_id": {"$ne": action_document["_id"]},
                    },
                    {"_id": 1},
                ).to_list(length=None)
                replaced_ids = [document["_id"] for document in earlier]
                if replaced_ids:
                    await database.assistant_actions.update_many(
                        {"_id": {"$in": replaced_ids}},
                        {"$set": {"status": "replaced", "replaced_by": action_document["_id"], "updated_at": now}},
                    )
            reply = confirmation_line(prepared)

    turns = [
        {"role": "user", "text": question, "created_at": now},
        {
            "role": "assistant",
            "text": reply,
            "sources": sources,
            "choices": choices,
            "action_id": action_document["_id"] if action_document else None,
            "created_at": now,
        },
    ]

    if conversation:
        await database.conversations.update_one(
            {"_id": conversation["_id"]},
            {"$push": {"messages": {"$each": turns}}, "$set": {"updated_at": now}},
        )
        conversation_id = conversation["_id"]
    else:
        result = await database.conversations.insert_one(
            {
                "title": question[:80],
                "messages": turns,
                "created_at": now,
                "updated_at": now,
            }
        )
        conversation_id = result.inserted_id

    if action_document is not None:
        await database.assistant_actions.update_one(
            {"_id": action_document["_id"]}, {"$set": {"conversation_id": conversation_id}}
        )

    return {
        "conversation_id": str(conversation_id),
        "reply": reply,
        "sources": sources,
        "choices": choices,
        "action": await _action_view(database, action_document) if action_document else None,
        "replaced_action_ids": [str(action_id) for action_id in replaced_ids],
    }


async def _with_cards(database, history: list[dict]) -> list[dict]:
    """The history, with each prepared card's contents and status attached."""
    ids = [turn["action_id"] for turn in history if turn.get("action_id")]
    if not ids:
        return history
    cards = {
        document["_id"]: document
        async for document in database.assistant_actions.find(
            {"_id": {"$in": ids}}, {"kind": 1, "arguments": 1, "status": 1}
        )
    }
    enriched = []
    for turn in history:
        card = cards.get(turn.get("action_id"))
        enriched.append({**turn, "card": card} if card else turn)
    return enriched


async def _field_options(database, document: dict) -> dict[str, list[str]]:
    """Category and supplier names for the card's pickers, only if it has any."""
    wanted = {field["type"] for field in editable_fields(document, {})} & {"category", "supplier"}
    options: dict[str, list[str]] = {}
    if "category" in wanted:
        options["category"] = [c["name"] async for c in database.categories.find({}, {"name": 1}).sort("name", 1)]
    if "supplier" in wanted:
        options["supplier"] = [
            s["name"] async for s in database.suppliers.find({"is_active": True}, {"name": 1}).sort("name", 1)
        ]
    return options


async def _action_view(database, document: dict) -> dict:
    """A pending action as the screen needs it."""
    product_id = document.get("product_id")
    return {
        "id": str(document["_id"]),
        "kind": document["kind"],
        "movement_type": document.get("movement_type"),
        "summary": document["summary"],
        "details": document["details"],
        "warnings": document["warnings"],
        "product_id": str(product_id) if product_id else None,
        "product_name": document.get("product_name"),
        "product_sku": document.get("product_sku"),
        "quantity_before": document.get("quantity_before"),
        "quantity_after": document.get("quantity_after"),
        "fields": editable_fields(document, await _field_options(database, document)),
        "edited": bool(document.get("edited")),
    }


async def _pending_action(database, action_id: str) -> dict:
    """The prepared action, if it is still waiting to be decided."""
    document = await database.assistant_actions.find_one({"_id": to_object_id(action_id)})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That suggestion could not be found.")
    if document["status"] == "confirming":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That suggestion is being confirmed already.")
    if document["status"] != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"That suggestion has already been {document['status']}.",
        )
    return document


@router.patch("/actions/{action_id}", response_model=ActionEditResult)
async def edit_action(action_id: str, payload: ActionEdit):
    """Correct a card before it is confirmed."""
    database = get_database()
    document = await _pending_action(database, action_id)

    try:
        prepared, said = await revise(database, document, payload.changes, today_local())
    except ActionNotPossible as problem:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(problem))

    now = now_utc()
    revised = {**prepared, "said": said, "edited": True, "prepared_at": now, "updated_at": now}
    await database.assistant_actions.update_one({"_id": document["_id"]}, {"$set": revised})

    reply = confirmation_line(prepared)
    if document.get("conversation_id"):
        await database.conversations.update_one(
            {"_id": document["conversation_id"], "messages.action_id": document["_id"]},
            {"$set": {"messages.$.text": reply, "updated_at": now}},
        )

    return {"action": await _action_view(database, {**document, **revised}), "reply": reply}


@router.post("/actions/{action_id}/confirm", response_model=ActionResult)
async def confirm_action(action_id: str):
    """Carry out what the assistant prepared, now that a person has agreed."""
    database = get_database()
    document = await _pending_action(database, action_id)

    if is_stale(document, now_utc()):
        await database.assistant_actions.update_one(
            {"_id": document["_id"]}, {"$set": {"status": "expired", "updated_at": now_utc()}}
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That suggestion is too old to be trusted now. Ask me again and I will work it out afresh.",
        )

    claimed = await database.assistant_actions.find_one_and_update(
        {"_id": document["_id"], "status": "pending"},
        {"$set": {"status": "confirming", "updated_at": now_utc()}},
    )
    if claimed is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That suggestion is being confirmed already.")

    try:
        outcome = await execute(document)
    except ActionNotPossible as problem:
        await database.assistant_actions.update_one(
            {"_id": document["_id"]}, {"$set": {"status": "pending", "updated_at": now_utc()}}
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(problem))

    saved: dict = {"status": "confirmed", "updated_at": now_utc()}
    if outcome.get("movement"):
        saved["movement_id"] = to_object_id(outcome["movement"]["id"])
    await database.assistant_actions.update_one({"_id": document["_id"]}, {"$set": saved})

    return {
        "action_id": action_id,
        "status": "confirmed",
        "message": outcome["message"],
        "movement": outcome.get("movement"),
        "link": outcome.get("link"),
        "link_label": outcome.get("link_label"),
    }


@router.post("/actions/{action_id}/cancel", response_model=ActionResult)
async def cancel_action(action_id: str):
    """Decline a suggestion."""
    database = get_database()
    document = await _pending_action(database, action_id)
    await database.assistant_actions.update_one(
        {"_id": document["_id"]}, {"$set": {"status": "cancelled", "updated_at": now_utc()}}
    )
    return {
        "action_id": action_id,
        "status": "cancelled",
        "message": "Cancelled. Nothing was changed.",
    }
