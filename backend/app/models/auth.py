"""Pydantic models for signing in and the owner's account."""

from pydantic import BaseModel, Field

from app.models.common import Required, UtcDatetime
from app.models.supplier import Email


class SignIn(BaseModel):
    """The email and password typed on the sign-in page."""

    email: Required(200)
    password: str = Field(min_length=1, max_length=200)


class AccountUpdate(BaseModel):
    """The owner's name and email, changed on the Settings page."""

    full_name: Required(100)
    email: Email


class AccountResponse(BaseModel):
    """The signed-in owner, as shown in the sidebar and on the Settings page."""

    full_name: str
    email: str
    must_change_password: bool = False


class SignInResponse(BaseModel):
    """The session token the browser sends with every request, and who it belongs to."""

    token: str
    expires_at: UtcDatetime
    account: AccountResponse


class FirstPassword(BaseModel):
    """The owner's own password, replacing the temporary one at the first sign-in."""

    new_password: str = Field(min_length=1, max_length=200)


class PasswordChange(BaseModel):
    """The current password and the new one, typed on the Settings page."""

    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=1, max_length=200)


class PasswordCheck(BaseModel):
    """The current password, asked again before a new recovery code is made."""

    password: str = Field(min_length=1, max_length=200)


class PasswordReset(BaseModel):
    """The email, the recovery code and the new password typed on the Forgot Password page."""

    email: Required(200)
    recovery_code: Required(40)
    new_password: str = Field(min_length=1, max_length=200)


class RecoveryCodeResponse(BaseModel):
    """A new recovery code, shown once."""

    recovery_code: str
