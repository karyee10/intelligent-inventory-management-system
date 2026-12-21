"""What the assistant is allowed to do, and the confirmation it needs first."""

import re
from datetime import datetime, timedelta

from google.genai import types
from pydantic import BaseModel, ValidationError

from app.models.category import CategoryCreate
from app.models.movement import MovementCreate
from app.models.product import ProductCreate, ProductUpdate
from app.models.supplier import SupplierCreate, SupplierUpdate

from app.batches import NotEnoughStock, add, batch_date_problem, batches_of, receive, take, total
from app.inventory import units

ACTION_WINDOW_MINUTES = 60

TYPE_LABEL = {"stock_in": "Stock In", "stock_out": "Stock Out", "adjustment": "Adjustment"}

DONE_LINK = {
    "record_stock_movement": ("/movements", "View in Stock Movements"),
    "create_product": ("/products", "Open the product"),
    "update_product": ("/products", "Open the product"),
    "retire_product": ("/products", "View Products"),
    "create_category": ("/categories", "View Categories"),
    "create_supplier": ("/suppliers", "View Suppliers"),
    "update_supplier": ("/suppliers", "View Suppliers"),
}


class ActionNotPossible(Exception):
    """The action cannot be prepared; the message is what the assistant says."""

    def __init__(self, message: str, choices: list[str] | None = None):
        super().__init__(message)
        self.choices = clean_choices(choices or [])


MAX_CHOICES = 8
MAX_CHOICE_LENGTH = 80


def clean_choices(raw) -> list[str]:
    """Tidy a list of options into something safe to show as buttons."""
    if not isinstance(raw, (list, tuple)):
        return []
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in raw:
        if not isinstance(item, str):
            continue
        text = " ".join(item.split())
        if not text or len(text) > MAX_CHOICE_LENGTH or text.lower() in seen:
            continue
        seen.add(text.lower())
        cleaned.append(text)
        if len(cleaned) == MAX_CHOICES:
            break
    return cleaned if len(cleaned) >= 2 else []


_TYPED_ANSWER = re.compile(
    r"\b(price|cost|how many|how much|quantity|amount|date|expir\w*|when|ringgit|rm|"
    r"minimum|maximum|lead time|days|phone|email|address|code|sku|called|name it)\b",
    re.IGNORECASE,
)


def choices_for_question(question: str, choices: list[str], history: list[dict], said: str) -> list[str]:
    """The options worth showing under this question, after two checks."""
    if not choices or _TYPED_ANSWER.search(question or ""):
        return []

    previous = next((turn for turn in reversed(history) if turn.get("role") == "assistant"), None)
    offered_before = {c.lower() for c in (previous or {}).get("choices") or []}
    if offered_before and (said or "").strip().lower() in offered_before:
        if {c.lower() for c in choices} == offered_before:
            return []
    return choices


def _text(value) -> str | None:
    value = value.strip() if isinstance(value, str) else None
    return value or None


def _date(value: datetime | None) -> str | None:
    return value.strftime("%d %b %Y") if value else None


def _money(value) -> str:
    return f"RM{float(value):.2f}"


def _number(value, field: str, *, whole: bool = False):
    """A figure from the model, or a question if it is not one."""
    try:
        number = float(value)
        if not whole:
            return number
        if number != int(number):
            raise ActionNotPossible(f"The {field} has to be a whole number, and {value} is not. What should it be?")
        return int(number)
    except (TypeError, ValueError, OverflowError):
        raise ActionNotPossible(f"I did not understand the {field}. Could you give it to me as a number?")


_MONTHS = (
    "jan january feb february mar march apr april jun june jul july aug august "
    "sep sept september oct october nov november dec december "
    "januari februari mei julai ogos oktober disember"
).split()
_DATE_WORDS = ["expir", "expiry", "best before", "use by", "shelf life", "luput", "tamat", "tempoh"]


def mentions_a_date(text: str) -> bool:
    """Whether the user's own words refer to a date at all."""
    text = (text or "").lower()
    if any(word in text for word in _DATE_WORDS):
        return True
    if any(re.search(rf"\b{month}\b", text) for month in _MONTHS):
        return True
    return bool(re.search(r"\d{1,4}[/-]\d{1,2}", text) or re.search(r"(?<!\d)(19|20)\d{2}(?!\d)", text))


def _read_date(raw: str | None, today: datetime, *, must_be_future: bool = True) -> datetime | None:
    if not raw:
        return None
    try:
        value = datetime.fromisoformat(raw[:10])
    except ValueError:
        raise ActionNotPossible(
            f"I did not understand “{raw}” as a date. Give it to me like 31 December 2026."
        )
    if must_be_future and value.date() < today.date():
        raise ActionNotPossible(
            f"{_date(value)} has already passed, so that stock could not be sold. "
            "Check the date printed on the delivery."
        )
    return value


def _manufacturing_date(arguments: dict, expiry_date: datetime | None, today: datetime, said: str) -> datetime | None:
    """The manufacturing date the user gave for a delivery, checked, or None."""
    raw = _text(arguments.get("manufacturing_date"))
    if not raw or not mentions_a_date(said):
        return None
    value = _read_date(raw, today, must_be_future=False)
    problem = batch_date_problem(value, expiry_date, today)
    if problem:
        raise ActionNotPossible(f"{problem} What is the manufacturing date on the pack?")
    return value


def _score(record: dict, wanted: str, fields: tuple[str, ...]) -> int:
    """How well a record matches what the user called it. 0 means no match."""
    values = [str(record.get(field, "")).lower() for field in fields]
    if any(wanted == value for value in values):
        return 3
    if any(wanted and wanted in value for value in values):
        return 2
    words = {word for word in re.findall(r"[a-z0-9]+", wanted) if len(word) >= 3}
    known = set(re.findall(r"[a-z0-9]+", " ".join(values)))
    return 1 if words and words <= known else 0


