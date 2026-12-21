import { useState } from "react";

import { api } from "../api/client";
import { FormField, FormSection } from "./FormPage";
import { Icon } from "./Icon";
import { RecoveryCode } from "./RecoveryCode";
import { PasswordInput } from "./PasswordInput";

const MIN_PASSWORD_LENGTH = 8;
const EMPTY = { current: "", next: "", confirm: "" };

export function PasswordSettings() {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(null);
  const [done, setDone] = useState(null);
  const [recoveryCode, setRecoveryCode] = useState(null);

  const set = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setDone(null);
  };

  const keepEnterHere = (action) => (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      action();
    }
  };

  const changePassword = async () => {
    const found = {};
    if (!form.current) found.current = "Enter your current password.";
    if (form.next.length < MIN_PASSWORD_LENGTH) found.next = `At least ${MIN_PASSWORD_LENGTH} characters.`;
    else if (form.next === form.current) found.next = "Choose a password different from the current one.";
    if (!found.next && form.confirm !== form.next) found.confirm = "The two new passwords are different.";
    setErrors(found);
    setRecoveryCode(null);
    if (Object.keys(found).length) return;
    setBusy("password");
    try {
      await api.post("/api/auth/change-password", { current_password: form.current, new_password: form.next });
      setForm(EMPTY);
      setDone("Your password has been changed. Any other device that was signed in has been signed out.");
    } catch (err) {
      setErrors(err.status === 400 ? { current: err.message } : { form: err.message });
    } finally {
      setBusy(null);
    }
  };

  const newRecoveryCode = async () => {
    setDone(null);
    if (!form.current) {
      setErrors({ current: "Enter your current password to get a new recovery code." });
      return;
    }
    setErrors({});
    setBusy("code");
    try {
      const answer = await api.post("/api/auth/recovery-code", { password: form.current });
      setForm(EMPTY);
      setRecoveryCode(answer.recovery_code);
    } catch (err) {
      setErrors(err.status === 400 ? { current: err.message } : { form: err.message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <FormSection
      title="Password"
      description="Change your password, or get a new recovery code if you have lost the old one. Both need your current password."
    >
      <FormField label="Current Password" htmlFor="current_password" error={errors.current}>
        <PasswordInput
          id="current_password"
          name="current password"
          autoComplete="current-password"
          value={form.current}
          onChange={set("current")}
          onKeyDown={keepEnterHere(changePassword)}
          className={errors.current ? "input-error" : ""}
        />
      </FormField>

      <FormField label="New Password" htmlFor="new_password" error={errors.next} hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
        <PasswordInput
          id="new_password"
          name="new password"
          autoComplete="new-password"
          value={form.next}
          onChange={set("next")}
          onKeyDown={keepEnterHere(changePassword)}
          className={errors.next ? "input-error" : ""}
        />
      </FormField>

      <FormField label="Confirm New Password" htmlFor="confirm_password" error={errors.confirm}>
        <PasswordInput
          id="confirm_password"
          name="confirmed password"
          autoComplete="new-password"
          value={form.confirm}
          onChange={set("confirm")}
          onKeyDown={keepEnterHere(changePassword)}
          className={errors.confirm ? "input-error" : ""}
        />
      </FormField>

      <div className="form-field span-3 password-actions">
        <button type="button" className="btn btn-primary" onClick={changePassword} disabled={Boolean(busy)}>
          {busy === "password" ? "Changing…" : "Change Password"}
        </button>
        <button type="button" className="btn btn-outline" onClick={newRecoveryCode} disabled={Boolean(busy)}>
          {busy === "code" ? "Creating…" : "Get a New Recovery Code"}
        </button>
      </div>

      {errors.form && (
        <div className="form-field span-3">
          <p className="field-error">{errors.form}</p>
        </div>
      )}

      {done && (
        <div className="form-field span-3">
          <p className="settings-confirm">
            <Icon name="checkCircle" size={15} /> {done}
          </p>
        </div>
      )}

      {recoveryCode && (
        <div className="form-field span-3 password-recovery">
          <p className="settings-confirm">
            <Icon name="checkCircle" size={15} /> Your new recovery code is below. The old one no longer works. Keep this one somewhere
            safe: it is shown only now.
          </p>
          <RecoveryCode code={recoveryCode} />
        </div>
      )}
    </FormSection>
  );
}
