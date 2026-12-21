"""Tests for signing in: passwords, session tokens, recovery codes, lockout, the first sign-in and protected endpoints."""

import asyncio
import re
from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auth import (
    MAX_FAILED_SIGN_INS,
    active_session,
    after_failed_sign_in,
    bearer_token,
    hash_password,
    locked_minutes,
    new_recovery_code,
    new_token,
    normalise_email,
    normalise_recovery_code,
    password_problem,
    token_digest,
    verify_password,
)
from app.main import app
from app.models.auth import AccountUpdate, FirstPassword, PasswordChange, PasswordCheck, PasswordReset, SignIn

NOW = datetime(2026, 10, 25, 10, 0)
PUBLIC = {"/api/health", "/api/auth/sign-in", "/api/auth/reset-password"}


def test_a_temporary_password_opens_nothing():
    with pytest.raises(HTTPException) as refused:
        asyncio.run(active_session({"must_change_password": True}))
    assert refused.value.status_code == 403


def test_a_session_with_the_owners_own_password_is_allowed():
    for session in ({"must_change_password": False}, {}):
        assert asyncio.run(active_session(session)) == session


def test_accounts_cannot_be_created_through_the_website():
    paths = app.openapi()["paths"]
    assert "/api/auth/setup" not in paths
    assert "/api/auth/status" not in paths
    assert "post" not in paths.get("/api/auth/me", {})


def test_the_first_password_cannot_be_blank():
    with pytest.raises(ValidationError):
        FirstPassword(new_password="")


def test_changing_the_password_needs_both_passwords():
    with pytest.raises(ValidationError):
        PasswordChange(current_password="", new_password="kedai-runcit-2027")
    with pytest.raises(ValidationError):
        PasswordChange(current_password="kedai-runcit-2026", new_password="")
    with pytest.raises(ValidationError):
        PasswordCheck(password="")


def test_the_right_password_matches_and_a_wrong_one_does_not():
    stored = hash_password("kedai-runcit-2026")
    assert verify_password("kedai-runcit-2026", stored)
    assert not verify_password("kedai-runcit-2025", stored)


def test_the_password_itself_is_never_stored():
    stored = hash_password("kedai-runcit-2026")
    assert "kedai-runcit-2026" not in stored
    assert stored.startswith("scrypt$")


def test_the_same_password_hashes_differently_each_time():
    assert hash_password("kedai-runcit-2026") != hash_password("kedai-runcit-2026")


@pytest.mark.parametrize("stored", [None, "", "plain-text", "md5$abc$def", "scrypt$x$y$z$bad$bad"])
def test_a_missing_or_damaged_hash_never_matches(stored):
    assert not verify_password("anything", stored)


@pytest.mark.parametrize("password", ["short", "1234567", "        "])
def test_weak_passwords_are_refused(password):
    assert password_problem(password)


def test_a_long_enough_password_is_accepted():
    assert password_problem("kedai-runcit-2026") is None


def test_emails_are_compared_without_case_or_spaces():
    assert normalise_email("  Owner@KedaiMaju.com.my ") == "owner@kedaimaju.com.my"


def test_only_a_digest_of_the_token_is_kept():
    token = new_token()
    assert len(token) >= 40
    assert token_digest(token) == token_digest(token)
    assert token not in token_digest(token)
    assert new_token() != token


@pytest.mark.parametrize("header, expected", [
    ("Bearer abc123", "abc123"),
    ("bearer abc123", "abc123"),
    ("Bearer   ", None),
    ("Basic abc123", None),
    ("abc123", None),
    (None, None),
])
def test_the_token_is_read_only_from_a_bearer_header(header, expected):
    assert bearer_token(header) == expected


def test_a_recovery_code_is_four_groups_without_look_alike_characters():
    code = new_recovery_code()
    assert re.fullmatch(r"[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}", code)
    assert not set(code) & set("01ILO")
    assert new_recovery_code() != code


def test_a_recovery_code_matches_however_it_is_typed():
    code = new_recovery_code()
    stored = hash_password(normalise_recovery_code(code))
    typed = f"  {code.lower().replace('-', ' ')} "
    assert verify_password(normalise_recovery_code(typed), stored)
    assert not verify_password(normalise_recovery_code(new_recovery_code()), stored)


def test_a_reset_needs_the_email_the_code_and_a_new_password():
    with pytest.raises(ValidationError):
        PasswordReset(email="owner@example.com", recovery_code="   ", new_password="kedai-runcit-2026")
    with pytest.raises(ValidationError):
        PasswordReset(email="owner@example.com", recovery_code="7KQM-2XRD-HV4P-9TNB", new_password="")


def test_wrong_passwords_are_counted_until_the_account_locks():
    account = {}
    for attempt in range(1, MAX_FAILED_SIGN_INS):
        account.update(after_failed_sign_in(account, NOW))
        assert account["failed_sign_ins"] == attempt
        assert locked_minutes(account, NOW) == 0
    account.update(after_failed_sign_in(account, NOW))
    assert account["failed_sign_ins"] == 0
    assert locked_minutes(account, NOW) == 5


def test_a_lock_runs_out():
    account = {"locked_until": NOW + timedelta(minutes=5)}
    assert locked_minutes(account, NOW + timedelta(minutes=2)) == 3
    assert locked_minutes(account, NOW + timedelta(minutes=5)) == 0


def test_sign_in_needs_an_email_and_a_password():
    with pytest.raises(ValidationError):
        SignIn(email="   ", password="secret-password")
    with pytest.raises(ValidationError):
        SignIn(email="owner@example.com", password="")


def test_the_account_needs_a_name_and_a_valid_email():
    with pytest.raises(ValidationError):
        AccountUpdate(full_name="  ", email="owner@example.com")
    with pytest.raises(ValidationError):
        AccountUpdate(full_name="Yong Kar Yee", email="not-an-email")


def test_every_endpoint_except_sign_in_and_health_needs_a_session():
    client = TestClient(app)
    paths = app.openapi()["paths"]
    assert set(paths) >= PUBLIC
    answers = {}
    for path, operations in paths.items():
        if path in PUBLIC or not path.startswith("/api/"):
            continue
        url = re.sub(r"\{[^}]+\}", "6a942a23549a4728ce87b98d", path)
        for method in operations:
            answers[f"{method.upper()} {path}"] = client.request(method.upper(), url, json={}).status_code
    assert len(answers) >= 39
    assert {endpoint: code for endpoint, code in answers.items() if code != 401} == {}
