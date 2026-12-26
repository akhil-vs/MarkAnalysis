import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { PageHeader } from "../components/Layout.jsx";
import { PaginatedTable } from "../components/PaginatedTable.jsx";
import { BusyLabel, InlineLoading } from "../components/Spinner.jsx";
import { useToast } from "../components/Toast.jsx";
import { TableToolbar } from "../components/TableToolbar.jsx";
import { formatDateTime } from "../lib/formatDate.js";
import { NAV_TITLES } from "../lib/nav.js";
import { searchHaystack, useTableSearch } from "../lib/tableSearch.js";

function statusTone(status) {
  if (status === "APPROVED") return "mark-chip mark-chip-approved";
  if (status === "REJECTED") return "mark-chip mark-chip-dirty";
  if (status === "PENDING") return "mark-chip mark-chip-pending";
  return "mark-chip mark-chip-empty";
}

function statusLabel(status) {
  if (status === "APPROVED") return "Approved";
  if (status === "REJECTED") return "Rejected";
  if (status === "PENDING") return "Pending";
  return status || "—";
}

function kindLabel(kind) {
  if (kind === "EDIT") return "Edit";
  if (kind === "LATE_ENTRY") return "Late entry";
  return kind || "Late entry";
}

function kindTone(kind) {
  if (kind === "EDIT") return "mark-chip mark-chip-submitted";
  return "mark-chip mark-chip-pending";
}

function requestSearchText(r) {
  return searchHaystack(
    r.teacher?.name,
    r.kind,
    r.exam?.name,
    r.classLabel,
    r.classSectionId,
    r.subject?.name,
    r.status,
    r.reviewedBy?.name
  );
}

