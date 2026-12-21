import { useState } from "react";

import { api } from "../api/client";
import { Icon } from "../components/Icon";
import { RecoveryCode } from "../components/RecoveryCode";
import { PasswordInput } from "../components/PasswordInput";

const MIN_PASSWORD_LENGTH = 8;

export function ForgotPassword({ initialEmail = "", onDone }) {
  const [form, setForm] = useState({ email: initialEmail, recovery_code: "", new_password: "", confirm: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState(null);

  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    const { email, recovery_code, new_password, confirm } = form;
    if (!email.trim() || !recovery_code.trim() || !new_password) {
      setError("Fill in your email address, your recovery code and a new password.");
      return;
    }
    if (new_password.length < MIN_PASSWORD_LENGTH) {
      setError(`The new password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (new_password !== confirm) {
      setError("The two new passwords are different.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const answer = await api.post("/api/auth/reset-password", { email: email.trim(), recovery_code, new_password });
      setNewCode(answer.recovery_code);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (newCode) {
    return (
      <div className="signin-card">
        <span className="signin-done-icon">
          <Icon name="checkCircle" size={26} />
        </span>
        <h1 className="signin-title">Password changed</h1>
        <p className="signin-lead">
          Sign in with your new password. Your old recovery code no longer works, so keep this new one somewhere safe. It is shown
          only now.
        </p>
        <RecoveryCode code={newCode} />
        <button type="button" className="btn btn-primary signin-submit" onClick={() => onDone(form.email.trim())}>
          I have saved it, sign in
        </button>
      </div>
    );
  }

  return (
    <form className="signin-card" onSubmit={submit} noValidate>
      <button type="button" className="link-button signin-back" onClick={() => onDone(form.email.trim())}>
        <Icon name="chevronLeft" size={15} /> Back to sign in
      </button>

      <h1 className="signin-title">Forgot password</h1>
      <p className="signin-lead">
        Enter the recovery code you were given when the account was set up, and choose a new password.
      </p>

      <div className="form-field">
        <label htmlFor="reset-email">Email Address</label>
        <input id="reset-email" type="email" autoComplete="username" maxLength={200} value={form.email} onChange={set("email")} />
      </div>

      <div className="form-field">
        <label htmlFor="reset-code">Recovery Code</label>
        <input
          id="reset-code"
          type="text"
          className="signin-code-input"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          value={form.recovery_code}
          onChange={set("recovery_code")}
        />
      </div>

      <div className="form-field">
        <label htmlFor="reset-password">New Password</label>
        <PasswordInput
          id="reset-password"
          name="new password"
          autoComplete="new-password"
          value={form.new_password}
          onChange={set("new_password")}
        />
        <span className="field-hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
      </div>

      <div className="form-field">
        <label htmlFor="reset-confirm">Confirm New Password</label>
        <PasswordInput
          id="reset-confirm"
          name="confirmed password"
          autoComplete="new-password"
          value={form.confirm}
          onChange={set("confirm")}
        />
      </div>

      {error && (
        <p className="field-error signin-error" role="alert">
          {error}
        </p>
      )}

      <button type="submit" className="btn btn-primary signin-submit" disabled={busy}>
        {busy ? "Changing password…" : "Change Password"}
      </button>

      <p className="signin-help">
        Lost the recovery code too? Contact your system provider to reset your password.
      </p>
    </form>
  );
}
