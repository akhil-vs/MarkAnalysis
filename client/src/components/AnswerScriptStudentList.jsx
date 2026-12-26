import { useMemo, useState } from "react";
import { TableToolbar } from "./TableToolbar.jsx";
import {
  divisionKey,
  filterAnswerScriptStudents,
  groupStudentsByDivision,
} from "../lib/answerScriptStudents.js";

export function AnswerScriptStudentList({ students, onOpenScript }) {
  const rows = students || [];
  const [q, setQ] = useState("");
  const [division, setDivision] = useState("");
  const divisionGroups = useMemo(() => groupStudentsByDivision(rows), [rows]);
  const matched = useMemo(
    () => filterAnswerScriptStudents(rows, { q, division }),
    [rows, q, division]
  );
  const visibleDivisionGroups = useMemo(() => groupStudentsByDivision(matched), [matched]);

  return (
    <div className="space-y-4">
      {!!rows.length && (
        <TableToolbar
          q={q}
          setQ={setQ}
          placeholder="Search name, roll, or division"
          matched={matched.length}
          total={rows.length}
        >
          {divisionGroups.length > 1 && (
            <select
              className="field-filter"
              aria-label="Division"
              value={division}
              onChange={(event) => setDivision(event.target.value)}
            >
              <option value="">All divisions</option>
              {divisionGroups.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.label}
                </option>
              ))}
            </select>
          )}
        </TableToolbar>
      )}
      {visibleDivisionGroups.map((group) => {
        const inDivision =
          divisionGroups.find((row) => row.key === group.key)?.students.length || group.students.length;
        const countLabel =
          group.students.length === inDivision
            ? `${group.students.length} student${group.students.length === 1 ? "" : "s"}`
            : `${group.students.length} of ${inDivision}`;
        return (
          <div key={group.key}>
            <h3 className="text-sm font-medium text-ink-900">
              Division {group.label}
              <span className="ml-2 font-normal text-ink-700/80">{countLabel}</span>
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-ink-700/80">
                    <th className="py-2 pr-3">Roll</th>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Teacher</th>
                    <th className="py-2 pr-3">Script</th>
                    <th className="py-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {group.students.map((student) => (
                    <tr key={student.studentId} className="border-t border-ink-900/10">
                      <td className="py-2 pr-3">{student.rollNo}</td>
                      <td className="py-2 pr-3">
                        <button className="inline-flex min-h-[2.75rem] items-center underline" type="button" onClick={() => onOpenScript(student.scriptId)}>
                          {student.name}
                        </button>
                      </td>
                      <td className="py-2 pr-3">
                        {student.unassigned ? "No subject teacher" : (student.teachers || []).join(", ")}
                      </td>
                      <td className="py-2 pr-3">
                        {student.status === "MISSING" ? "Not submitted" : `${student.pageCount} photos`}
                      </td>
                      <td className="py-2">{student.total ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {!!rows.length && !matched.length && (
        <p className="text-sm text-ink-700/80">No students match that search.</p>
      )}
      {!rows.length && <p className="text-sm text-ink-700/80">No students are on this subject.</p>}
    </div>
  );
}
