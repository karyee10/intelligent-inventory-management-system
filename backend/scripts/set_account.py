"""Create the shop owner's account, or reset it.

    cd backend && ../.venv/bin/python scripts/set_account.py
"""

import sys
from getpass import getpass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pydantic import ValidationError  # noqa: E402
from pymongo import MongoClient  # noqa: E402

from app.auth import OWNER_ID, hash_password, normalise_email, password_problem  # noqa: E402
from app.config import settings  # noqa: E402
from app.inventory import now_utc  # noqa: E402
from app.models.auth import AccountUpdate  # noqa: E402


def ask(prompt: str, default: str | None = None) -> str:
    shown = f" [{default}]" if default else ""
    answer = input(f"{prompt}{shown}: ").strip()
    return answer or (default or "")


def ask_email(default: str | None) -> str | None:
    while True:
        value = ask("Email address (you sign in with this)", default)
        try:
            checked = AccountUpdate(full_name="owner", email=value).email
        except ValidationError:
            print("  Enter a valid email address, such as owner@example.com.")
            continue
        if checked:
            return normalise_email(checked)
        print("  An email address is needed.")


def ask_password() -> str | None:
    for _ in range(3):
        password = getpass("Temporary password (hidden): ")
        problem = password_problem(password)
        if problem:
            print(f"  {problem}")
            continue
        if getpass("Type it again: ") != password:
            print("  The two passwords were different. Try again.")
            continue
        return password
    return None


def main() -> int:
    client = MongoClient(settings.mongodb_url, serverSelectionTimeoutMS=8000)
    database = client[settings.database_name]
    print(f"Database: {settings.database_name}\n")

    accounts = list(database.users.find({}, {"email": 1, "full_name": 1}))
    existing = accounts[0] if accounts else None
    if len(accounts) > 1:
        print("This system has one account, the owner's, but these accounts exist:")
        for account in accounts:
            print(f"  {account.get('email')}")
        print("The first will become the owner's account and the others will be removed.")
        if ask("Type 'yes' to continue").lower() != "yes":
            print("Nothing was changed.")
            return 1
    elif existing:
        print(f"An account already exists for {existing.get('email')}.")
        if ask("Change its name, email or password? Type 'yes' to continue").lower() != "yes":
            print("Nothing was changed.")
            return 1

    full_name = ask("Your full name", existing.get("full_name") if existing else None)
    if not full_name:
        print("A name is needed. Nothing was changed.")
        return 1
    email = ask_email(existing.get("email") if existing else None)
    password = ask_password()
    if not password:
        print("No password was set. Nothing was changed.")
        return 1

    now = now_utc()
    fields = {"full_name": full_name, "email": email, "password_hash": hash_password(password),
              "recovery_hash": None, "must_change_password": True,
              "failed_sign_ins": 0, "locked_until": None, "updated_at": now}
    if existing:
        removed = database.users.delete_many({"_id": {"$ne": existing["_id"]}}).deleted_count
        database.users.update_one({"_id": existing["_id"]}, {"$set": fields})
        signed_out = database.sessions.delete_many({}).deleted_count
        if removed:
            print(f"\nRemoved {removed} other account{'s' if removed != 1 else ''}.")
        print(f"\nSaved. The account for {email} now has a temporary password.")
        if signed_out:
            print(f"{signed_out} browser session{'s were' if signed_out != 1 else ' was'} signed out.")
    else:
        database.users.insert_one({**fields, "_id": OWNER_ID, "created_at": now})
        print(f"\nAccount created for {email}, with a temporary password.")

    print("Give the owner this email and the temporary password. At the first sign-in they must")
    print("choose their own password, and the system then gives them a recovery code to keep.")

    client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