def _pick(records: list[dict], wanted: str, *, what: str, fields: tuple[str, ...] = ("name",)) -> dict:
    """The one record the user meant, or an explanation of why there isn't one."""
    wanted = (wanted or "").strip().lower()
    if not wanted:
        raise ActionNotPossible(f"Which {what} did you mean?")

    scored = [(_score(record, wanted, fields), record) for record in records]
    best = max((score for score, _ in scored), default=0)
    if best == 0:
        if 2 <= len(records) <= MAX_CHOICES:
            raise ActionNotPossible(
                f"I could not find a {what} called “{wanted}”. Which of yours did you mean?",
                choices=[record["name"] for record in records],
            )
        known = ", ".join(str(record.get("name")) for record in records[:8]) or "none yet"
        raise ActionNotPossible(
            f"I could not find a {what} called “{wanted}”. The ones you have include: {known}."
        )

    matches = [record for score, record in scored if score == best]
    if len(matches) > 1:
        raise ActionNotPossible(
            f"More than one {what} matches “{wanted}”. Which one did you mean?",
            choices=[record["name"] for record in matches],
        )
    return matches[0]


_NAME_FILLER = {
    "sdn", "bhd", "berhad", "plt", "enterprise", "enterprises", "trading", "company", "co",
    "supplies", "supply", "suppliers", "distributors", "distributor", "wholesalers", "wholesale",
    "food", "foods", "the", "and", "industries", "holdings", "group", "malaysia", "goods",
}


def user_named(record_name: str, said: str) -> bool:
    """Whether the user's own words name this record."""
    said = (said or "").lower()
    name = (record_name or "").lower()
    if name and name in said:
        return True
    spoken = set(re.findall(r"[a-z0-9]+", said))
    distinctive = {w for w in re.findall(r"[a-z0-9]+", name) if len(w) >= 3 and w not in _NAME_FILLER}
    return bool(distinctive & spoken)


def _ask_to_pick(question: str, records: list[dict]) -> ActionNotPossible:
    """A question about which record, with the records as buttons if few enough."""
    if 2 <= len(records) <= MAX_CHOICES:
        return ActionNotPossible(question, choices=[record["name"] for record in records])
    listed = ", ".join(record["name"] for record in records[:MAX_CHOICES]) or "none yet"
    return ActionNotPossible(f"{question} Yours include: {listed}.")


async def resolve_product(database, wanted: str) -> dict:
    products = await database.products.find({"is_active": True}).sort("name", 1).to_list(length=None)
    return _pick(products, wanted, what="product", fields=("sku", "name"))


async def resolve_category(database, wanted: str) -> dict:
    categories = await database.categories.find({}).sort("name", 1).to_list(length=None)
    return _pick(categories, wanted, what="category")


async def resolve_supplier(database, wanted: str) -> dict:
    suppliers = await database.suppliers.find({"is_active": True}).sort("name", 1).to_list(length=None)
    return _pick(suppliers, wanted, what="supplier")


async def _suggest_sku(database, category_name: str, product_name: str) -> str:
    """A code in the same shape as the ones already in use."""
    letters = re.sub(r"[^A-Z]", "", category_name.upper()) or re.sub(r"[^A-Z]", "", product_name.upper())
    prefix = (letters[:3] or "SKU")
    used = {
        str(document["sku"]).upper()
        for document in await database.products.find({}, {"sku": 1}).to_list(length=None)
    }
    number = 1
    while f"{prefix}-{number:03d}" in used:
        number += 1
    return f"{prefix}-{number:03d}"


def _string(description: str, **extra) -> types.Schema:
    return types.Schema(type=types.Type.STRING, description=description, **extra)


def _integer(description: str) -> types.Schema:
    return types.Schema(type=types.Type.INTEGER, description=description)


def _number_schema(description: str) -> types.Schema:
    return types.Schema(type=types.Type.NUMBER, description=description)


RECORD_STOCK_MOVEMENT = types.FunctionDeclaration(
    name="record_stock_movement",
    description=(
        "Prepare a stock movement for the user to confirm. Call this whenever the user asks to "
        "add, receive, restock, remove, sell, deduct, write off, dispose of or correct stock, "
        "for example 'add 10 tins of Coca-Cola' or 'sell 5 boxes of sugar'. "
        "This is the only way stock quantities ever change. "
        "Call it once per movement."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "product": _string("The product's name or SKU, copied from the inventory records."),
            "movement_type": types.Schema(
                type=types.Type.STRING,
                enum=["stock_in", "stock_out", "adjustment"],
                description=(
                    "stock_in for a delivery received or stock added; "
                    "stock_out for stock sold or issued; "
                    "adjustment for correcting a count, or writing off damaged or expired goods."
                ),
            ),
            "quantity": _integer(
                "A whole number of units. Positive for stock_in and stock_out. For an adjustment "
                "use a negative number to reduce the count and a positive number to raise it."
            ),
            "expiry_date": _string(
                "stock_in only: the expiry date printed on this delivery, as YYYY-MM-DD. Only pass "
                "it if the user has told you the date for THIS delivery. Never copy a date out of "
                "the records: a new delivery has its own date."
            ),
            "manufacturing_date": _string(
                "stock_in only, optional: the manufacturing date printed on this delivery, as YYYY-MM-DD. "
                "Only pass it if the user has told you the date. Never ask for it: it is optional."
            ),
            "supplier": _string(
                "stock_in only: the supplier who delivered this stock, by name, only if the user named one. "
                "It may differ from the product's usual supplier: that is allowed and must not be questioned."
            ),
            "reason": _string("Adjustment only, and required for one: why the count is changing, in the user's own words."),
            "reference": _string("An invoice or delivery order number, only if the user gave one. Never a supplier's name."),
        },
        required=["product", "movement_type", "quantity"],
    ),
)

