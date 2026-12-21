"""Signing in: the owner's account, its password and the sessions it opens."""

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta

from fastapi import Depends, Header, HTTPException, status

from app.db import get_database
from app.inventory import now_utc

SCRYPT_N, SCRYPT_R, SCRYPT_P = 2**14, 8, 1
SESSION_DAYS = 30
MAX_FAILED_SIGN_INS = 5
LOCK_MINUTES = 5
MIN_PASSWORD_LENGTH = 8
RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
RECOVERY_GROUPS, RECOVERY_GROUP_LENGTH = 4, 4
OWNER_ID = "owner"


def _encode(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def hash_password(password: str) -> str:
    """A salted scrypt hash, stored with its settings so they can change later."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_encode(salt)}${_encode(digest)}"


def verify_password(password: str, stored: str | None) -> bool:
    """Whether the password matches the stored hash, compared in constant time."""
    try:
        scheme, n, r, p, salt, digest = (stored or "").split("$")
        if scheme != "scrypt":
            return False
        candidate = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(candidate, base64.b64decode(digest))


UNKNOWN_ACCOUNT_HASH = hash_password(secrets.token_urlsafe(16))


def password_problem(password: str) -> str | None:
    """Why a new password cannot be used, or None if it is acceptable."""
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"The password must be at least {MIN_PASSWORD_LENGTH} characters long."
    if not password.strip():
        return "The password cannot be only spaces."
    return None


def normalise_email(email: str) -> str:
    return email.strip().lower()


def new_recovery_code() -> str:
    """A code such as 7KQM-2XRD-HV4P-9TNB, without letters that look like digits."""
    groups = ("".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(RECOVERY_GROUP_LENGTH)) for _ in range(RECOVERY_GROUPS))
    return "-".join(groups)


def normalise_recovery_code(code: str) -> str:
    """The code as stored: capital letters and digits only, so spaces and dashes do not matter."""
    return "".join(ch for ch in code.upper() if ch.isalnum())


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def session_expiry(now: datetime) -> datetime:
    return now + timedelta(days=SESSION_DAYS)


def locked_minutes(account: dict, now: datetime) -> int:
    """Minutes left before the account can try again, or 0 if it is not locked."""
    until = account.get("locked_until")
    if not until or until <= now:
        return 0
    return max(1, round((until - now).total_seconds() / 60))


def after_failed_sign_in(account: dict, now: datetime) -> dict:
    """What to save after a wrong password: count it, and lock after too many."""
    failed = int(account.get("failed_sign_ins") or 0) + 1
    if failed >= MAX_FAILED_SIGN_INS:
        return {"failed_sign_ins": 0, "locked_until": now + timedelta(minutes=LOCK_MINUTES)}
    return {"failed_sign_ins": failed}


def bearer_token(authorization: str | None) -> str | None:
    """The token from an 'Authorization: Bearer ...' header, if there is one."""
    scheme, _, token = (authorization or "").partition(" ")
    token = token.strip()
    return token if scheme.lower() == "bearer" and token else None


async def current_session(authorization: str | None = Header(default=None)) -> dict:
    """The signed-in session for this request, or 401 if there is none."""
    token = bearer_token(authorization)
    if token is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Please sign in to continue.")
    session = await get_database().sessions.find_one({"token_digest": token_digest(token), "expires_at": {"$gt": now_utc()}})
    if session is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Your session has ended. Please sign in again.")
    return session


async def active_session(session: dict = Depends(current_session)) -> dict:
    """A session allowed to use the system: its temporary password has been replaced."""
    if session.get("must_change_password"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Set your new password first.")
    return session
