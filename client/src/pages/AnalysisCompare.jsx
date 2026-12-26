import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api.js";
import { ExamSelect } from "../components/ExamSelect.jsx";
import { TeacherCompareTable, YearComparison } from "../components/AnalysisPanels.jsx";
import { ChartTooltip, EmptyNote, Panel } from "../components/DashboardKit.jsx";
import { LoadError } from "../components/LoadError.jsx";
import { PageHeader } from "../components/Layout.jsx";
import { LoadingState } from "../components/Spinner.jsx";
import { FilterBar } from "../components/TableToolbar.jsx";
import { NAV_TITLES, paths } from "../lib/nav.js";

export default function AnalysisCompare() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "teachers" ? "teachers" : "years";
  const [years, setYears] = useState(null);
  const [teachers, setTeachers] = useState(null);
  const [teacherCompareMeta, setTeacherCompareMeta] = useState(null);
  const [teacherCompareBlocked, setTeacherCompareBlocked] = useState("");
  const [examId, setExamId] = useState("");
  const [className, setClassName] = useState(params.get("className") || params.get("class") || "");
  const [subjectName, setSubjectName] = useState(params.get("subject") || "");
  const [error, setError] = useState("");

  function syncFilters({ tab: nextTab = tab, cls = className, subject = subjectName } = {}) {
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", nextTab);
    if (cls) nextParams.set("className", cls);
    else nextParams.delete("className");
    nextParams.delete("class");
    if (subject) nextParams.set("subject", subject);
    else nextParams.delete("subject");
    setParams(nextParams, { replace: true });
  }

  function setTab(next) {
    syncFilters({ tab: next });
  }

  async function loadYears(id = examId, cls = className, subject = subjectName) {
    const q = new URLSearchParams();
    if (id) q.set("examId", id);
    if (cls) q.set("className", cls);
    if (subject) q.set("subjectName", subject);
    const res = await api(`/api/analytics/compare/years?${q}`);
    setYears(res);
    if (res.exam) setExamId(res.exam.id);
  }

  async function loadTeachers(id = examId, cls = className, subject = subjectName) {
    const q = new URLSearchParams();
    if (id) q.set("examId", id);
    if (cls) q.set("className", cls);
    if (subject) q.set("subjectName", subject);
    try {
      const res = await api(`/api/analytics/compare/teachers?${q}`);
      setTeachers(res);
      setTeacherCompareMeta(res.teacherCompare || null);
      setTeacherCompareBlocked("");
      if (res.exam) setExamId(res.exam.id);
    } catch (err) {
      if (err.status === 403 || /principal/i.test(err.message || "")) {
        setTeachers({ comparisons: [], empty: false, exams: years?.exams || [] });
        setTeacherCompareBlocked(
          err.message || "Teacher comparisons are limited to the principal for this school."
        );
        setTeacherCompareMeta(null);
        return;
      }
      throw err;
    }
  }

  async function loadAll(id = examId, cls = className, subject = subjectName) {
    setError("");
    try {
      await Promise.all([loadYears(id, cls, subject), loadTeachers(id, cls, subject)]);
    } catch (err) {
      setError(err.message || "Could not load comparisons");
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function onExam(id) {
    setExamId(id);
    loadAll(id, className, subjectName);
  }

  function onClass(value) {
    setClassName(value);
    syncFilters({ cls: value });
    loadAll(examId, value, subjectName);
  }

  function onSubject(value) {
    setSubjectName(value);
    syncFilters({ subject: value });
    loadAll(examId, className, value);
  }

  const classChart = useMemo(() => {
    if (!years?.byClass) return [];
    const yearsKeys = years.school?.map((s) => s.academicYear) || [];
    return years.byClass.map((row) => {
      const point = { label: row.label };
      for (const y of row.years) point[y.academicYear] = y.average;
      return point;
    }).filter(() => yearsKeys.length);
  }, [years]);

  const yearKeys = years?.school?.map((s) => s.academicYear) || [];
  const palette = ["#1b2437", "#a94b1c", "#3d6b4f", "#7a5c3a"];

  if (error) return <LoadError message={error} />;
  if (!years && !teachers) return <LoadingState label="Loading comparisons…" />;

  return (
    <div>
      <PageHeader
        title={NAV_TITLES.analysisCompare}
        subtitle="Previous years for the same exam type, and developmental same-subject teacher views"
        actions={
          <ExamSelect
            exams={years?.exams || teachers?.exams || []}
            value={examId}
            onChange={onExam}
          />
        }
      />

      <div className="flex gap-2 mb-4">
        <button className={tab === "years" ? "btn-primary" : "btn-ghost"} onClick={() => setTab("years")}>
          Previous years
        </button>
        <button className={tab === "teachers" ? "btn-primary" : "btn-ghost"} onClick={() => setTab("teachers")}>
          Same subject, other teachers
        </button>
      </div>

      <div className="mb-5">
        <FilterBar>
          <select className="field-filter" aria-label="Filter by class" value={className} onChange={(e) => onClass(e.target.value)}>
            <option value="">All classes</option>
            {(years?.classes || teachers?.classes || []).map((c) => (
              <option key={c} value={c}>Class {c}</option>
            ))}
          </select>
          <select className="field-filter" aria-label="Filter by subject" value={subjectName} onChange={(e) => onSubject(e.target.value)}>
            <option value="">All subjects</option>
            {(years?.subjects || teachers?.subjects || []).map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </FilterBar>
      </div>

      {tab === "years" && years && (
        <div className="space-y-4">
          {years.empty ? (
            <EmptyNote>No exam data yet.</EmptyNote>
          ) : (
            <>
              <YearComparison series={years.school} title="School — same exam type across years" />
              <Panel title="Class-wise across years">
                {classChart.length ? (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={classChart}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5ddd0" />
                      <XAxis dataKey="label" />
                      <YAxis domain={[0, 100]} />
                      <Tooltip content={<ChartTooltip />} />
                      <Legend />
                      {yearKeys.map((year, i) => (
                        <Bar key={year} dataKey={year} name={year} fill={palette[i % palette.length]} radius={[4, 4, 0, 0]} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyNote>Need more than one academic year to chart classes.</EmptyNote>
                )}
              </Panel>
              <div className="grid lg:grid-cols-2 gap-4">
                <Panel title="Division-wise">
                  {(years.byDivision || []).map((row) => (
                    <YearMini key={row.id} label={row.label} years={row.years} to={paths.classSection(row.id)} />
                  ))}
                </Panel>
                <Panel title="Subject-wise">
                  {(years.bySubject || []).map((row) => (
                    <YearMini
                      key={row.name}
                      label={row.name}
                      years={row.years}
                      to={paths.subjectByName(row.name)}
                    />
                  ))}
                </Panel>
              </div>
              <Panel title="Teacher-wise">
                {(years.byTeacher || []).map((row) => (
                  <YearMini
                    key={row.teacherId}
                    label={row.teacher}
                    years={row.years}
                    to={paths.teacher(row.teacherId)}
                  />
                ))}
              </Panel>
            </>
          )}
        </div>
      )}

      {tab === "teachers" && teachers && (
        <div className="space-y-4">
          {teacherCompareBlocked ? (
            <EmptyNote>{teacherCompareBlocked}</EmptyNote>
          ) : (
            <>
              {teacherCompareMeta?.developmentalFraming && (
                <div className="rounded-xl border border-ink-900/10 bg-paper/70 px-3 py-2 text-sm text-ink-700/80">
                  Use this view for coaching and CPD planning — not for public ranking. Prefer pairing gaps
                  with observations under{" "}
                  <Link className="underline" to="/cpd">
                    CPD
                  </Link>
                  .
                  {teacherCompareMeta.anonymize
                    ? " Names are anonymised for your role."
                    : ""}
                </div>
              )}
              {teachers.empty ? (
                <EmptyNote>No exam data yet.</EmptyNote>
              ) : !teachers.comparisons?.length ? (
                <EmptyNote>
                  No subject currently has two or more teachers with marks for this exam
                  {className ? ` in Class ${className}` : ""}
                  {subjectName ? ` in ${subjectName}` : ""}.
                </EmptyNote>
              ) : (
                teachers.comparisons.map((block) => (
                  <Panel
                    key={block.name}
                    title={block.name}
                    action={
                      <Link className="text-xs underline text-ink-700/80" to={paths.subjectByName(block.name)}>
                        Full subject view
                      </Link>
                    }
                  >
                    {block.leader && block.trailer && !teacherCompareMeta?.hidePeerDeltas && (
                      <p className="text-sm text-ink-700/80 mb-3">
                        Highest average: {block.leader.teacher} ({block.leader.average}%). Spread across
                        teachers: {block.spread} points — review load and syllabus pace before drawing
                        conclusions.
                      </p>
                    )}
                    <TeacherCompareTable
                      rows={block.teachers}
                      hidePeerDeltas={Boolean(teacherCompareMeta?.hidePeerDeltas)}
                    />
                  </Panel>
                ))
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function YearMini({ label, years, to }) {
  const latest = years?.at(-1);
  const prev = years?.at(-2);
  const diff =
    latest?.average != null && prev?.average != null
      ? Math.round((latest.average - prev.average) * 10) / 10
      : null;
  const inner = (
    <div className="flex items-baseline justify-between py-2 border-t border-ink-900/10 first:border-0 text-sm">
      <span className="font-medium">{label}</span>
      <span className="tabular-nums text-ink-700/80">
        {latest?.average ?? "—"}%
        {diff != null && (
          <span className={`ml-2 ${diff > 0 ? "text-moss-600" : diff < 0 ? "text-clay-600" : ""}`}>
            {diff > 0 ? "+" : ""}{diff}
          </span>
        )}
      </span>
    </div>
  );
  return to ? <Link to={to} className="block hover:bg-white/50 -mx-1 px-1 rounded">{inner}</Link> : inner;
}
