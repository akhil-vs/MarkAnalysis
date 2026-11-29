import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  answerScriptStudentSearchText,
  divisionKey,
  filterAnswerScriptStudents,
  groupStudentsByDivision,
} from "./answerScriptStudents.js";

describe("groupStudentsByDivision", () => {
  const students = [
    { studentId: "1", name: "Zara", rollNo: "2", className: "10", section: "B" },
    { studentId: "2", name: "Arun", rollNo: "10", className: "10", section: "A" },
    { studentId: "3", name: "Meera", rollNo: "1", className: "10", section: "A" },
    { studentId: "4", name: "Dev", rollNo: "1", className: "9", section: "A" },
  ];

  it("keeps each division in its own group, ordered by class then division", () => {
    const groups = groupStudentsByDivision(students);
    assert.deepEqual(
      groups.map((group) => group.label),
      ["9-A", "10-A", "10-B"]
    );
    assert.deepEqual(
      groups.map((group) => group.students.map((student) => student.studentId)),
      [["4"], ["3", "2"], ["1"]]
    );
  });

  it("sorts rolls numerically inside a division", () => {
    const groups = groupStudentsByDivision(students);
    const tenA = groups.find((group) => group.label === "10-A");
    assert.deepEqual(
      tenA.students.map((student) => student.rollNo),
      ["1", "10"]
    );
  });

  it("labels a student with no class or division", () => {
    const [group] = groupStudentsByDivision([{ studentId: "x", name: "No section", rollNo: "1" }]);
    assert.equal(group.label, "No division");
    assert.equal(group.key, divisionKey({}));
  });

  it("returns no groups for an empty list", () => {
    assert.deepEqual(groupStudentsByDivision([]), []);
    assert.deepEqual(groupStudentsByDivision(null), []);
  });
});

describe("filterAnswerScriptStudents", () => {
  const students = [
    { studentId: "1", name: "Zara Khan", rollNo: "2", className: "10", section: "B", teachers: ["Anita"], status: "MISSING" },
    { studentId: "2", name: "Arun Das", rollNo: "10", className: "10", section: "A", teachers: ["Ravi"], status: "UPLOADED", pageCount: 3 },
    { studentId: "3", name: "Meera Iyer", rollNo: "1", className: "10", section: "A", teachers: ["Ravi"], status: "MISSING" },
  ];

  it("narrows to one division", () => {
    const matched = filterAnswerScriptStudents(students, { division: divisionKey(students[0]) });
    assert.deepEqual(matched.map((student) => student.name), ["Zara Khan"]);
  });

  it("matches a name, roll, or division label", () => {
    assert.deepEqual(
      filterAnswerScriptStudents(students, { q: "meera" }).map((student) => student.studentId),
      ["3"]
    );
    assert.deepEqual(
      filterAnswerScriptStudents(students, { q: "10-b" }).map((student) => student.studentId),
      ["1"]
    );
    assert.deepEqual(
      filterAnswerScriptStudents(students, { q: "2" }).map((student) => student.studentId),
      ["1"]
    );
  });

  it("applies the division and the search together", () => {
    const matched = filterAnswerScriptStudents(students, {
      q: "ravi",
      division: divisionKey({ className: "10", section: "A" }),
    });
    assert.deepEqual(matched.map((student) => student.name), ["Arun Das", "Meera Iyer"]);
  });
});

describe("answerScriptStudentSearchText", () => {
  it("includes the division label, roll, and script status", () => {
    const text = answerScriptStudentSearchText({
      name: "Meera",
      rollNo: "1",
      className: "10",
      section: "A",
      teachers: ["Anita"],
      status: "MISSING",
      unassigned: false,
    });
    assert.match(text, /meera/);
    assert.match(text, /10-a/);
    assert.match(text, /not submitted/);
    assert.match(text, /anita/);
  });
});