CREATE_PRODUCT = types.FunctionDeclaration(
    name="create_product",
    description=(
        "Prepare a new product for the user to confirm, for example 'create a new product under "
        "beverages called Pepsi'. The category and supplier must already exist; if the user names "
        "one that does not, create it first with create_category or create_supplier. "
        "Ask the user for the cost price and selling price if they have not given them, since a "
        "product without them makes every stock value wrong."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "name": _string("The product's full name, for example 'Pepsi Can 320ml'."),
            "category": _string("An existing category, by name."),
            "supplier": _string("An existing supplier, by name. Ask the user if they have not said."),
            "sku": _string("The product code, only if the user gave one. Otherwise leave it out and one is suggested."),
            "unit": _string("What one unit is called: tin, can, bottle, box, packet, kg. Defaults to 'piece'."),
            "unit_cost": _number_schema("What the business pays for one unit, in ringgit."),
            "unit_price": _number_schema("What the business sells one unit for, in ringgit."),
            "quantity": _integer("How much stock it starts with. Leave out if it starts at zero."),
            "min_stock_level": _integer("The level at which it should be reordered. Leave out if the user has not said."),
            "max_stock_level": _integer("The most that should be held. Leave out if the user has not said."),
            "expiry_date": _string("YYYY-MM-DD, only if it starts with stock AND the user gave the date."),
            "manufacturing_date": _string(
                "YYYY-MM-DD, the manufacturing date of the opening stock, only if it starts with stock AND "
                "the user gave the date. Optional: never ask for it."
            ),
            "location": _string("Where it is kept, for example 'Aisle 3' or 'Chiller'."),
            "description": _string("A short description, only if the user gave one."),
        },
        required=["name", "category"],
    ),
)

UPDATE_PRODUCT = types.FunctionDeclaration(
    name="update_product",
    description=(
        "Prepare a change to an existing product's details for the user to confirm: its price, "
        "cost, reorder levels, location, name, category or supplier. "
        "This CANNOT change how much stock there is. For that, use record_stock_movement. "
        "Pass only the fields that are changing."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "product": _string("The product to change, by name or SKU."),
            "name": _string("A new name."),
            "sku": _string("A new product code."),
            "category": _string("A different existing category, by name."),
            "supplier": _string("A different existing supplier, by name."),
            "unit": _string("A different unit name."),
            "unit_cost": _number_schema("A new cost price in ringgit."),
            "unit_price": _number_schema("A new selling price in ringgit."),
            "min_stock_level": _integer("A new reorder level."),
            "max_stock_level": _integer("A new maximum level."),
            "location": _string("A new storage location."),
            "description": _string("A new description."),
        },
        required=["product"],
    ),
)

RETIRE_PRODUCT = types.FunctionDeclaration(
    name="retire_product",
    description=(
        "Prepare to stop stocking a product, for the user to confirm. Use this when the user says "
        "to remove, delete, discontinue or stop selling an item. Its history is kept, so nothing is "
        "destroyed."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={"product": _string("The product, by name or SKU.")},
        required=["product"],
    ),
)

CREATE_CATEGORY = types.FunctionDeclaration(
    name="create_category",
    description="Prepare a new product category for the user to confirm, for example 'add a category called Frozen Food'.",
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "name": _string("The category name."),
            "description": _string("What belongs in it, only if the user said."),
        },
        required=["name"],
    ),
)

CREATE_SUPPLIER = types.FunctionDeclaration(
    name="create_supplier",
    description=(
        "Prepare a new supplier for the user to confirm. Ask for the lead time in days if the user "
        "has not said, because reorder advice depends on it."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "name": _string("The supplier's business name."),
            "contact_person": _string("Who to speak to there."),
            "phone": _string("Their telephone number."),
            "email": _string("Their email address."),
            "address": _string("Their address."),
            "lead_time_days": _integer("Days between placing an order and the stock arriving."),
            "notes": _string("Anything else the user said about them."),
        },
        required=["name"],
    ),
)

UPDATE_SUPPLIER = types.FunctionDeclaration(
    name="update_supplier",
    description="Prepare a change to an existing supplier's details for the user to confirm. Pass only what is changing.",
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "supplier": _string("The supplier to change, by name."),
            "name": _string("A new name."),
            "contact_person": _string("A new contact person."),
            "phone": _string("A new telephone number."),
            "email": _string("A new email address."),
            "address": _string("A new address."),
            "lead_time_days": _integer("A new lead time in days."),
            "notes": _string("New notes."),
        },
        required=["supplier"],
    ),
)

ASK_USER_TO_CHOOSE = types.FunctionDeclaration(
    name="ask_user_to_choose",
    description=(
        "Ask the user a question that has a small, known set of answers, so they can click one "
        "instead of typing it. Use it whenever you need them to pick a supplier, category, product "
        "or unit from the records, a movement type, or yes or no. Copy each option exactly as it "
        "appears in the records. The options must answer THIS question: never reuse the options from "
        "an earlier question. Do not use it for prices, quantities, dates or anything they must "
        "type, and do not use it for a question with more than 8 sensible answers."
    ),
    parameters=types.Schema(
        type=types.Type.OBJECT,
        properties={
            "question": _string("The question, as you would ask it in words."),
            "choices": types.Schema(
                type=types.Type.ARRAY,
                items=types.Schema(type=types.Type.STRING),
                description="Between 2 and 8 short options, each a complete answer to the question.",
            ),
        },
        required=["question", "choices"],
    ),
)

DECLARATIONS = [
    RECORD_STOCK_MOVEMENT,
    CREATE_PRODUCT,
    UPDATE_PRODUCT,
    RETIRE_PRODUCT,
    CREATE_CATEGORY,
    CREATE_SUPPLIER,
    UPDATE_SUPPLIER,
]
ACTION_NAMES = {declaration.name for declaration in DECLARATIONS}
TOOLS = [types.Tool(function_declarations=[*DECLARATIONS, ASK_USER_TO_CHOOSE])]


def _row(label: str, value) -> dict:
    return {"label": label, "value": str(value)}


