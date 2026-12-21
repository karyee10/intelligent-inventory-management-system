import { useState } from "react";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { RecoveryCode } from "../components/RecoveryCode";
import { PasswordInput } from "../components/PasswordInput";

const MIN_PASSWORD_LENGTH = 8;

export function SetPassword() {
  const { user, signOut, finishFirstPassword } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Your password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (password !== confirm) {
      setError("The two passwords are different.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const answer = await api.post("/api/auth/set-password", { new_password: password });
      setRecoveryCode(answer.recovery_code);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (recoveryCode) {
    return (
      <div className="signin-page">
        <div className="signin-card">
          <span className="signin-done-icon">
            <Icon name="checkCircle" size={26} />
          </span>
          <h1 className="signin-title">Your password is set</h1>
          <p className="signin-lead">
            This is your recovery code. If you ever forget your password, you can set a new one with it. Write it down or copy it
            somewhere safe: it is shown only now.
          </p>
          <RecoveryCode code={recoveryCode} />
          <button type="button" className="btn btn-primary signin-submit" onClick={finishFirstPassword}>
            I have saved it, open my inventory
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="signin-page">
      <form className="signin-card" onSubmit={submit} noValidate>
        <div className="signin-brand">
          <span className="signin-logo">
            <Logo size={26} />
          </span>
          <span className="signin-brand-text">
            <strong>IIMS</strong>
            <span>Intelligent Inventory Management System</span>
          </span>
        </div>

        <h1 className="signin-title">Set your new password</h1>
        <p className="signin-lead">
          Welcome, {user?.full_name}. You signed in with a temporary password. Choose your own password to continue.
        </p>

        <div className="form-field">
          <label htmlFor="first-password">New Password</label>
          <PasswordInput
            id="first-password"
            name="new password"
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <span className="field-hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
        </div>

        <div className="form-field">
          <label htmlFor="first-confirm">Confirm New Password</label>
          <PasswordInput
            id="first-confirm"
            name="confirmed password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </div>

        {error && (
          <p className="field-error signin-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn-primary signin-submit" disabled={busy}>
          {busy ? "Saving…" : "Set Password"}
        </button>

        <button type="button" className="link-button signin-back" onClick={signOut}>
          <Icon name="logOut" size={15} /> Sign out
        </button>
      </form>
    </div>
  );
}
