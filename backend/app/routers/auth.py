"""API endpoints for signing in and out, and for the owner's own account."""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pymongo import ReturnDocument

from app.auth import (
    UNKNOWN_ACCOUNT_HASH,
    active_session,
    after_failed_sign_in,
    current_session,
    hash_password,
    locked_minutes,
    new_recovery_code,
    new_token,
    normalise_email,
    normalise_recovery_code,
    password_problem,
    session_expiry,
    token_digest,
    verify_password,
)
from app.db import get_database
from app.inventory import now_utc
from app.models.auth import (
    AccountResponse,
    AccountUpdate,
    FirstPassword,
    PasswordChange,
    PasswordCheck,
    PasswordReset,
    RecoveryCodeResponse,
    SignIn,
    SignInResponse,
)

router = APIRouter(prefix="/api/auth", tags=["Sign In"])

WRONG_PASSWORD = "Your current password is not right."


def account_view(account: dict) -> dict:
    return {
        "full_name": account["full_name"],
        "email": account["email"],
        "must_change_password": bool(account.get("must_change_password")),
    }


def refuse_weak(password: str) -> None:
    problem = password_problem(password)
    if problem:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=problem)


def refuse_if_locked(account: dict | None, now: datetime) -> None:
    if account is not None and (minutes := locked_minutes(account, now)):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many wrong attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''}.",
        )


async def signed_in_account(session: dict) -> dict:
    account = await get_database().users.find_one({"_id": session["user_id"]})
    if account is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This account no longer exists. Please sign in again.")
    return account


async def open_session(database, account: dict, now: datetime) -> dict:
    token = new_token()
    expires_at = session_expiry(now)
    await database.sessions.insert_one(
        {
            "token_digest": token_digest(token),
            "user_id": account["_id"],
            "must_change_password": bool(account.get("must_change_password")),
            "created_at": now,
            "expires_at": expires_at,
        }
    )
    return {"token": token, "expires_at": expires_at}


async def check_current_password(database, account: dict, password: str, now: datetime) -> None:
    """Refuse with 400, not 401, so a mistyped password does not sign the browser out."""
    refuse_if_locked(account, now)
    if not verify_password(password, account.get("password_hash")):
        await database.users.update_one({"_id": account["_id"]}, {"$set": after_failed_sign_in(account, now)})
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=WRONG_PASSWORD)
    await database.users.update_one({"_id": account["_id"]}, {"$set": {"failed_sign_ins": 0}})


@router.post("/sign-in", response_model=SignInResponse)
async def sign_in(payload: SignIn):
    """Check the email and password, and open a session."""
    database = get_database()
    now = now_utc()
    account = await database.users.find_one({"email": normalise_email(payload.email)})
    refuse_if_locked(account, now)

    if account is None:
        verify_password(payload.password, UNKNOWN_ACCOUNT_HASH)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That email and password do not match.")
    if not verify_password(payload.password, account.get("password_hash")):
        await database.users.update_one({"_id": account["_id"]}, {"$set": after_failed_sign_in(account, now)})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That email and password do not match.")

    await database.users.update_one(
        {"_id": account["_id"]}, {"$set": {"failed_sign_ins": 0, "locked_until": None, "last_sign_in_at": now}}
    )
    session = await open_session(database, account, now)
    return {**session, "account": account_view(account)}


