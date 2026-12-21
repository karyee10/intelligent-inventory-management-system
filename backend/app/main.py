"""FastAPI application entry point."""

import json
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import AutoReconnect, ExecutionTimeout, NetworkTimeout, ServerSelectionTimeoutError, WaitQueueTimeoutError

from app.auth import active_session
from app.config import settings
from app.db import close_mongo_connection, connect_to_mongo, get_database
from app.routers import alerts, assistant, auth, categories, delivery_orders, movements, predictions, products, shop, suppliers


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown hooks."""
    await connect_to_mongo()
    yield
    await close_mongo_connection()


app = FastAPI(
    title="Intelligent Inventory Management System",
    description="Backend API for the IIMS capstone project.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health_check():
    """Verify that the API is running and MongoDB is reachable."""
    database = get_database()
    await database.command("ping")

    return {
        "status": "ok",
        "database_connected": True,
        "ai_key_configured": bool(settings.gemini_api_key),
    }


FIELD_LABELS = {
    "full_name": "Full name",
    "sku": "Product code",
    "image_url": "Image",
    "unit_cost": "Cost price",
    "unit_price": "Selling price",
    "min_stock_level": "Minimum level",
    "max_stock_level": "Maximum level",
    "lead_time_days": "Lead time",
    "category_id": "Category",
    "supplier_id": "Supplier",
    "product_id": "Product",
    "contact_person": "Contact person",
    "expiry_date": "Expiry date",
    "manufacturing_date": "Manufacturing date",
    "do_number": "DO number",
    "delivery_date": "Delivery date",
    "items": "Products",
}


@app.exception_handler(AutoReconnect)
@app.exception_handler(NetworkTimeout)
@app.exception_handler(ServerSelectionTimeoutError)
@app.exception_handler(WaitQueueTimeoutError)
@app.exception_handler(ExecutionTimeout)
async def database_unreachable(request: Request, error: Exception):
    """Say the database did not answer, rather than a bare server error."""
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        detail = (
            "The database did not answer in time, so this may or may not have been saved. "
            "Check the list before trying again."
        )
    else:
        detail = "The database did not answer in time. Please try again."
    return JSONResponse(status_code=503, content={"detail": detail})


@app.exception_handler(RequestValidationError)
async def readable_validation_error(request: Request, error: RequestValidationError):
    """Say what was wrong with a request in a sentence, not a list of objects."""
    problems = error.errors()
    first = problems[0] if problems else {}
    field = next((str(part) for part in reversed(first.get("loc", [])) if isinstance(part, str) and part not in ("body", "query", "path")), "")
    message = str(first.get("msg", "Invalid request")).removeprefix("Value error, ")
    kind = first.get("type", "")
    label = FIELD_LABELS.get(field, field.replace("_", " ").capitalize()) if field else "A value"
    context = first.get("ctx") or {}
    if kind == "string_too_short":
        sentence = f"{label} cannot be blank."
    elif kind == "string_too_long":
        sentence = f"{label} is too long: at most {context.get('max_length')} characters."
    elif kind in ("less_than_equal", "greater_than_equal"):
        limit = context.get("le", context.get("ge"))
        limit = f"{limit:,}" if isinstance(limit, (int, float)) else limit
        sentence = f"{label} must be {limit} or {'less' if kind == 'less_than_equal' else 'more'}."
    elif kind in ("missing",):
        sentence = f"{label} is required."
    elif kind.startswith(("datetime", "date")):
        sentence = f"{label} is not a valid date."
    elif field and not message[:1].isupper():
        sentence = f"{label}: {message}."
    else:
        sentence = message if message.endswith(".") else f"{message[:1].upper()}{message[1:]}."
    errors = json.loads(json.dumps(problems, default=str))
    return JSONResponse(status_code=422, content={"detail": sentence, "errors": errors})


app.include_router(auth.router)

for protected in (categories, suppliers, products, movements, delivery_orders, alerts, assistant, predictions, shop):
    app.include_router(protected.router, dependencies=[Depends(active_session)])