async def prepare_movement(database, arguments: dict, today: datetime, said: str = "") -> dict:
    """Turn a movement request into a pending action, or explain why not."""
    movement_type = str(arguments.get("movement_type") or "").strip()
    if movement_type not in TYPE_LABEL:
        raise ActionNotPossible(
            "Do you want to record a delivery received, stock sold, or a correction to the count?",
            choices=["A delivery received", "Stock sold", "A correction to the count"],
        )

    quantity = _number(arguments.get("quantity"), "quantity", whole=True)
    product = await resolve_product(database, arguments.get("product"))
    unit = product.get("unit", "unit")
    name = product["name"]

    if quantity == 0:
        raise ActionNotPossible("A movement has to change the count by something other than zero. How many units?")
    if movement_type != "adjustment" and quantity < 0:
        raise ActionNotPossible(
            f"To take {units(abs(quantity), unit)} of {name} out of stock, I would record a stock-out. Shall I?",
            choices=["Yes, record a stock-out", "No"],
        )

    batches = batches_of(product)
    perishable = any(batch.get("expiry_date") for batch in batches)

    reason = _text(arguments.get("reason"))
    if movement_type == "adjustment" and not reason:
        raise ActionNotPossible(
            f"A correction to the count of {name} has to say why, so it can be explained later. "
            "What is the reason — damaged, expired, a miscount, or something else?",
            choices=["Damaged", "Expired", "Miscounted", "Lost or stolen", "Found extra stock"],
        )

    expiry_date = None
    manufacturing_date = None
    supplier = None
    if movement_type == "stock_in":
        supplier_name = _text(arguments.get("supplier"))
        if supplier_name:
            supplier = await resolve_supplier(database, supplier_name)
        else:
            supplier = await database.suppliers.find_one({"_id": product.get("supplier_id")}, {"name": 1})
        raw = _text(arguments.get("expiry_date"))
        if raw and perishable and not mentions_a_date(said):
            raw = None
        expiry_date = _read_date(raw, today)
        if expiry_date is None and perishable:
            raise ActionNotPossible(
                f"{name} is kept with expiry dates, and each delivery has its own. "
                f"What is the expiry date on this delivery of {units(quantity, unit)}?"
            )
        manufacturing_date = _manufacturing_date(arguments, expiry_date, today, said)

    before = total(batches)
    try:
        if movement_type == "stock_in":
            after_batches, _ = receive(
                batches, quantity, expiry_date=expiry_date, manufacturing_date=manufacturing_date, received_at=today
            )
        elif movement_type == "stock_out":
            after_batches, _ = take(batches, quantity, today)
        elif quantity < 0:
            after_batches, _ = take(batches, -quantity, today, include_expired=True)
        else:
            after_batches, _ = add(batches, quantity, received_at=today, today=today)
    except NotEnoughStock as shortage:
        if movement_type == "stock_out" and shortage.expired:
            raise ActionNotPossible(
                f"Only {units(shortage.available, unit)} of {name} can be sold. {units(shortage.expired, unit)} "
                f"{'has' if shortage.expired == 1 else 'have'} expired. I can prepare an adjustment to dispose of the expired stock instead — shall I?",
                choices=["Yes, dispose of the expired stock", "No"],
            )
        raise ActionNotPossible(
            f"There are only {units(shortage.available, unit)} of {name} in stock, so {abs(quantity)} cannot be taken out."
        )
    after = total(after_batches)

    change = after - before
    details = [
        _row("Product", f"{name} ({product['sku']})"),
        _row("Movement", TYPE_LABEL[movement_type]),
        _row("Quantity", f"{'+' if change > 0 else ''}{units(change, unit)}"),
        _row("Stock level", f"{before} → {units(after, unit)}"),
    ]
    if supplier:
        details.append(_row("Supplier", supplier["name"]))
    if manufacturing_date:
        details.append(_row("Manufacturing date of this delivery", _date(manufacturing_date)))
    if expiry_date:
        details.append(_row("Expiry date of this delivery", _date(expiry_date)))
    if reason:
        details.append(_row("Reason", reason))
    reference = _text(arguments.get("reference"))
    if reference and supplier and user_named(supplier["name"], reference):
        reference = None
    if reference:
        details.append(_row("Reference", reference))

    warnings = []
    minimum = int(product.get("min_stock_level", 0) or 0)
    maximum = int(product.get("max_stock_level", 0) or 0)
    if after == 0:
        warnings.append(f"This leaves {name} out of stock.")
    elif minimum and after < minimum:
        warnings.append(f"This leaves {units(after, unit)}, below the minimum of {minimum}.")
    if maximum and after > maximum:
        warnings.append(f"This goes above the maximum of {units(maximum, unit)}.")

    verb = {"stock_in": "Receive", "stock_out": "Remove", "adjustment": "Correct"}[movement_type]
    return {
        "summary": f"{verb} {units(abs(quantity), unit)} — {name}",
        "details": details,
        "warnings": warnings,
        "movement_type": movement_type,
        "product_id": product["_id"],
        "product_name": name,
        "product_sku": product["sku"],
        "quantity_before": before,
        "quantity_after": after,
        "effect": f"taking the stock from {before} to {after}",
        "arguments": {
            "product": name,
            "movement_type": movement_type,
            "quantity": quantity,
            "supplier": supplier["name"] if supplier else None,
            "manufacturing_date": (manufacturing_date.strftime('%Y-%m-%d') if manufacturing_date else None),
            "expiry_date": (expiry_date.strftime('%Y-%m-%d') if expiry_date else None),
            "reason": reason,
            "reference": reference,
        },
        "target": str(product["_id"]),
        "request": {
            "product_id": str(product["_id"]),
            "movement_type": movement_type,
            "quantity": quantity,
            "supplier_id": str(supplier["_id"]) if supplier else None,
            "reference": reference,
            "reason": reason,
            "manufacturing_date": manufacturing_date,
            "expiry_date": expiry_date,
        },
    }


