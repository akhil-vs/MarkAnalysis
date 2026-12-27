import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useWorkspace } from "../workspace.jsx";
import { ExamSelect } from "../components/ExamSelect.jsx";
import { useToast } from "../components/Toast.jsx";
import { BusyLabel } from "../components/Spinner.jsx";
import { AnswerScriptStudentList } from "../components/AnswerScriptStudentList.jsx";
import { uploadProgressPercent } from "../lib/uploadProgress.js";

const MAX_BYTES = 4 * 1024 * 1024;

function pointsToText(points) {
  return Array.isArray(points) ? points.join("\n") : "";
}

function markingLines(points) {
  if (Array.isArray(points)) return points.map((line) => String(line).trim()).filter(Boolean);
  return String(points || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function QuestionPreview({ paper, questions, onClose }) {
  useEffect(() => {
    function onKey(event) {
      if (event.key === "Escape") onClose();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const total = questions.reduce((sum, question) => sum + (Number(question.maxMarks) || 0), 0);

  return (
    <div className="fixed inset-0 z-[300] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <button type="button" className="absolute inset-0 bg-ink-950/45" aria-label="Close preview" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-preview-title"
        className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-ink-900/10 bg-cream shadow-2xl safe-pb sm:max-w-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-900/10 px-5 py-4">
          <div>
            <h2 id="question-preview-title" className="font-display text-xl text-ink-900">
              Questions read by AI
            </h2>
            <p className="mt-1 text-sm text-ink-700/80">
              {paper.subjectName} · class {paper.className}
              {questions.length ? ` · ${questions.length} questions · ${total} marks` : ""}
            </p>
          </div>
          <button type="button" className="btn-ghost shrink-0 text-sm" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
        <div className="space-y-3 overflow-y-auto px-5 py-4">
          {!questions.length && (
            <p className="text-sm text-ink-700/80">
              The question paper is uploaded. Use Read with AI, then open this preview to check the questions, expected answers, and marking points.
            </p>
          )}
          {questions.map((question) => {
            const points = markingLines(question.markingPoints);
            return (
              <article key={question.id || question.label} className="rounded-xl border border-ink-900/10 bg-white/70 p-3 text-sm">
                <p className="font-medium text-ink-900">
                  {question.label || "Question"}. {question.prompt}{" "}
                  <span className="font-normal text-ink-700/80">({question.maxMarks} marks)</span>
                </p>
                {question.expectedAnswer && <p className="mt-2 text-ink-700/80">Expected: {question.expectedAnswer}</p>}
                {!!points.length && (
                  <ul className="mt-2 list-disc pl-5 text-ink-700/80">
                    {points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

async function downloadExcel(path, filename) {
  const res = await fetch(path, { credentials: "include" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || type.includes("json")) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "The mark list could not be downloaded.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function AnswerScripts() {
  const toast = useToast();
  const { examId, exams, setExamId } = useWorkspace();
  const [overview, setOverview] = useState(null);
  const [link, setLink] = useState("");
  const [linkNote, setLinkNote] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [detail, setDetail] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [script, setScript] = useState(null);
  const [awards, setAwards] = useState({});
  const [images, setImages] = useState([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const closePreview = useCallback(() => setPreviewOpen(false), []);

  async function loadOverview(nextExamId = examId) {
    if (!nextExamId) {
      setOverview(null);
      return;
    }
    const data = await api(`/api/answer-scripts?examId=${encodeURIComponent(nextExamId)}`);
    setOverview(data);
  }

  useEffect(() => {
    setSubjectId("");
    setDetail(null);
    setScript(null);
    setPreviewOpen(false);
    setError("");
    loadOverview(examId).catch((err) => setError(err.message));
  }, [examId]);

  async function saveWindow(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api("/api/answer-scripts/windows", {
        method: "POST",
        body: { examId },
      });
      if (data.window?.portalPath) {
        const absolute = `${window.location.origin}${data.window.portalPath}`;
        setLink(absolute);
      }
      setLinkNote(data.message || "");
      toast.success(data.message || "Upload window saved.");
      await loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function rotateLink() {
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/answer-scripts/windows/${examId}/rotate-link`, { method: "POST", body: {} });
      const absolute = `${window.location.origin}${data.window.portalPath}`;
      setLink(absolute);
      setLinkNote(data.message || "");
      toast.success("New student link ready.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(revoked) {
    setError("");
    try {
      await api(`/api/answer-scripts/windows/${examId}/revoke`, { method: "POST", body: { revoked } });
      toast.success(revoked ? "Student link closed." : "Student link reopened.");
      await loadOverview();
    } catch (err) {
      setError(err.message);
    }
  }

  async function openSubject(id) {
    setSubjectId(id);
    setScript(null);
    setPreviewOpen(false);
    setError("");
    try {
      const data = await api(`/api/answer-scripts/papers/${id}?examId=${encodeURIComponent(examId)}`);
      setDetail(data);
      setQuestions(
        (data.questions || []).map((question) => ({
          ...question,
          maxMarks: String(question.maxMarks),
          markingPoints: pointsToText(question.markingPoints),
        }))
      );
    } catch (err) {
      setError(err.message);
    }
  }

  async function uploadPaper(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    setError("");
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    let completedBytes = 0;
    setUploadPercent(0);
    try {
      for (const file of files) {
        if (file.size > MAX_BYTES) {
          throw new Error(`${file.name || "That file"} is too large. Each file must be 4 MB or smaller.`);
        }
        const body = new FormData();
        body.append("examId", examId);
        body.append("files", file);
        await api(`/api/answer-scripts/papers/${subjectId}/files`, {
          method: "POST",
          body,
          onUploadProgress({ loaded, total }) {
            const fraction = total > 0 ? Math.min(1, loaded / total) : 0;
            setUploadPercent(uploadProgressPercent({
              completedBytes,
              loaded: file.size * fraction,
              totalBytes,
            }));
          },
        });
        completedBytes += file.size;
        setUploadPercent(uploadProgressPercent({ completedBytes, loaded: 0, totalBytes }));
      }
      toast.success(files.length === 1 ? "Question paper file added." : `${files.length} files added.`);
      await openSubject(subjectId);
      await loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadPercent(null);
    }
  }

  async function readPaper() {
    setBusy(true);
    setReading(true);
    setError("");
    try {
      const data = await api(`/api/answer-scripts/papers/${subjectId}/read`, {
        method: "POST",
        body: { examId },
      });
      setQuestions(
        (data.questions || []).map((question) => ({
          ...question,
          maxMarks: String(question.maxMarks),
          markingPoints: pointsToText(question.markingPoints),
        }))
      );
      toast.success(data.warning || data.message || "Question paper read.");
      await openSubject(subjectId);
    } catch (err) {
      setError(err.message);
    } finally {
      setReading(false);
      setBusy(false);
    }
  }

  function questionPayload() {
    return questions.map((question) => ({
      label: question.label,
      prompt: question.prompt,
      maxMarks: question.maxMarks,
      expectedAnswer: question.expectedAnswer,
      markingPoints: String(question.markingPoints || "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    }));
  }

  async function saveQuestions() {
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/answer-scripts/papers/${subjectId}/questions`, {
        method: "PUT",
        body: { examId, questions: questionPayload() },
      });
      if (data.warning) setError(data.warning);
      toast.success("Question list saved. Confirm it before teachers mark.");
      await openSubject(subjectId);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmPaper() {
    setBusy(true);
    setError("");
    try {
      if (!paper?.locked) {
        const saved = await api(`/api/answer-scripts/papers/${subjectId}/questions`, {
          method: "PUT",
          body: { examId, questions: questionPayload() },
        });
        if (saved.warning) {
          setError(saved.warning);
          return;
        }
      }
      await api(`/api/answer-scripts/papers/${subjectId}/confirm`, { method: "POST", body: { examId } });
      toast.success("Question paper confirmed for marking.");
      await openSubject(subjectId);
      await loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function openScript(scriptId) {
    if (!scriptId) {
      setError("This student has not uploaded a script yet.");
      return;
    }
    setError("");
    try {
      const data = await api(`/api/answer-scripts/scripts/${scriptId}`);
      setScript(data);
      const next = {};
      for (const question of data.questions || []) {
        const award = (data.awards || []).find((row) => row.questionId === question.id);
        next[question.id] = {
          marks: award?.marksObtained ?? "",
          validation: award?.validation || "",
          note: award?.note || "",
        };
      }
      setAwards(next);
      setPageIndex(0);
      const loaded = [];
      for (const page of data.pages || []) {
        const res = await fetch(`/api/answer-scripts/pages/${page.id}`, { credentials: "include" });
        if (!res.ok) continue;
        const blob = await res.blob();
        loaded.push({ id: page.id, url: URL.createObjectURL(blob) });
      }
      setImages((current) => {
        current.forEach((image) => URL.revokeObjectURL(image.url));
        return loaded;
      });
    } catch (err) {
      setError(err.message);
    }
  }

  async function reopenScript() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/answer-scripts/scripts/${script.script.id}/reopen`, { method: "POST", body: {} });
      toast.success(`${script.student.name} can change this script while the paper is open.`);
      await openScript(script.script.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveMarks() {
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/answer-scripts/scripts/${script.script.id}/marks`, {
        method: "PUT",
        body: {
          awards: (script.questions || []).map((question) => ({
            questionId: question.id,
            marks: awards[question.id]?.marks ?? "",
            validation: awards[question.id]?.validation || null,
            note: awards[question.id]?.note || "",
          })),
        },
      });
      toast.success(data.total == null ? "Marks saved." : `Marks saved. Total ${data.total}.`);
      await openScript(script.script.id);
      if (subjectId) await openSubject(subjectId);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyOne() {
    setError("");
    try {
      const data = await api(`/api/answer-scripts/scripts/${script.script.id}/copy-to-register`, {
        method: "POST",
        body: {},
      });
      toast.success(`Register draft set to ${data.marksObtained}. It is not submitted for approval.`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function exportSubject() {
    setError("");
    try {
      await downloadExcel(
        `/api/answer-scripts/exports/subject?examId=${encodeURIComponent(examId)}&subjectId=${encodeURIComponent(subjectId)}`,
        "subject-mark-list.xlsx"
      );
    } catch (err) {
      setError(err.message);
    }
  }

  async function exportClass(classSectionId) {
    setError("");
    try {
      await downloadExcel(
        `/api/answer-scripts/exports/class?examId=${encodeURIComponent(examId)}&classSectionId=${encodeURIComponent(classSectionId)}`,
        "class-mark-list.xlsx"
      );
    } catch (err) {
      setError(err.message);
    }
  }

  const paper = detail?.paper;
  const currentImage = images[pageIndex];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink-900">Answer scripts</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-700/80">
            Students use one link for this exam. The timetable decides which subject they can photograph, one paper at a time.
          </p>
        </div>
        <ExamSelect exams={exams} value={examId} onChange={setExamId} />
      </div>
      {error && (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
          {error}
        </p>
      )}
      {!examId && <p className="text-sm text-ink-700/80">Choose an exam to schedule upload or open scripts.</p>}

      {overview?.canSchedule && examId && (
        <form className="card space-y-3 p-4" onSubmit={saveWindow}>
          <h2 className="text-lg font-medium">Student link</h2>
          <p className="text-sm text-ink-700/80">
            Share one link for this exam. A student can upload only the subject that the exam timetable has on at that moment.
            {overview.window?.revokedAt ? " The link is closed." : ""} Paper times are read in the{" "}
            {String(overview.timeZone || "").replaceAll("_", " ")} time zone, which you can change in School profile.
          </p>
          {overview.studentUploadEnabled === false && (
            <p className="rounded-lg border border-clay-500/40 bg-clay-500/5 px-3 py-2 text-sm" role="status">
              Student exam paper upload is turned off for this school. Ask the platform admin to add it again. You can still close an open link and mark scripts that were already uploaded.
            </p>
          )}
          {!!overview.cannotSignIn?.length && (
            <details className="mt-3 rounded-lg border border-clay-500/40 bg-clay-500/5 px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium">
                {overview.cannotSignIn.length} student{overview.cannotSignIn.length === 1 ? "" : "s"} cannot use the link yet
              </summary>
              <p className="mt-2">Add an admission number or a date of birth in School records for each of them.</p>
              <ul className="mt-1 list-disc pl-5">
                {overview.cannotSignIn.map((row) => (
                  <li key={row.id}>
                    {row.name} · {row.className}-{row.section} · Roll {row.rollNo}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!!overview.timetable?.length && (
            <ul className="space-y-1 text-sm text-ink-700/80">
              {overview.timetable.map((row) => (
                <li key={row.className}>
                  Class {row.className}:{" "}
                  {row.state === "open"
                    ? `${row.subjectName} can be uploaded now`
                    : row.subjectName
                      ? `${row.subjectName} is next`
                      : row.message || "No paper on the timetable"}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-accent"
              disabled={busy || overview.studentUploadEnabled === false || !overview.hasTimetable || Boolean(overview.cannotSignIn?.length)}
            >
              <BusyLabel busy={busy} idle={overview.window?.id ? "Update from timetable" : "Share student link"} busyText="Saving…" />
            </button>
            <button className="btn-ghost" type="button" onClick={rotateLink} disabled={!overview.window?.id || overview.studentUploadEnabled === false}>
              New student link
            </button>
            <button
              className="btn-ghost"
              type="button"
              onClick={() => revoke(!overview.window?.revokedAt)}
              disabled={!overview.window?.id || (Boolean(overview.window?.revokedAt) && overview.studentUploadEnabled === false)}
            >
              {overview.window?.revokedAt ? "Reopen link" : "Close link"}
            </button>
          </div>
          {link && (
            <label className="block text-sm">
              {linkNote || "Student link"}
              <input className="field mt-1 w-full" readOnly value={link} onFocus={(e) => e.target.select()} />
            </label>
          )}
        </form>
      )}

      {overview && (
        <div className="card overflow-x-auto p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-medium">Subjects</h2>
            {!!overview.sections?.length && (
              <label className="text-sm">
                Class mark list
                <select
                  className="field mt-1"
                  defaultValue=""
                  onChange={(event) => {
                    if (event.target.value) exportClass(event.target.value);
                    event.target.value = "";
                  }}
                >
                  <option value="">Choose a class</option>
                  {overview.sections.map((section) => (
                    <option key={section.id} value={section.id}>
                      {section.className}
                      {section.section}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead>
              <tr className="text-ink-700/80">
                <th className="py-2 pr-3">Subject</th>
                <th className="py-2 pr-3">Guide</th>
                <th className="py-2 pr-3">Uploaded</th>
                <th className="py-2 pr-3">Marked</th>
                <th className="whitespace-nowrap py-2">Unassigned</th>
              </tr>
            </thead>
            <tbody>
              {overview.papers.map((row) => (
                <tr key={row.subjectId} className="border-t border-ink-900/10">
                  <td className="py-2 pr-3">
                    <button className="inline-flex min-h-[2.75rem] items-center underline" type="button" onClick={() => openSubject(row.subjectId)}>
                      {row.subjectName} · {row.className}
                    </button>
                  </td>
                  <td className="py-2 pr-3">{row.schemeStatus === "CONFIRMED" ? "Confirmed" : row.schemeStatus === "EXTRACTED" ? "Needs review" : "Not read"}</td>
                  <td className="py-2 pr-3">{row.counts.uploaded}/{row.counts.expected}</td>
                  <td className="py-2 pr-3">{row.counts.marked}</td>
                  <td className="py-2">{row.counts.unassigned ? `${row.counts.unassigned} need a subject teacher` : "Assigned"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!overview.papers.length && <p className="text-sm text-ink-700/80">No subjects are included in this exam yet.</p>}
        </div>
      )}

      {detail && (
        <section className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-medium">
              {paper.subjectName} · class {paper.className}
            </h2>
            <button className="btn-ghost text-sm" type="button" onClick={exportSubject}>
              Subject mark list
            </button>
          </div>
          <p className="text-sm text-ink-700/80">
            Subject maximum {paper.maxMarks}. Question total {paper.schemeTotal || 0}. {paper.stateLabel}.
            {paper.locked ? " Marking has started, so the question paper is locked." : ""}
            {paper.aiError ? ` ${paper.aiError}` : ""}
          </p>
          {overview?.canSchedule && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <label className={`btn-ghost relative overflow-hidden text-sm ${uploadPercent == null ? "cursor-pointer" : "pointer-events-none"}`}>
                  {uploadPercent != null && (
                    <span
                      className="pointer-events-none absolute inset-y-0 left-0 bg-ink-900/10"
                      style={{ width: `${uploadPercent}%` }}
                    />
                  )}
                  <span
                    className="relative grid place-items-center"
                    role={uploadPercent == null ? undefined : "progressbar"}
                    aria-valuemin={uploadPercent == null ? undefined : 0}
                    aria-valuemax={uploadPercent == null ? undefined : 100}
                    aria-valuenow={uploadPercent == null ? undefined : uploadPercent}
                    aria-valuetext={uploadPercent == null ? undefined : `Uploading ${uploadPercent}%`}
                  >
                    <span className="invisible col-start-1 row-start-1 whitespace-nowrap" aria-hidden="true">
                      Upload question paper
                    </span>
                    <span className="col-start-1 row-start-1 whitespace-nowrap tabular-nums">
                      {uploadPercent == null ? "Upload question paper" : `Uploading ${uploadPercent}%`}
                    </span>
                  </span>
                  <input
                    className="sr-only"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    multiple
                    disabled={paper.locked || uploadPercent != null}
                    onChange={(event) => {
                      uploadPaper(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </label>
                <button className="btn-accent text-sm" type="button" onClick={readPaper} disabled={busy || paper.locked || !detail.files?.length || uploadPercent != null}>
                  <BusyLabel busy={reading} idle="Read with AI" busyText="Reading…" />
                </button>
                {!!detail.files?.length && (
                  <button className="btn-ghost text-sm" type="button" onClick={() => setPreviewOpen(true)}>
                    Preview questions
                  </button>
                )}
              </div>
              <ul className="text-sm text-ink-700/80">
                {(detail.files || []).map((file, index) => (
                  <li key={file.id}>
                    Page {index + 1}: {file.originalName || file.mimeType} ({Math.ceil(file.byteSize / 1024)} KB)
                  </li>
                ))}
              </ul>
              <div className="space-y-3">
                {questions.map((question, index) => (
                  <div key={question.id || index} className="grid gap-2 rounded-xl border border-ink-900/10 p-3">
                    <div className="grid gap-2 sm:grid-cols-[6rem_1fr_6rem]">
                      <input className="field" aria-label="Question label" value={question.label} onChange={(e) => updateQuestion(index, { label: e.target.value })} />
                      <input className="field" aria-label="Maximum marks" value={question.maxMarks} onChange={(e) => updateQuestion(index, { maxMarks: e.target.value })} />
                      <button className="btn-ghost text-sm" type="button" onClick={() => setQuestions(questions.filter((_, item) => item !== index))}>
                        Remove
                      </button>
                    </div>
                    <textarea className="field min-h-16" aria-label="Question text" value={question.prompt} onChange={(e) => updateQuestion(index, { prompt: e.target.value })} />
                    <textarea className="field min-h-16" aria-label="Expected answer" placeholder="Expected answer" value={question.expectedAnswer || ""} onChange={(e) => updateQuestion(index, { expectedAnswer: e.target.value })} />
                    <textarea className="field min-h-16" aria-label="Marking points" placeholder="One marking point per line" value={question.markingPoints} onChange={(e) => updateQuestion(index, { markingPoints: e.target.value })} />
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <button className="btn-ghost text-sm" type="button" onClick={() => setQuestions([...questions, { label: "", prompt: "", maxMarks: "", expectedAnswer: "", markingPoints: "" }])}>
                    Add question
                  </button>
                  <button className="btn-ghost text-sm" type="button" onClick={saveQuestions} disabled={busy || paper.locked}>
                    Save questions
                  </button>
                  <button className="btn-accent text-sm" type="button" onClick={confirmPaper} disabled={busy || !questions.length}>
                    Confirm for teachers
                  </button>
                </div>
              </div>
            </div>
          )}
          {!overview?.canSchedule && (
            <div className="space-y-2 text-sm">
              {(detail.questions || []).map((question) => (
                <p key={question.id}>
                  <span className="font-medium">{question.label}.</span> {question.prompt} ({question.maxMarks} marks)
                </p>
              ))}
            </div>
          )}
          <AnswerScriptStudentList
            key={subjectId}
            students={detail.students}
            onOpenScript={openScript}
          />
        </section>
      )}

      {script && (
        <section className="card grid gap-4 p-4 lg:grid-cols-2">
          <div>
            <h2 className="text-lg font-medium">
              {script.student.name} · {script.subject.name}
            </h2>
            <p className="text-sm text-ink-700/80">
              {script.teachers.length ? script.teachers.join(", ") : "No subject teacher is assigned for this class."}
            </p>
            {currentImage ? (
              <img src={currentImage.url} alt={`Answer page ${pageIndex + 1}`} className="mt-3 max-h-[70vh] w-full rounded-lg border border-ink-900/10 object-contain bg-white" />
            ) : (
              <p className="mt-3 text-sm">No photos were uploaded for this script.</p>
            )}
            {script.script.canReopen && (
              <button className="btn-ghost mt-3 text-sm" type="button" onClick={reopenScript} disabled={busy}>
                Let the student change this script
              </button>
            )}
            {images.length > 1 && (
              <div className="mt-2 flex items-center gap-2 text-sm">
                <button className="btn-ghost" type="button" onClick={() => setPageIndex((index) => Math.max(0, index - 1))}>
                  Previous
                </button>
                <span>
                  Page {pageIndex + 1} of {images.length}
                </span>
                <button className="btn-ghost" type="button" onClick={() => setPageIndex((index) => Math.min(images.length - 1, index + 1))}>
                  Next
                </button>
              </div>
            )}
          </div>
          <div className="space-y-3">
            {script.script.schemeStatus !== "CONFIRMED" && (
              <p className="text-sm text-rose-800" role="status">
                The exam co-ordinator has not confirmed the question paper yet.
              </p>
            )}
            {(script.questions || []).map((question) => (
              <div key={question.id} className="rounded-xl border border-ink-900/10 p-3 text-sm">
                <p className="font-medium">
                  {question.label}. {question.prompt} <span className="text-ink-700/80">({question.maxMarks})</span>
                </p>
                {question.expectedAnswer && <p className="mt-2 text-ink-700/80">Expected: {question.expectedAnswer}</p>}
                {!!question.markingPoints?.length && (
                  <ul className="mt-1 list-disc pl-5 text-ink-700/80">
                    {question.markingPoints.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label>
                    Marks
                    <input
                      className="field mt-1 w-full"
                      inputMode="decimal"
                      disabled={!script.script.canMark}
                      value={awards[question.id]?.marks ?? ""}
                      onChange={(e) =>
                        setAwards({ ...awards, [question.id]: { ...awards[question.id], marks: e.target.value } })
                      }
                    />
                  </label>
                  <label>
                    Validation
                    <select
                      className="field mt-1 w-full"
                      disabled={!script.script.canMark}
                      value={awards[question.id]?.validation || ""}
                      onChange={(e) =>
                        setAwards({ ...awards, [question.id]: { ...awards[question.id], validation: e.target.value } })
                      }
                    >
                      <option value="">Not set</option>
                      <option value="MATCH">Matches</option>
                      <option value="PARTIAL">Partial</option>
                      <option value="DOES_NOT_MATCH">Does not match</option>
                      <option value="NOT_ATTEMPTED">Not attempted</option>
                    </select>
                  </label>
                </div>
                <label className="mt-2 block">
                  Note
                  <input
                    className="field mt-1 w-full"
                    disabled={!script.script.canMark}
                    value={awards[question.id]?.note || ""}
                    onChange={(e) =>
                      setAwards({ ...awards, [question.id]: { ...awards[question.id], note: e.target.value } })
                    }
                  />
                </label>
              </div>
            ))}
            {script.script.canMark && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-accent" type="button" onClick={saveMarks} disabled={busy}>
                  <BusyLabel busy={busy} idle="Save marks" busyText="Saving…" />
                </button>
                <button className="btn-ghost" type="button" onClick={copyOne}>
                  Send total to mark register
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {previewOpen && detail?.files?.length > 0 && paper && (
        <QuestionPreview paper={paper} questions={detail.questions || []} onClose={closePreview} />
      )}
    </div>
  );

  function updateQuestion(index, patch) {
    setQuestions((current) => current.map((question, item) => (item === index ? { ...question, ...patch } : question)));
  }
}
