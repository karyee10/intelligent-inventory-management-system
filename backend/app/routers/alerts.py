"""API endpoints for the alerts collection."""

from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query, status

from app.db import get_database
from app.inventory import alert_view, now_utc, refresh_all_alerts
from app.models.alert import AlertResponse
from app.utils import to_object_id

router = APIRouter(prefix="/api/alerts", tags=["Alerts"])


@router.get("", response_model=list[AlertResponse])
async def list_alerts(
    status_filter: str | None = Query(
        default="active", alias="status", pattern="^(active|acknowledged|resolved|all)$"
    ),
    alert_type: str | None = Query(
        default=None, pattern="^(low_stock|overstock|expiring_soon|expired)$"
    ),
    severity: str | None = Query(default=None, pattern="^(critical|warning|info)$"),
):
    """Alerts, most urgent first."""
    database = get_database()
    await refresh_all_alerts(database)

    query: dict = {}
    if status_filter and status_filter != "all":
        query["status"] = status_filter
    if alert_type:
        query["alert_type"] = alert_type
    if severity:
        query["severity"] = severity

    documents = (
        await database.alerts.find(query)
        .sort([("severity_rank", 1), ("created_at", -1)])
        .to_list(length=None)
    )
    return [alert_view(document) for document in documents]


@router.get("/{alert_id}", response_model=AlertResponse)
async def get_alert(alert_id: str):
    """One alert, with what resolved it."""
    database = get_database()
    document = await database.alerts.find_one({"_id": to_object_id(alert_id)})
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found.")

    view = alert_view(document)
    if document.get("status") == "resolved" and not document.get("resolved_by") and document.get("resolved_at"):
        movement = await database.movements.find_one(
            {
                "product_id": document["product_id"],
                "created_at": {"$gte": document["created_at"], "$lte": document["resolved_at"] + timedelta(seconds=5)},
            },
            sort=[("created_at", -1)],
        )
        if movement is not None and document["resolved_at"] - movement["created_at"] <= timedelta(minutes=1):
            view["resolved_by"] = {"type": "movement", "movement_id": str(movement["_id"]), "inferred": True}
    return view


@router.post("/{alert_id}/acknowledge", response_model=AlertResponse)
async def acknowledge_alert(alert_id: str):
    """Mark an alert as seen."""
    database = get_database()
    now = now_utc()

    document = await database.alerts.find_one_and_update(
        {"_id": to_object_id(alert_id), "status": "active"},
        {
            "$set": {"status": "acknowledged", "acknowledged_at": now, "updated_at": now},
            "$push": {"acknowledgements": {"at": now}},
        },
        return_document=True,
    )
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active alert with that id.",
        )

    return alert_view(document)