async def prepare_new_product(database, arguments: dict, today: datetime, said: str = "") -> dict:
    """A new product, with everything the Products screen would have asked for."""
    name = _text(arguments.get("name"))
    if not name:
        raise ActionNotPossible("What should the new product be called?")

    categories = await database.categories.find({}).sort("name", 1).to_list(length=None)
    category_name = _text(arguments.get("category"))
    category = await resolve_category(database, category_name) if category_name else None
    if category is None or not user_named(category["name"], said):
        raise _ask_to_pick(f"Which category should {name} go under?", categories)

    suppliers = await database.suppliers.find({"is_active": True}).sort("name", 1).to_list(length=None)
    supplier_name = _text(arguments.get("supplier"))
    supplier = await resolve_supplier(database, supplier_name) if supplier_name else None
    if supplier is None or not user_named(supplier["name"], said):
        raise _ask_to_pick(f"Who supplies {name}?", suppliers)

    existing = await database.products.find_one(
        {"name": name}, collation={"locale": "en", "strength": 2}
    )
    if existing:
        raise ActionNotPossible(
            f"You already have a product called {existing['name']} ({existing['sku']}). "
            "Did you mean to record stock for it instead?",
            choices=[f"Yes, record stock for {existing['name']}", "No, cancel"],
        )

    if arguments.get("unit_cost") is None or arguments.get("unit_price") is None:
        raise ActionNotPossible(
            f"What does {name} cost you per unit, and what do you sell it for? "
            "Without both, the stock value and profit figures would be wrong."
        )
    unit_cost = _number(arguments.get("unit_cost"), "cost price")
    unit_price = _number(arguments.get("unit_price"), "selling price")
    if unit_cost < 0 or unit_price < 0:
        raise ActionNotPossible("A price cannot be negative. What are the correct figures?")

    sku = (_text(arguments.get("sku")) or "").upper() or await _suggest_sku(database, category["name"], name)
    clash = await database.products.find_one({"sku": sku}, collation={"locale": "en", "strength": 2})
    if clash:
        raise ActionNotPossible(f"The code {sku} is already used by {clash['name']}. What code should this one have?")

    unit = _text(arguments.get("unit")) or "piece"
    quantity = _number(arguments.get("quantity"), "opening stock", whole=True) if arguments.get("quantity") else 0
    minimum = _number(arguments.get("min_stock_level"), "minimum level", whole=True) if arguments.get("min_stock_level") else 0
    maximum = _number(arguments.get("max_stock_level"), "maximum level", whole=True) if arguments.get("max_stock_level") else 0
    location = _text(arguments.get("location"))
    description = _text(arguments.get("description"))

    raw = _text(arguments.get("expiry_date"))
    expiry_date = _read_date(raw if mentions_a_date(said) else None, today)
    manufacturing_date = _manufacturing_date(arguments, expiry_date, today, said) if quantity else None
    if maximum and maximum <= minimum:
        raise ActionNotPossible(
            f"The maximum level ({maximum}) must be above the minimum ({minimum}), or {name} would always be "
            "either low or overstocked. Which figures did you mean?"
        )

    details = [
        _row("Name", name),
        _row("Product code", sku),
        _row("Category", category["name"]),
        _row("Supplier", supplier["name"]),
        _row("Unit", unit),
        _row("Cost price", f"{_money(unit_cost)} per {unit}"),
        _row("Selling price", f"{_money(unit_price)} per {unit}"),
        _row("Opening stock", units(quantity, unit)),
        _row("Reorder levels", f"{minimum} min · {maximum} max"),
    ]
    if manufacturing_date:
        details.append(_row("Manufacturing date of the opening stock", _date(manufacturing_date)))
    if expiry_date:
        details.append(_row("Expiry date of the opening stock", _date(expiry_date)))
    if location:
        details.append(_row("Storage location", location))
    if description:
        details.append(_row("Description", description))

    warnings = []
    if not minimum:
        warnings.append("No minimum level is set, so it will not raise a low-stock alert. Tell me one if you want it to.")
    if not quantity:
        warnings.append("It starts with no stock. Record a delivery when the first one arrives.")
    if unit_price < unit_cost:
        warnings.append(f"The selling price ({_money(unit_price)}) is below the cost ({_money(unit_cost)}).")

    return {
        "summary": f"Add a new product — {name}",
        "details": details,
        "warnings": warnings,
        "product_name": name,
        "product_sku": sku,
        "effect": f"in {category['name']}, supplied by {supplier['name']}",
        "arguments": {
            "name": name,
            "sku": sku,
            "category": category["name"],
            "supplier": supplier["name"],
            "unit": unit,
            "unit_cost": unit_cost,
            "unit_price": unit_price,
            "quantity": quantity,
            "min_stock_level": minimum,
            "max_stock_level": maximum,
            "manufacturing_date": (manufacturing_date.strftime('%Y-%m-%d') if manufacturing_date else None),
            "expiry_date": (expiry_date.strftime('%Y-%m-%d') if expiry_date else None),
            "location": location,
            "description": description,
        },
        "target": None,
        "request": {
            "sku": sku,
            "name": name,
            "description": description,
            "category_id": str(category["_id"]),
            "supplier_id": str(supplier["_id"]),
            "unit": unit,
            "unit_cost": unit_cost,
            "unit_price": unit_price,
            "quantity": quantity,
            "min_stock_level": minimum,
            "max_stock_level": maximum,
            "manufacturing_date": manufacturing_date,
            "expiry_date": expiry_date,
            "location": location,
        },
    }


PRODUCT_FIELDS = [
    ("name", "Name", _text, None),
    ("sku", "Product code", lambda v: (_text(v) or "").upper() or None, None),
    ("unit", "Unit", _text, None),
    ("unit_cost", "Cost price", lambda v: _number(v, "cost price"), _money),
    ("unit_price", "Selling price", lambda v: _number(v, "selling price"), _money),
    ("min_stock_level", "Minimum level", lambda v: _number(v, "minimum level", whole=True), None),
    ("max_stock_level", "Maximum level", lambda v: _number(v, "maximum level", whole=True), None),
    ("location", "Storage location", _text, None),
    ("description", "Description", _text, None),
]

