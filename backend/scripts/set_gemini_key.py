"""Put the Gemini API key into backend/.env, then check that it works.

    cd backend && ../.venv/bin/python scripts/set_gemini_key.py
"""

import re
import sys
from getpass import getpass
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
DEFAULT_MODEL = "gemini-flash-lite-latest"


def set_line(text: str, name: str, value: str) -> str:
    """Replace NAME=... if the line exists, otherwise add it."""
    pattern = re.compile(rf"^{name}=.*$", re.MULTILINE)
    line = f"{name}={value}"
    if pattern.search(text):
        return pattern.sub(line, text, count=1)
    return text.rstrip("\n") + f"\n{line}\n"


def main() -> int:
    if not ENV_FILE.exists():
        print(f"No .env file at {ENV_FILE}")
        return 1

    print("Paste your Gemini API key, then press Enter. It stays hidden while you type.\n")
    key = getpass("Gemini API key: ").strip()
    if not key:
        print("Nothing entered, so .env was left unchanged.")
        return 1

    text = ENV_FILE.read_text()
    text = set_line(text, "GEMINI_API_KEY", key)
    if not re.search(r"^GEMINI_MODEL=", text, re.MULTILINE):
        text = set_line(text, "GEMINI_MODEL", DEFAULT_MODEL)
    ENV_FILE.write_text(text)
    print(f"\nSaved. The key is {len(key)} characters long (not shown).")

    model = re.search(r"^GEMINI_MODEL=(.*)$", text, re.MULTILINE).group(1).strip() or DEFAULT_MODEL
    print(f"Testing the key with model '{model}'...")

    from google import genai
    from google.genai import errors, types

    client = genai.Client(api_key=key)
    quiet = types.GenerateContentConfig(
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True)
    )
    try:
        response = client.models.generate_content(
            model=model, contents="Reply with the single word: ready", config=quiet
        )
    except errors.ServerError as error:
        print(f"\nThe key was accepted, but '{model}' is busy right now (HTTP {getattr(error, 'code', '?')}).")
        print("Try again in a minute, or set GEMINI_MODEL in backend/.env to a lighter model such as")
        print("gemini-flash-lite-latest, which is usually less crowded on the free tier.")
        return 1
    except errors.ClientError as error:
        code = getattr(error, "code", None)
        reason = str(getattr(error, "message", "") or error).replace(key, "<key>")[:200]
        if code == 404:
            names = [m.name.removeprefix("models/") for m in client.models.list()]
            flash = [n for n in names if "flash" in n][:8]
            print(f"\nThe key works, but '{model}' is not available to it.")
            print("Set GEMINI_MODEL in backend/.env to one of these, then run this again:")
            for name in flash:
                print(f"  {name}")
            return 1
        if code == 429:
            print("\nThe key is valid but its free quota is used up for now. Try again in a minute.")
            return 1
        print(f"\nGemini refused the request (HTTP {code}).")
        print(f"Google says: {reason}")
        if not (key.startswith("AIza") or key.startswith("AQ.")) or len(key) < 39:
            print(f"The key is {len(key)} characters long and does not look like a Gemini key, which starts")
            print("with 'AIza' or 'AQ.'. Copy it with the copy button at https://aistudio.google.com/apikey")
        return 1

    print(f"Gemini answered: {(response.text or '').strip()}")
    print("\nThe assistant is ready. Restart the backend so it reads the new key:")
    print("  ../.venv/bin/uvicorn app.main:app --reload --port 8000")
    return 0


if __name__ == "__main__":
    sys.exit(main())
