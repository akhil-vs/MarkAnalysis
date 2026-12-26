import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { api, setSessionHint, setToken } from "../api.js";
import { FieldError } from "../components/FieldError.jsx";
import { BusyLabel } from "../components/Spinner.jsx";
import { firstError, parseEmail, parsePassword, PASSWORD_MIN_LENGTH, passwordGuidance, requiredText } from "../lib/formValidation.js";
import { SHOW_PUBLIC_REGISTRATION } from "../lib/publicAccess.js";
import { AuthShell } from "./Login.jsx";

export default function RegisterSchool() {
  const { user } = useAuth();
  const [form, setForm] = useState({
    schoolName: "",
    board: "",
    name: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) {
    return <Navigate to="/school" replace />;
  }

  if (!SHOW_PUBLIC_REGISTRATION) {
    return (
      <AuthShell
        title="School registration is invite-only"
        subtitle="Self-serve school registration is closed. New campuses are provisioned after a school pilot request."
      >
        <div className="space-y-3">
          <p className="text-sm text-ink-700/80">
            Principals: request a school pilot. Staff joining an existing school should ask their principal for the join code.
          </p>
          <Link to="/request-pilot" className="btn-primary inline-flex w-full justify-center">
            Request a school pilot
          </Link>
          <p className="text-sm text-ink-700/80">
            Already approved? <Link className="underline" to="/login">Sign in</Link>
          </p>
        </div>
      </AuthShell>
    );
  }

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError("");
    const schoolName = requiredText(form.schoolName, "School name");
    const name = requiredText(form.name, "Your name");
    const email = parseEmail(form.email, { required: true });
    const password = parsePassword(form.password);
    const err = firstError(schoolName, name, email, password);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    try {
      await api("/api/schools/register", {
        method: "POST",
        body: {
          schoolName: schoolName.value,
          board: form.board.trim(),
          name: name.value,
          email: email.value,
          password: password.value,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      setSessionHint(true);
      setToken(null);
      window.location.assign("/school");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Register your school" subtitle="Create a school workspace. You will be the principal.">
      <form onSubmit={onSubmit} className="space-y-3">
        <div>
          <label className="label" htmlFor="field-school-name-1">School name</label>
          <input id="field-school-name-1" className="field" required minLength={2} value={form.schoolName} onChange={(e) => set("schoolName", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="field-board-optional-2">Board (optional)</label>
          <input id="field-board-optional-2" className="field" value={form.board} onChange={(e) => set("board", e.target.value)} placeholder="CBSE" />
        </div>
        <div>
          <label className="label" htmlFor="field-your-name-3">Your name</label>
          <input id="field-your-name-3" className="field" required minLength={2} autoComplete="name" value={form.name} onChange={(e) => set("name", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="field-email-4">Email</label>
          <input id="field-email-4" className="field" type="email" required autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="field-password-5">Password</label>
          <input id="field-password-5" className="field" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} />
          <p className="mt-1 text-xs text-ink-700/80">{passwordGuidance()}</p>
        </div>
        {error && <FieldError message={error} />}
        <button className="btn-primary w-full" disabled={busy}>
          <BusyLabel busy={busy} idle="Create school" busyText="Creating school…" />
        </button>
        <p className="text-sm text-ink-700/80">
          Staff joining an existing school? <Link className="underline" to="/signup">Request access</Link>
        </p>
        <p className="text-sm text-ink-700/80">
          Already approved? <Link className="underline" to="/login">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
