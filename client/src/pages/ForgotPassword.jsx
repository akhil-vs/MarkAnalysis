import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { FieldError } from "../components/FieldError.jsx";
import { BusyLabel } from "../components/Spinner.jsx";
import { parseEmail } from "../lib/formValidation.js";
import { AuthShell } from "./Login.jsx";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    const parsed = parseEmail(email, { required: true });
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    try {
      const data = await api("/api/auth/forgot-password", {
        method: "POST",
        body: { email: parsed.value },
      });
      setMessage(data.message || "If that email has an account, a reset link is on its way.");
    } catch (err) {
      setError(err.message || "Could not send a reset link");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Reset password" subtitle="We will email a link if that address has an account.">
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="label" htmlFor="field-reset-email">Email</label>
          <input
            id="field-reset-email"
            className="field"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {error && <FieldError message={error} />}
        {message && (
          <p role="status" className="rounded-md bg-ink-900/5 p-3 text-sm">
            {message}
          </p>
        )}
        <button className="btn-primary w-full" disabled={busy}>
          <BusyLabel busy={busy} idle="Email a reset link" busyText="Sending…" />
        </button>
        <p className="text-sm text-ink-700/80">
          <Link className="underline" to="/login">Back to sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