SUPPLIER_FIELDS = [
    ("name", "Name", _text, None),
    ("contact_person", "Contact person", _text, None),
    ("phone", "Telephone", _text, None),
    ("email", "Email", _text, None),
    ("address", "Address", _text, None),
    ("lead_time_days", "Lead time", lambda v: _number(v, "lead time", whole=True), lambda v: f"{v} days"),
    ("notes", "Notes", _text, None),
]


def _changes(record: dict, arguments: dict, fields) -> tuple[dict, list[dict]]:
    """The fields that would actually change, and how to show them."""
    request: dict = {}
    details: list[dict] = []
    for key, label, read, show in fields:
        if arguments.get(key) is None:
            continue
        new = read(arguments[key])
        if new is None:
            continue
        old = record.get(key)
        if old == new or (isinstance(old, float) and float(new) == old):
            continue
        request[key] = new
        display = show or str
        details.append(_row(label, f"{display(old) if old not in (None, '') else '—'} → {display(new)}"))
    return request, details


async def prepare_product_change(database, arguments: dict, today: datetime, said: str = "") -> dict:
    """A change to a product's details."""
    product = await resolve_product(database, arguments.get("product"))
    name = product["name"]

    if arguments.get("quantity") is not None:
        raise ActionNotPossible(
            f"The stock of {name} cannot be edited directly, because every change has to be explainable. "
            "Tell me what happened — a delivery, a sale, or a miscount — and I will record it as a movement.",
            choices=[f"A delivery of {name} arrived", f"Some {name} was sold", f"The count of {name} is wrong"],
        )

    request, details = _changes(product, arguments, PRODUCT_FIELDS)
    named: dict = {}

    if _text(arguments.get("category")):
        category = await resolve_category(database, arguments["category"])
        if category["_id"] != product.get("category_id"):
            request["category_id"] = str(category["_id"])
            named["category"] = category["name"]
            details.append(_row("Category", f"{product.get('category_name') or '—'} → {category['name']}"))
    if _text(arguments.get("supplier")):
        supplier = await resolve_supplier(database, arguments["supplier"])
        if supplier["_id"] != product.get("supplier_id"):
            request["supplier_id"] = str(supplier["_id"])
            named["supplier"] = supplier["name"]
            details.append(_row("Supplier", f"→ {supplier['name']}"))

    if not request:
        raise ActionNotPossible(f"Nothing would change on {name}. What would you like me to change?")

    if "sku" in request:
        clash = await database.products.find_one(
            {"sku": request["sku"], "_id": {"$ne": product["_id"]}}, collation={"locale": "en", "strength": 2}
        )
        if clash:
            raise ActionNotPossible(f"The code {request['sku']} is already used by {clash['name']}.")

    warnings = []
    cost = request.get("unit_cost", product.get("unit_cost") or 0)
    price = request.get("unit_price", product.get("unit_price") or 0)
    if price < cost:
        warnings.append(f"The selling price ({_money(price)}) would be below the cost ({_money(cost)}).")
    minimum = request.get("min_stock_level", product.get("min_stock_level") or 0)
    maximum = request.get("max_stock_level", product.get("max_stock_level") or 0)
    if maximum and maximum <= minimum:
        raise ActionNotPossible(
            f"The maximum level ({maximum}) must be above the minimum ({minimum}). Which figures did you mean?"
        )
    if minimum and int(product.get("quantity", 0)) < minimum:
        warnings.append(f"Stock is {product.get('quantity', 0)}, so this will raise a low-stock alert straight away.")

    return {
        "summary": f"Change {name}",
        "details": [_row("Product", f"{name} ({product['sku']})"), *details],
        "warnings": warnings,
        "product_id": product["_id"],
        "product_name": name,
        "product_sku": product["sku"],
        "effect": f"changing {len(details)} detail{'s' if len(details) != 1 else ''}",
        "arguments": {
            "product": name,
            **{key: value for key, value in request.items() if key not in ("category_id", "supplier_id")},
            **named,
        },
        "target": str(product["_id"]),
        "request": {"product_id": str(product["_id"]), **request},
    }


async def prepare_retirement(database, arguments: dict, today: datetime, said: str = "") -> dict:
    """Stop stocking a product."""
    product = await resolve_product(database, arguments.get("product"))
    quantity = int(product.get("quantity", 0))
    unit = product.get("unit", "unit")

    warnings = ["Its stock movements are kept, but it will no longer appear in lists or accept stock."]
    if quantity > 0:
        warnings.insert(0, f"There are still {units(quantity, unit)} in stock, worth {_money(quantity * float(product.get('unit_cost') or 0))} at cost.")

    return {
        "summary": f"Stop stocking {product['name']}",
        "details": [
            _row("Product", f"{product['name']} ({product['sku']})"),
            _row("Stock on hand", units(quantity, unit)),
            _row("What happens", "It is hidden from the Products screen and its open alerts are closed."),
        ],
        "warnings": warnings,
        "product_id": product["_id"],
        "product_name": product["name"],
        "product_sku": product["sku"],
        "effect": "keeping its history",
        "arguments": {"product": product["name"]},
        "target": str(product["_id"]),
        "request": {"product_id": str(product["_id"])},
    }


async def prepare_new_category(database, arguments: dict, today: datetime, said: str = "") -> dict:
    name = _text(arguments.get("name"))
    if not name:
        raise ActionNotPossible("What should the new category be called?")

    existing = await database.categories.find_one({"name": name}, collation={"locale": "en", "strength": 2})
    if existing:
        raise ActionNotPossible(f"You already have a category called {existing['name']}.")

    description = _text(arguments.get("description"))
    details = [_row("Name", name)]
    if description:
        details.append(_row("Description", description))

    return {
        "summary": f"Add a new category — {name}",
        "details": details,
        "warnings": [],
        "effect": "so products can be filed under it",
        "arguments": {"name": name, "description": description},
        "target": None,
        "request": {"name": name, "description": description},
    }


