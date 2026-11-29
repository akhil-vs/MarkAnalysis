import { classSectionLabel } from "./classDivisions.js";
import { searchHaystack } from "./tableSearch.js";

export function divisionKey(student) {
  const className = String(student?.className || "").trim();
  const section = String(student?.section || "").trim();
  return `${encodeURIComponent(className)}:${encodeURIComponent(section)}`;
}

function compareText(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function compareStudents(a, b) {
  const byRoll = compareText(a?.rollNo, b?.rollNo);
  if (byRoll) return byRoll;
  return compareText(a?.name, b?.name);
}

/**
 * Split a subject’s students into one group per class division.
 * Groups are ordered by class, then division. Students stay in roll order.
 */
export function groupStudentsByDivision(students) {
  const groups = new Map();
  for (const student of students || []) {
    const key = divisionKey(student);
    let group = groups.get(key);
    if (!group) {
      const className = String(student?.className || "").trim();
      const section = String(student?.section || "").trim();
      group = {
        key,
        className,
        section,
        label: classSectionLabel(className, section) || "No division",
        students: [],
      };
      groups.set(key, group);
    }
    group.students.push(student);
  }
  for (const group of groups.values()) {
    group.students.sort(compareStudents);
  }
  return [...groups.values()].sort((a, b) => {
    const byClass = compareText(a.className, b.className);
    if (byClass) return byClass;
    return compareText(a.section, b.section);
  });
}

export function answerScriptStudentSearchText(student) {
  const division = classSectionLabel(student?.className, student?.section);
  const script =
    student?.status === "MISSING" ? "not submitted" : `${student?.pageCount ?? 0} photos`;
  return searchHaystack(
    student?.name,
    student?.rollNo,
    student?.className,
    student?.section,
    division,
    student?.teachers,
    script,
    student?.unassigned ? "no subject teacher" : ""
  );
}

/** Keep students whose division is selected and whose name, roll, or division matches the query. */
export function filterAnswerScriptStudents(students, { q = "", division = "" } = {}) {
  const needle = String(q || "").trim().toLowerCase();
  const divisionFilter = String(division || "");
  return (students || []).filter((student) => {
    if (divisionFilter && divisionKey(student) !== divisionFilter) return false;
    if (!needle) return true;
    return answerScriptStudentSearchText(student).includes(needle);
  });
}