export default function LateEntryRequests({ embedded = false } = {}) {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [exams, setExams] = useState([]);
  const [examId, setExamId] = useState(searchParams.get("examId") || "");
  const [status, setStatus] = useState(searchParams.get("status") || "PENDING");
  const [kind, setKind] = useState(searchParams.get("kind") || "");
  const [busyId, setBusyId] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const table = useTableSearch(rows, { getSearchText: requestSearchText });

  async function load(exam = examId, st = status, k = kind) {
    const params = new URLSearchParams();
    if (exam) params.set("examId", exam);
    if (st) params.set("status", st);
    if (k) params.set("kind", k);
    setLoading(true);
    try {
      setRows(await api(`/api/mark-access?${params}`));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const fromUrl = searchParams.get("examId") || "";
    const examsPromise = api("/api/exams");
    const rowsPromise = fromUrl
      ? (() => {
          const params = new URLSearchParams();
          params.set("examId", fromUrl);
          if (status) params.set("status", status);
          if (kind) params.set("kind", kind);
          return api(`/api/mark-access?${params}`);
        })()
      : Promise.resolve(null);

    Promise.all([examsPromise, rowsPromise])
      .then(([e, rows]) => {
        setExams(e);
        if (fromUrl && e.some((x) => x.id === fromUrl)) {
          setExamId(fromUrl);
        } else if (fromUrl && !e.some((x) => x.id === fromUrl)) {
          setExamId("");
        }
        if (rows) setRows(rows);
        setReady(true);
      })
      .catch((err) => {
        toast.error(err.message || "Could not load exams");
        setReady(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return;
    const next = new URLSearchParams();
    const tab = searchParams.get("tab");
    if (tab) next.set("tab", tab);
    if (examId) next.set("examId", examId);
    if (status) next.set("status", status);
    if (kind) next.set("kind", kind);
    setSearchParams(next, { replace: true });
    load(examId, status, kind).catch((e) => {
      toast.error(e.message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, status, kind, ready]);

  async function review(id, nextStatus) {
    setBusyId(id);
    try {
      const updated = await api(`/api/mark-access/${id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });

      const reviewedAt = updated.reviewedAt || new Date().toISOString();
      const reviewedBy = updated.reviewedBy || { id: user?.id, name: user?.name };

      setRows((prev) =>
        prev.map((row) =>
          row.id === id
            ? {
                ...row,
                ...updated,
                status: nextStatus,
                reviewedAt,
                reviewedBy,
                classLabel: updated.classLabel || row.classLabel,
              }
            : row
        )
      );

      const existing = rows.find((row) => row.id === id);
      const isEdit = (updated.kind || existing?.kind) === "EDIT";
      toast.success(
        nextStatus === "APPROVED"
          ? isEdit
            ? "Edit request approved. The teacher can edit and resubmit marks."
            : "Late entry approved. The teacher can enter marks now."
          : isEdit
            ? "Edit request rejected."
            : "Late entry request rejected."
      );

      if (status === "PENDING") {
        setRows((prev) => prev.filter((row) => row.id !== id));
      } else {
        await load(examId, status, kind);
      }
    } catch (err) {
      toast.error(err.message || "Could not update late entry request");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div>
      {!embedded && (
        <PageHeader
          title={NAV_TITLES.accessRequests}
          subtitle="Approve late entry after the deadline or edit access for submitted registers — across every exam."
        />
      )}

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <label className="block min-w-0 grow basis-[calc(50%-0.35rem)] sm:grow-0 sm:basis-auto" htmlFor="access-exam">
            <span className="label">Exam</span>
            <select
              id="access-exam"
              className="field-filter w-full sm:w-auto"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
            >
              <option value="">All exams</option>
              {exams.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0 grow basis-[calc(50%-0.35rem)] sm:grow-0 sm:basis-auto" htmlFor="access-status">
            <span className="label">Status</span>
            <select
              id="access-status"
              className="field-filter w-full sm:w-auto"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="">All statuses</option>
            </select>
          </label>
          <label className="block min-w-0 grow basis-[calc(50%-0.35rem)] sm:grow-0 sm:basis-auto" htmlFor="access-kind">
            <span className="label">Kind</span>
            <select
              id="access-kind"
              className="field-filter w-full sm:w-auto"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">All kinds</option>
              <option value="LATE_ENTRY">Late entry</option>
              <option value="EDIT">Edit</option>
            </select>
          </label>
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading && !rows.length ? (
          <InlineLoading label="Loading requests…" className="p-4" />
        ) : (
          <>
            <div className="p-3 border-b border-ink-900/10">
              <TableToolbar
                q={table.q}
                setQ={table.setQ}
                placeholder="Search teacher, class, or subject"
                matched={table.matched}
                total={table.total}
              />
            </div>
            <PaginatedTable
              items={table.filtered}
              resetKey={`${examId}:${status}:${kind}:${table.resetKey}`}
              empty="No mark access requests."
              busy={Boolean(busyId) || loading}
              busyLabel={busyId ? "Updating request…" : "Loading requests…"}
              mobile={(page) =>
                page.map((r) => (
                  <div key={r.id} className="rounded-xl border border-ink-900/10 bg-white/70 px-3 py-3 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-ink-900">{r.teacher?.name || "—"}</div>
                        <div className="text-xs text-ink-700/80 mt-0.5 break-words">
                          {r.classLabel || r.classSectionId} · {r.subject?.name || "—"}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <span className={kindTone(r.kind)}>{kindLabel(r.kind)}</span>
                        <span className={statusTone(r.status)}>{statusLabel(r.status)}</span>
                      </div>
                    </div>
                    <div className="text-xs text-ink-700/80 break-words">
                      {r.exam?.name || "—"}
                      {r.requestedAt ? ` · ${formatDateTime(r.requestedAt)}` : ""}
                    </div>
                    {r.reviewedAt && (
                      <div className="text-xs text-ink-700/80">
                        Reviewed {formatDateTime(r.reviewedAt)}
                        {r.reviewedBy?.name ? ` by ${r.reviewedBy.name}` : ""}
                      </div>
                    )}
                    {r.status === "PENDING" && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          className="btn-primary flex-1 min-w-[7rem]"
                          disabled={Boolean(busyId)}
                          onClick={() => review(r.id, "APPROVED")}
                        >
                          <BusyLabel busy={busyId === r.id} idle="Approve" busyText="Saving…" />
                        </button>
                        <button
                          type="button"
                          className="btn-ghost flex-1 min-w-[7rem]"
                          disabled={Boolean(busyId)}
                          onClick={() => review(r.id, "REJECTED")}
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))
              }
            >
              {(page) => (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Teacher</th>
                      <th>Kind</th>
                      <th>Exam</th>
                      <th>Register</th>
                      <th>Requested</th>
                      <th>Status</th>
                      <th>Reviewed</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.map((r) => (
                      <tr key={r.id}>
                        <td className="font-medium">{r.teacher?.name || "—"}</td>
                        <td>
                          <span className={kindTone(r.kind)}>{kindLabel(r.kind)}</span>
                        </td>
                        <td>{r.exam?.name || "—"}</td>
                        <td>
                          {r.classLabel || r.classSectionId} · {r.subject?.name || "—"}
                        </td>
                        <td>{r.requestedAt ? formatDateTime(r.requestedAt) : "—"}</td>
                        <td>
                          <span className={statusTone(r.status)}>{statusLabel(r.status)}</span>
                        </td>
                        <td>
                          {r.reviewedAt ? (
                            <div>
                              <div>{formatDateTime(r.reviewedAt)}</div>
                              {r.reviewedBy?.name && (
                                <div className="text-[10px] text-ink-700/80">by {r.reviewedBy.name}</div>
                              )}
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="space-x-2 whitespace-nowrap">
                          {r.status === "PENDING" && (
                            <>
                              <button
                                type="button"
                                className="btn-primary"
                                disabled={Boolean(busyId)}
                                onClick={() => review(r.id, "APPROVED")}
                              >
                                <BusyLabel busy={busyId === r.id} idle="Approve" busyText="Saving…" />
                              </button>
                              <button
                                type="button"
                                className="btn-ghost"
                                disabled={Boolean(busyId)}
                                onClick={() => review(r.id, "REJECTED")}
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </PaginatedTable>
          </>
        )}
      </div>
    </div>
  );
}
