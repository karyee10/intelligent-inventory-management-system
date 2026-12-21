import { useState } from "react";

import { useAuth } from "../context/AuthContext";
import { Icon } from "../components/Icon";
import { Logo } from "../components/Logo";
import { ForgotPassword } from "./ForgotPassword";
import { PasswordInput } from "../components/PasswordInput";

export function SignIn() {
  const { status, signIn, retry } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your email address and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(err.message);
      setPassword("");
      setBusy(false);
    }
  };

  if (forgot) {
    return (
      <div className="signin-page">
        <ForgotPassword
          initialEmail={email.trim()}
          onDone={(typed) => {
            if (typed) setEmail(typed);
            setPassword("");
            setError(null);
            setForgot(false);
          }}
        />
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

        <h1 className="signin-title">Sign in</h1>
        <p className="signin-lead">Sign in to open your inventory.</p>

        {status === "offline" && (
          <div className="signin-note is-warning" role="status">
            <Icon name="warning" size={16} />
            <span>
              Could not reach the server, so your session could not be checked.{" "}
              <button type="button" className="link-button" onClick={retry}>
                Try again
              </button>
            </span>
          </div>
        )}


        <div className="form-field">
          <label htmlFor="signin-email">Email Address</label>
          <input
            id="signin-email"
            type="email"
            autoComplete="username"
            autoFocus
            maxLength={200}
            placeholder="owner@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="form-field">
          <span className="signin-label-row">
            <label htmlFor="signin-password">Password</label>
            <button type="button" className="link-button" onClick={() => setForgot(true)}>
              Forgot password?
            </button>
          </span>
          <PasswordInput
            id="signin-password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        {error && (
          <p className="field-error signin-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn-primary signin-submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>

      </form>
    </div>
  );
}