async def prepare_new_supplier(database, arguments: dict, today: datetime, said: str = "") -> dict:
    name = _text(arguments.get("name"))
    if not name:
        raise ActionNotPossible("What is the supplier called?")

    existing = await database.suppliers.find_one({"name": name}, collation={"locale": "en", "strength": 2})
    if existing:
        raise ActionNotPossible(f"You already have a supplier called {existing['name']}.")

    lead_time = _number(arguments.get("lead_time_days"), "lead time", whole=True) if arguments.get("lead_time_days") is not None else 3
    if not 0 <= lead_time <= 365:
        raise ActionNotPossible("A lead time has to be between 0 and 365 days. How many days do they take?")

    request = {
        "name": name,
        "contact_person": _text(arguments.get("contact_person")),
        "phone": _text(arguments.get("phone")),
        "email": _text(arguments.get("email")),
        "address": _text(arguments.get("address")),
        "lead_time_days": lead_time,
        "notes": _text(arguments.get("notes")),
    }

    details = [_row("Name", name), _row("Lead time", f"{lead_time} days")]
    for key, label in [("contact_person", "Contact person"), ("phone", "Telephone"), ("email", "Email"), ("address", "Address")]:
        if request[key]:
            details.append(_row(label, request[key]))

    warnings = []
    if arguments.get("lead_time_days") is None:
        warnings.append("You did not say how long they take to deliver, so I have assumed 3 days. Tell me if it is different.")

    return {
        "summary": f"Add a new supplier — {name}",
        "details": details,
        "warnings": warnings,
        "effect": "so products can be ordered from them",
        "arguments": dict(request),
        "target": None,
        "request": request,
    }


async def prepare_supplier_change(database, arguments: dict, today: datetime, said: str = "") -> dict:
    supplier = await resolve_supplier(database, arguments.get("supplier"))
    request, details = _changes(supplier, arguments, SUPPLIER_FIELDS)
    if not request:
        raise ActionNotPossible(f"Nothing would change on {supplier['name']}. What would you like me to change?")

    return {
        "summary": f"Change {supplier['name']}",
        "details": [_row("Supplier", supplier["name"]), *details],
        "warnings": [],
        "effect": f"changing {len(details)} detail{'s' if len(details) != 1 else ''}",
        "arguments": {"supplier": supplier["name"], **request},
        "target": str(supplier["_id"]),
        "request": {"supplier_id": str(supplier["_id"]), **request},
    }


REQUEST_MODELS: dict[str, tuple[type[BaseModel], tuple[str, ...]]] = {
    "record_stock_movement": (MovementCreate, ()),
    "create_product": (ProductCreate, ()),
    "update_product": (ProductUpdate, ("product_id",)),
    "create_category": (CategoryCreate, ()),
    "create_supplier": (SupplierCreate, ()),
    "update_supplier": (SupplierUpdate, ("supplier_id",)),
}


def _rule_broken(error: ValidationError) -> str:
    """The first broken rule, in words, using the labels the card shows."""
    problem = error.errors()[0]
    key = str(problem["loc"][0]) if problem.get("loc") else ""
    label = FIELD_SPECS.get(key, (key.replace("_", " ").capitalize(), ""))[0]
    context = problem.get("ctx") or {}
    kind = problem.get("type", "")
    if kind == "greater_than_equal":
        return f"{label} must be {context.get('ge')} or more."
    if kind == "less_than_equal":
        return f"{label} must be {context.get('le')} or less."
    if kind == "string_too_long":
        return f"{label} is too long: at most {context.get('max_length')} characters."
    if kind == "string_too_short":
        return f"{label} cannot be empty."
    message = str(problem.get("msg", "is not valid")).removeprefix("Value error, ")
    if not key:
        return f"{message[:1].upper()}{message[1:]}."
    return f"{label}: {message}."


def check_request(kind: str, request: dict) -> None:
    """Refuse a card that the endpoint would reject when it is confirmed."""
    model = REQUEST_MODELS.get(kind)
    if not model:
        return
    schema, in_url = model
    try:
        schema(**{key: value for key, value in request.items() if key not in in_url})
    except ValidationError as error:
        raise ActionNotPossible(_rule_broken(error)) from None


PREPARE = {
    "record_stock_movement": prepare_movement,
    "create_product": prepare_new_product,
    "update_product": prepare_product_change,
    "retire_product": prepare_retirement,
    "create_category": prepare_new_category,
    "create_supplier": prepare_new_supplier,
    "update_supplier": prepare_supplier_change,
}


async def prepare(database, name: str, arguments: dict, today: datetime, said: str = "") -> dict:
    """Prepare whichever action the model asked for."""
    if name not in PREPARE:
        raise ActionNotPossible("I cannot do that one. Tell me what you need and I will say which screen does it.")
    prepared = await PREPARE[name](database, arguments or {}, today, said)
    check_request(name, prepared["request"])
    prepared["kind"] = name
    return prepared


FIELD_SPECS = {
    "name": ("Name", "text"),
    "sku": ("Product code", "text"),
    "category": ("Category", "category"),
    "supplier": ("Supplier", "supplier"),
    "unit": ("Unit", "text"),
    "unit_cost": ("Cost price (RM)", "money"),
    "unit_price": ("Selling price (RM)", "money"),
    "quantity": ("Quantity", "number"),
    "min_stock_level": ("Minimum level", "number"),
    "max_stock_level": ("Maximum level", "number"),
    "manufacturing_date": ("Manufacturing date", "date"),
    "expiry_date": ("Expiry date", "date"),
    "location": ("Storage location", "text"),
    "description": ("Description", "textarea"),
    "reason": ("Reason", "text"),
    "reference": ("Reference", "text"),
    "contact_person": ("Contact person", "text"),
    "phone": ("Phone", "text"),
    "email": ("Email", "text"),
    "address": ("Address", "textarea"),
    "lead_time_days": ("Lead time (days)", "number"),
    "notes": ("Notes", "textarea"),
}

NEW_PRODUCT_FIELDS = [
    "name", "sku", "category", "supplier", "unit", "unit_cost", "unit_price",
    "quantity", "min_stock_level", "max_stock_level", "manufacturing_date", "expiry_date", "location",
]


