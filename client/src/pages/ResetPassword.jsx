import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { FieldError } from "../components/FieldError.jsx";
import { BusyLabel } from "../components/Spinner.jsx";
import { parsePassword, PASSWORD_MIN_LENGTH, passwordGuidance } from "../lib/formValidation.js";
import { AuthShell } from "./Login.jsx";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!token) {
      setError("This reset link is invalid or has expired");
      return;
    }
    const parsed = parsePassword(password, { label: "New password" });
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    try {
      const data = await api("/api/auth/reset-password", {
        method: "POST",
        body: { token, password: parsed.value },
      });
      setMessage(data.message || "Password updated. Sign in with the new password.");
    } catch (err) {
      setError(err.message || "Could not reset the password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Choose a new password" subtitle="The link from your email works once and expires after an hour.">
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="label" htmlFor="field-new-password">New password</label>
          <input
            id="field-new-password"
            className="field"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="mt-1 text-xs text-ink-700/80">{passwordGuidance()}</p>
        </div>
        {error && <FieldError message={error} />}
        {message && (
          <p role="status" className="rounded-md bg-ink-900/5 p-3 text-sm">
            {message}
          </p>
        )}
        <button className="btn-primary w-full" disabled={busy || Boolean(message)}>
          <BusyLabel busy={busy} idle="Save new password" busyText="Saving…" />
        </button>
        <p className="text-sm text-ink-700/80">
          <Link className="underline" to="/login">Back to sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
