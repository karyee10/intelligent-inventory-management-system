"""Put the MongoDB Atlas password into backend/.env, then test the connection.

    cd backend && ../.venv/bin/python scripts/set_db_password.py
"""

import re
import sys
from getpass import getpass
from pathlib import Path
from urllib.parse import quote_plus

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"

PATTERN = re.compile(r"^(MONGODB_URL=mongodb\+srv://[^:@\s]+:)([^@\s]*)(@\S+)$", re.MULTILINE)


def main() -> int:
    if not ENV_FILE.exists():
        print(f"No .env file at {ENV_FILE}")
        return 1

    text = ENV_FILE.read_text()
    match = PATTERN.search(text)
    if not match:
        print("Could not find a line in .env shaped like:")
        print("  MONGODB_URL=mongodb+srv://username:password@cluster-address/...")
        return 1

    print(f"File    : {ENV_FILE}")
    print(f"User    : {match.group(1).split('//')[1].rstrip(':')}")
    print("Password: hidden while you type. Paste it, then press Enter.\n")

    password = getpass("Atlas password: ")
    if not password.strip():
        print("Nothing entered, so .env was left unchanged.")
        return 1

    safe_password = quote_plus(password)

    ENV_FILE.write_text(text[: match.start(2)] + safe_password + text[match.end(2) :])
    print(f"\nSaved. The password is {len(password)} characters long (not shown).")

    print("Testing the connection to Atlas...")
    try:
        from pymongo import MongoClient

        url = PATTERN.search(ENV_FILE.read_text()).group(0).split("=", 1)[1]
        client = MongoClient(url, serverSelectionTimeoutMS=8000)
        client.admin.command("ping")
        client.close()
    except Exception as error:  # noqa: BLE001
        message = str(error)
        print("\nConnection failed.")
        if "bad auth" in message:
            print("Atlas rejected the password. Set a new one in Atlas under")
            print("Security > Database & Network Access > Edit > Edit Password,")
            print("then run this script again.")
        elif "not allowed" in message or "IP" in message:
            print("Your computer's IP address is not on the Atlas access list.")
            print("Add it under Security > Database & Network Access > IP Access List.")
        else:
            print(message[:300])
        return 1

    print("Connected to Atlas successfully.")
    print("\nNow start the backend:")
    print("  ../.venv/bin/uvicorn app.main:app --reload --port 8000")
    return 0


if __name__ == "__main__":
    sys.exit(main())