def editable_keys(action: dict) -> list[str]:
    """Which of a card's arguments can be changed from the card itself."""
    kind = action.get("kind")
    arguments = action.get("arguments") or {}
    if kind == "record_stock_movement":
        keys = ["quantity"]
        if arguments.get("movement_type") == "stock_in":
            keys += ["supplier", "manufacturing_date", "expiry_date"]
        if arguments.get("movement_type") == "adjustment":
            keys.append("reason")
        return keys + ["reference"]
    if kind == "create_product":
        return NEW_PRODUCT_FIELDS
    if kind == "create_category":
        return ["name", "description"]
    if kind == "create_supplier":
        return ["name", "contact_person", "phone", "email", "lead_time_days", "address"]
    if kind in ("update_product", "update_supplier"):
        return [key for key in arguments if key in FIELD_SPECS]
    return []


def editable_fields(action: dict, options: dict[str, list[str]]) -> list[dict]:
    """The card's editable fields, with their current values, for the screen."""
    arguments = action.get("arguments") or {}
    fields = []
    for key in editable_keys(action):
        label, kind = FIELD_SPECS[key]
        field = {"key": key, "label": label, "type": kind, "value": arguments.get(key)}
        if kind in ("category", "supplier"):
            field["options"] = options.get(kind, [])
        fields.append(field)
    return fields


_EDIT_OF_NEW = {"update_product": ("create_product", "product"), "update_supplier": ("create_supplier", "supplier")}


def _same_name(a, b) -> bool:
    return " ".join(str(a or "").lower().split()) == " ".join(str(b or "").lower().split())


def aim_at_pending_card(name: str, arguments: dict, history: list[dict]) -> tuple[str, dict]:
    """Turn a change to a not-yet-created record into a change to its card."""
    if name not in _EDIT_OF_NEW:
        return name, arguments
    create_kind, target_key = _EDIT_OF_NEW[name]
    for turn in reversed(history):
        card = turn.get("card")
        if not card or card.get("status") != "pending" or card.get("kind") != create_kind:
            continue
        card_arguments = card.get("arguments") or {}
        if _same_name(card_arguments.get("name"), arguments.get(target_key)):
            changes = {key: value for key, value in arguments.items() if key != target_key and value not in (None, "")}
            return create_kind, {**card_arguments, **changes}
    return name, arguments


async def revise(database, action: dict, changes: dict, today: datetime) -> tuple[dict, str]:
    """Apply edits to a card and prepare it again from scratch."""
    allowed = set(editable_keys(action))
    unknown = sorted(set(changes) - allowed)
    if unknown:
        raise ActionNotPossible(f"This card cannot change {', '.join(unknown)} from here. Ask me in the chat instead.")

    arguments = {**(action.get("arguments") or {}), **changes}
    typed = " ".join(str(value) for value in changes.values() if value not in (None, ""))
    said = f"{action.get('said', '')} {typed}".strip()
    prepared = await prepare(database, action["kind"], arguments, today, said)
    return prepared, said


def confirmation_line(action: dict) -> str:
    """What the assistant says when it puts a card on the screen."""
    warning = (" " + " ".join(action["warnings"])) if action["warnings"] else ""
    return (
        f"I have prepared this: {action['summary']}, {action['effect']}.{warning} "
        "Nothing is saved yet — check it and press Confirm below."
    )


def is_stale(action: dict, now: datetime) -> bool:
    prepared_at = action.get("prepared_at") or action["created_at"]
    return now - prepared_at > timedelta(minutes=ACTION_WINDOW_MINUTES)


NOTE = "Prepared by the AI assistant and confirmed on screen."


async def execute(action: dict) -> dict:
    """Make the change."""
    check_request(action["kind"], action["request"])
    kind = action["kind"]
    request = dict(action["request"])
    path, link_label = DONE_LINK[kind]

    if kind == "record_stock_movement":
        from app.models.movement import MovementCreate
        from app.routers.movements import record_movement

        movement = await record_movement(
            MovementCreate(**request, note=NOTE)
        )
        return {
            "message": f"Recorded. {movement['product_name']} is now at {movement['quantity_after']} in stock.",
            "movement": movement,
            "link": path,
            "link_label": link_label,
        }

    if kind == "create_product":
        from app.models.product import ProductCreate
        from app.routers.products import create_product

        product = await create_product(ProductCreate(**request))
        return {
            "message": f"Added {product['name']} ({product['sku']}) to your products.",
            "link": f"/products/{product['id']}",
            "link_label": link_label,
        }

    if kind == "update_product":
        from app.models.product import ProductUpdate
        from app.routers.products import update_product

        product_id = request.pop("product_id")
        product = await update_product(product_id, ProductUpdate(**request))
        return {
            "message": f"Updated {product['name']}.",
            "link": f"/products/{product['id']}",
            "link_label": link_label,
        }

    if kind == "retire_product":
        from app.routers.products import deactivate_product

        await deactivate_product(request["product_id"])
        return {
            "message": f"{action['product_name']} is no longer stocked. Its history is kept.",
            "link": path,
            "link_label": link_label,
        }

    if kind == "create_category":
        from app.models.category import CategoryCreate
        from app.routers.categories import create_category

        category = await create_category(CategoryCreate(**request))
        return {"message": f"Added the category {category['name']}.", "link": path, "link_label": link_label}

    if kind == "create_supplier":
        from app.models.supplier import SupplierCreate
        from app.routers.suppliers import create_supplier

        supplier = await create_supplier(SupplierCreate(**request))
        return {"message": f"Added {supplier['name']} to your suppliers.", "link": path, "link_label": link_label}

    if kind == "update_supplier":
        from app.models.supplier import SupplierUpdate
        from app.routers.suppliers import update_supplier

        supplier_id = request.pop("supplier_id")
        supplier = await update_supplier(supplier_id, SupplierUpdate(**request))
        return {"message": f"Updated {supplier['name']}.", "link": path, "link_label": link_label}

    raise ActionNotPossible("That action is no longer supported.")