@router.post("/reset-password", response_model=RecoveryCodeResponse)
async def reset_password(payload: PasswordReset):
    """Set a new password with the recovery code, when the old password is forgotten."""
    database = get_database()
    now = now_utc()
    account = await database.users.find_one({"email": normalise_email(payload.email)})
    refuse_if_locked(account, now)

    code = normalise_recovery_code(payload.recovery_code)
    if account is None:
        verify_password(code, UNKNOWN_ACCOUNT_HASH)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That email and recovery code do not match.")
    if not account.get("recovery_hash"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This account has no recovery code yet, so the password cannot be reset here. Contact your system provider.",
        )
    if not verify_password(code, account["recovery_hash"]):
        await database.users.update_one({"_id": account["_id"]}, {"$set": after_failed_sign_in(account, now)})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="That email and recovery code do not match.")
    refuse_weak(payload.new_password)

    recovery_code = new_recovery_code()
    await database.users.update_one(
        {"_id": account["_id"]},
        {"$set": {
            "password_hash": hash_password(payload.new_password),
            "recovery_hash": hash_password(normalise_recovery_code(recovery_code)),
            "must_change_password": False,
            "failed_sign_ins": 0,
            "locked_until": None,
            "updated_at": now,
        }},
    )
    await database.sessions.delete_many({"user_id": account["_id"]})
    return {"recovery_code": recovery_code}


@router.post("/set-password", response_model=RecoveryCodeResponse)
async def set_first_password(payload: FirstPassword, session: dict = Depends(current_session)):
    """Replace the temporary password at the first sign-in, and give the owner their recovery code."""
    if not session.get("must_change_password"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Your password has already been set.")
    refuse_weak(payload.new_password)
    database = get_database()
    now = now_utc()
    account = await signed_in_account(session)
    if verify_password(payload.new_password, account.get("password_hash")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Choose a password different from the temporary one.",
        )
    recovery_code = new_recovery_code()
    await database.users.update_one(
        {"_id": account["_id"]},
        {"$set": {
            "password_hash": hash_password(payload.new_password),
            "recovery_hash": hash_password(normalise_recovery_code(recovery_code)),
            "must_change_password": False,
            "updated_at": now,
        }},
    )
    await database.sessions.update_one({"_id": session["_id"]}, {"$set": {"must_change_password": False}})
    await database.sessions.delete_many({"user_id": account["_id"], "_id": {"$ne": session["_id"]}})
    return {"recovery_code": recovery_code}


@router.post("/sign-out", status_code=status.HTTP_204_NO_CONTENT)
async def sign_out(session: dict = Depends(current_session)):
    """End this browser's session."""
    await get_database().sessions.delete_one({"_id": session["_id"]})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=AccountResponse)
async def me(session: dict = Depends(current_session)):
    """The signed-in owner."""
    return account_view(await signed_in_account(session))


@router.put("/me", response_model=AccountResponse)
async def update_me(payload: AccountUpdate, session: dict = Depends(active_session)):
    """Change the owner's name or email."""
    if payload.email is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Email address is required.")
    account = await get_database().users.find_one_and_update(
        {"_id": session["user_id"]},
        {"$set": {"full_name": payload.full_name, "email": normalise_email(payload.email), "updated_at": now_utc()}},
        return_document=ReturnDocument.AFTER,
    )
    if account is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This account no longer exists. Please sign in again.")
    return account_view(account)


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(payload: PasswordChange, session: dict = Depends(active_session)):
    """Change the password, given the current one."""
    database = get_database()
    now = now_utc()
    account = await signed_in_account(session)
    await check_current_password(database, account, payload.current_password, now)
    refuse_weak(payload.new_password)
    await database.users.update_one(
        {"_id": account["_id"]}, {"$set": {"password_hash": hash_password(payload.new_password), "updated_at": now}}
    )
    await database.sessions.delete_many({"user_id": account["_id"], "_id": {"$ne": session["_id"]}})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/recovery-code", response_model=RecoveryCodeResponse)
async def replace_recovery_code(payload: PasswordCheck, session: dict = Depends(active_session)):
    """Make a new recovery code, given the current password."""
    database = get_database()
    now = now_utc()
    account = await signed_in_account(session)
    await check_current_password(database, account, payload.password, now)
    recovery_code = new_recovery_code()
    await database.users.update_one(
        {"_id": account["_id"]},
        {"$set": {"recovery_hash": hash_password(normalise_recovery_code(recovery_code)), "updated_at": now}},
    )
    return {"recovery_code": recovery_code}
