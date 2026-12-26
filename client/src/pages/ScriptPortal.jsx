import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { BusyLabel } from "../components/Spinner.jsx";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "../lib/branding.js";
import { formatDateTime } from "../lib/formatDate.js";

const SESSION_KEY = "sma_script_portal";
const MAX_BYTES = 4 * 1024 * 1024;

const LINK_KEY = "sma_script_link";

function takeToken() {
  if (typeof window === "undefined") return "";
  const hash = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
  const token = hash.get("t") || "";
  if (token) {
    // Store before clearing the URL. React Strict Mode mounts twice in development,
    // and the second mount would otherwise find the hash already removed.
    sessionStorage.setItem(LINK_KEY, token);
    const url = new URL(window.location.href);
    url.searchParams.delete("t");
    url.hash = "";
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    return token;
  }
  return sessionStorage.getItem(LINK_KEY) || "";
}

function formatWhen(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatDateTime(date);
}

function PageThumb({ pageId, token, label }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    fetch(`/api/script-portal/pages/${pageId}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pageId, token]);
  if (!src) return <span className="inline-block h-16 w-12 rounded bg-ink-900/5" aria-hidden="true" />;
  return <img src={src} alt={label} className="h-16 w-12 rounded object-cover" />;
}

async function portalFetch(path, { method = "GET", body, token, form } = {}) {
  const res = await fetch(path, {
    method,
    credentials: "omit",
    headers: {
      ...(form ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || "Request failed");
    error.status = res.status;
    throw error;
  }
  return data;
}

export default function ScriptPortal() {
  const confirm = useConfirm();
  const linkToken = useMemo(() => takeToken(), []);
  const [tokenInput, setTokenInput] = useState(linkToken);
  const [meta, setMeta] = useState(null);
  const [session, setSession] = useState(() => sessionStorage.getItem(SESSION_KEY) || "");
  const [student, setStudent] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [form, setForm] = useState({ className: "", section: "", rollNo: "", admissionNo: "", dob: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState("");

  async function loadMeta(token) {
    const data = await portalFetch("/api/script-portal/meta", { method: "POST", body: { token } });
    setMeta(data);
    setTokenInput(token);
    return data;
  }

  async function loadMe(token) {
    const data = await portalFetch("/api/script-portal/me", { token });
    setStudent(data.student);
    setSubjects(data.subjects || []);
    setMeta((current) => ({ ...(current || {}), ...(data.portal || {}) }));
  }

  useEffect(() => {
    const token = linkToken || sessionStorage.getItem(LINK_KEY) || "";
    if (!token) return;
    setTokenInput(token);
    loadMeta(token).catch((err) => setError(err.message));
  }, [linkToken]);

  useEffect(() => {
    if (!session) return;
    loadMe(session).catch(() => {
      sessionStorage.removeItem(SESSION_KEY);
      setSession("");
    });
  }, [session]);

  const sections = meta?.sections || [];
  const classNames = [...new Set(sections.map((row) => row.className))];
  const sectionNames = sections
    .filter((row) => !form.className || row.className === form.className)
    .map((row) => row.section);

  async function onIdentify(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await portalFetch("/api/script-portal/session", {
        method: "POST",
        body: { token: tokenInput.trim(), ...form },
      });
      sessionStorage.setItem(SESSION_KEY, data.token);
      sessionStorage.setItem(LINK_KEY, tokenInput.trim());
      setSession(data.token);
      setStudent(data.student);
      setSubjects(data.subjects || []);
      setNotice(`Signed in as ${data.student.name}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (!session) return;
    const data = await portalFetch("/api/script-portal/me", { token: session });
    setSubjects(data.subjects || []);
    setMeta((current) => ({ ...(current || {}), ...(data.portal || {}) }));
  }

  async function upload(subject, fileList) {
    const files = [...fileList];
    if (!files.length || uploading) return;
    setError("");
    setNotice("");
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (!file.type.startsWith("image/")) {
        setError("Students can upload photos only. Take a picture of each page.");
        return;
      }
      if (file.size > MAX_BYTES) {
        setError(`${file.name || "That photo"} is too large. Each page must be 4 MB or smaller.`);
        return;
      }
      setUploading(`${subject.name}: photo ${index + 1} of ${files.length}`);
      const body = new FormData();
      body.append("subjectId", subject.subjectId);
      body.append("files", file);
      try {
        await portalFetch("/api/script-portal/pages", { method: "POST", token: session, form: body });
      } catch (err) {
        setError(err.message);
        setUploading("");
        await refresh().catch(() => {});
        return;
      }
    }
    setUploading("");
    setNotice(`${files.length} photo${files.length === 1 ? "" : "s"} added to ${subject.name}.`);
    await refresh();
  }

  async function removePage(pageId) {
    setError("");
    try {
      await portalFetch(`/api/script-portal/pages/${pageId}`, { method: "DELETE", token: session });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function movePage(pageId, direction) {
    setError("");
    try {
      await portalFetch(`/api/script-portal/pages/${pageId}/move`, {
        method: "POST",
        token: session,
        body: { direction },
      });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit(subject) {
    const photos = `${subject.pageCount} photo${subject.pageCount === 1 ? "" : "s"}`;
    const sure = await confirm({
      title: `Submit ${photos} for ${subject.name}?`,
      message: "Check that every page is here and readable. You cannot change them after you submit.",
      confirmLabel: "Submit",
      cancelLabel: "Go back",
    });
    if (!sure) return;
    setBusy(true);
    setError("");
    try {
      const data = await portalFetch("/api/script-portal/submit", {
        method: "POST",
        token: session,
        body: { subjectId: subject.subjectId },
      });
      setNotice(data.message || "Submitted.");
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    sessionStorage.removeItem(SESSION_KEY);
    setSession("");
    setStudent(null);
    setSubjects([]);
    setNotice("");
  }

  const closed = meta && meta.state && meta.state !== "open" && !session;

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#f3ebe3_0%,_#f7f4ef_45%,_#e8eef5_100%)] text-ink-900">
      <header className="border-b border-ink-900/10 bg-white/70 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="font-serif text-lg tracking-tight">
            {PRODUCT_NAME}
          </Link>
          <Link className="btn-ghost !px-3 text-xs" to="/login">
            Staff sign in
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <p className="text-xs uppercase tracking-[0.14em] text-ink-700/80">{PRODUCT_SHORT_NAME}</p>
        <h1 className="mt-2 text-2xl font-semibold">Upload answer script</h1>
        <p className="mt-1 text-sm text-ink-700/80">
          {meta?.schoolName ? `${meta.schoolName}. ` : ""}
          {meta?.examName ? `${meta.examName}. ` : ""}
          Add a photo of each page for the subject on the exam timetable. Only that subject can be uploaded. PDF files are not accepted.
        </p>
        {meta?.opensAt && (
          <p className="mt-2 text-sm text-ink-700/80">
            {meta.label}. Open {formatWhen(meta.opensAt)} to {formatWhen(meta.closesAt)}.
          </p>
        )}
        {error && (
          <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="mt-4 rounded-lg border border-moss-500/30 bg-[#eef5f0] px-3 py-2 text-sm text-moss-700" role="status">
            {notice}
          </p>
        )}
        {uploading && <p className="mt-3 text-sm text-ink-700/80">{uploading}</p>}

        {!session && (
          <form className="mt-6 space-y-3 rounded-2xl border border-ink-900/10 bg-white/80 p-5" onSubmit={onIdentify}>
            {!linkToken && (
              <label className="block text-sm">
                Link code
                <input className="field mt-1 w-full" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} required />
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                Class
                {classNames.length ? (
                  <select
                    className="field mt-1 w-full"
                    value={form.className}
                    onChange={(e) => setForm({ ...form, className: e.target.value, section: "" })}
                    required
                  >
                    <option value="">Choose</option>
                    {classNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="field mt-1 w-full"
                    value={form.className}
                    onChange={(e) => setForm({ ...form, className: e.target.value })}
                    required
                    disabled={closed}
                  />
                )}
              </label>
              <label className="block text-sm">
                Section
                {sectionNames.length ? (
                  <select
                    className="field mt-1 w-full"
                    value={form.section}
                    onChange={(e) => setForm({ ...form, section: e.target.value })}
                    required
                  >
                    <option value="">Choose</option>
                    {sectionNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="field mt-1 w-full"
                    value={form.section}
                    onChange={(e) => setForm({ ...form, section: e.target.value })}
                    required
                    disabled={closed}
                  />
                )}
              </label>
              <label className="block text-sm">
                Roll number
                <input
                  className="field mt-1 w-full"
                  value={form.rollNo}
                  onChange={(e) => setForm({ ...form, rollNo: e.target.value })}
                  required
                  disabled={closed}
                />
              </label>
              <label className="block text-sm">
                Admission number
                <input
                  className="field mt-1 w-full"
                  value={form.admissionNo}
                  onChange={(e) => setForm({ ...form, admissionNo: e.target.value })}
                  disabled={closed}
                />
              </label>
            </div>
            <label className="block text-sm">
              Date of birth, if you do not have an admission number
              <input
                className="field mt-1 w-full"
                type="date"
                value={form.dob}
                onChange={(e) => setForm({ ...form, dob: e.target.value })}
                disabled={closed}
              />
            </label>
            <button className="btn-accent" disabled={busy || closed || !tokenInput.trim()}>
              <BusyLabel busy={busy} idle="Continue" busyText="Checking…" />
            </button>
          </form>
        )}

        {session && student && (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">
                <span className="font-medium">{student.name}</span>
                {" · "}
                Class {student.className} {student.section}
                {" · "}Roll {student.rollNo}
              </p>
              <button className="btn-ghost text-sm" type="button" onClick={signOut}>
                Use a different roll number
              </button>
            </div>
            {subjects.map((subject) => {
              const locked = subject.state !== "open" || subject.marked || Boolean(subject.submittedAt) || Boolean(uploading);
              return (
              <section key={subject.subjectId} className="rounded-2xl border border-ink-900/10 bg-white/80 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-medium">{subject.name}</h2>
                  <p className="text-xs text-ink-700/80">
                    {subject.pageCount} photo{subject.pageCount === 1 ? "" : "s"}
                    {subject.submittedAt ? " · submitted" : ""}
                    {subject.marked ? " · teacher has started marking" : ""}
                  </p>
                </div>
                {subject.state !== "open" && (
                  <p className="mt-2 text-sm text-rose-800" role="status">
                    {subject.stateError} {subject.opensAt ? `(${formatWhen(subject.opensAt)} – ${formatWhen(subject.closesAt)})` : ""}
                  </p>
                )}
                {subject.submittedAt && (
                  <p className="mt-2 text-sm" role="status">
                    Submitted {formatWhen(subject.submittedAt)}. To change it, ask the exam co-ordinator to reopen it.
                  </p>
                )}
                <ol className="mt-3 space-y-2">
                  {subject.pages.map((page, index) => (
                    <li key={page.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <PageThumb pageId={page.id} token={session} label={`Page ${index + 1} of ${subject.name}`} />
                      <span>Page {index + 1}</span>
                      <button className="btn-ghost min-w-[2.75rem] px-2 text-xs" type="button" onClick={() => movePage(page.id, "up")} disabled={locked}>
                        Up
                      </button>
                      <button className="btn-ghost min-w-[2.75rem] px-2 text-xs" type="button" onClick={() => movePage(page.id, "down")} disabled={locked}>
                        Down
                      </button>
                      <button className="btn-ghost min-w-[2.75rem] px-2 text-xs" type="button" onClick={() => removePage(page.id)} disabled={locked}>
                        Remove
                      </button>
                    </li>
                  ))}
                </ol>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="btn-ghost cursor-pointer text-sm">
                    Add photos
                    <input
                      className="sr-only"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      multiple
                      disabled={locked}
                      onChange={(event) => {
                        upload(subject, event.target.files);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    className="btn-accent text-sm"
                    type="button"
                    disabled={busy || locked || subject.pageCount < 1}
                    onClick={() => submit(subject)}
                  >
                    Submit {subject.name}
                  </button>
                </div>
              </section>
              );
            })}
            {!subjects.length && (
              <p className="text-sm text-ink-700/80">No subjects are open for you on this exam.</p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
