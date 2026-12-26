import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IDENTITY_MISMATCH,
  STUDENT_IMAGE_ONLY,
  assignedTeacherNames,
  canMarkPaper,
  matchStudentIdentity,
  normalizeAwards,
  normalizeQuestions,
  activeTimetableSlot,
  examTimetableBounds,
  paperWindowState,
  parseWindowInput,
  planRegisterCopy,
  questionPaperFileError,
  schemeIsLocked,
  sectionVisibleTo,
  studentImageError,
  windowState,
} from "./answerScripts.js";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pdf = Buffer.from("%PDF-1.4 hello");

describe("answer script windows", () => {
  const opensAt = "2026-11-29T10:00:00.000Z";
  const closesAt = "2026-11-29T12:00:00.000Z";

  it("rejects a missing, revoked, early, and closed window with distinct messages", () => {
    assert.match(windowState(null).error, /not opened/);
    assert.equal(windowState({ revokedAt: opensAt, opensAt, closesAt }).state, "revoked");
    assert.equal(windowState({ opensAt, closesAt }, new Date("2026-11-29T09:00:00.000Z")).state, "scheduled");
    assert.equal(windowState({ opensAt, closesAt }, new Date("2026-11-29T12:00:00.000Z")).state, "closed");
    assert.equal(windowState({ opensAt, closesAt }, new Date("2026-11-29T11:00:00.000Z")).state, "open");
  });

  it("uses a subject override when both times are set", () => {
    const parent = { opensAt, closesAt, revokedAt: null };
    const paper = { opensAt: "2026-11-29T15:00:00.000Z", closesAt: "2026-11-29T16:00:00.000Z" };
    const duringExam = paperWindowState(parent, paper, new Date("2026-11-29T11:00:00.000Z"));
    const duringPaper = paperWindowState(parent, paper, new Date("2026-11-29T15:30:00.000Z"));
    assert.equal(duringExam.state, "scheduled");
    assert.equal(duringPaper.state, "open");
  });

  it("opens only the timetable subject until the next paper starts", () => {
    const schedules = [
      {
        subjectId: "english",
        subjectName: "English",
        subjectClassName: "9",
        className: "9",
        paperDate: "2026-11-29T00:00:00.000Z",
        startTime: "09:00",
        endTime: "12:00",
      },
      {
        subjectId: "science",
        subjectName: "Science",
        subjectClassName: "9",
        className: "9",
        paperDate: "2026-11-29T00:00:00.000Z",
        startTime: "13:00",
        endTime: "16:00",
      },
    ];
    const before = activeTimetableSlot(schedules, "9", new Date("2026-11-29T08:00:00.000Z"));
    assert.equal(before.state, "scheduled");
    assert.equal(before.next.subjectId, "english");
    const morning = activeTimetableSlot(schedules, "9", new Date("2026-11-29T11:00:00.000Z"));
    assert.equal(morning.state, "open");
    assert.equal(morning.slot.subjectId, "english");
    const between = activeTimetableSlot(schedules, "9", new Date("2026-11-29T12:30:00.000Z"));
    assert.equal(between.slot.subjectId, "english");
    const afternoon = activeTimetableSlot(schedules, "9", new Date("2026-11-29T14:00:00.000Z"));
    assert.equal(afternoon.slot.subjectId, "science");
    const after = activeTimetableSlot(schedules, "9", new Date("2026-11-29T16:00:00.000Z"));
    assert.equal(after.state, "closed");
    const bounds = examTimetableBounds(schedules);
    assert.equal(bounds.opensAt.toISOString(), "2026-11-29T09:00:00.000Z");
    assert.equal(bounds.closesAt.toISOString(), "2026-11-29T16:00:00.000Z");
    assert.match(examTimetableBounds([]).error, /timetable/);
  });

  it("reads timetable times on the school's own clock", () => {
    const paper = { subjectId: "maths", subjectName: "Maths", className: "9", paperDate: "2026-11-29", startTime: "09:00", endTime: "12:00" };
    const stateAt = (timeZone, at) => activeTimetableSlot([{ ...paper, timeZone }], "9", new Date(at)).state;
    // 09:00–12:00 is 03:30–06:30 UTC in India and 05:00–08:00 UTC in Dubai.
    for (const [timeZone, opens, closes] of [
      ["Asia/Kolkata", "2026-11-29T03:30:00Z", "2026-11-29T06:30:00Z"],
      ["Asia/Dubai", "2026-11-29T05:00:00Z", "2026-11-29T08:00:00Z"],
    ]) {
      const justBefore = (at) => new Date(Date.parse(at) - 1000).toISOString();
      assert.equal(stateAt(timeZone, justBefore(opens)), "scheduled");
      assert.equal(stateAt(timeZone, opens), "open");
      assert.equal(stateAt(timeZone, justBefore(closes)), "open");
      assert.equal(stateAt(timeZone, closes), "closed");
      const bounds = examTimetableBounds([{ ...paper, timeZone }]);
      assert.deepEqual([bounds.opensAt, bounds.closesAt], [new Date(opens), new Date(closes)]);
    }
  });

  it("requires a real span", () => {
    assert.match(parseWindowInput({ opensAt, closesAt: opensAt }).error, /after the opening/);
    assert.match(parseWindowInput({ opensAt, closesAt: "2026-11-29T10:05:00.000Z" }).error, /15 minutes/);
    assert.equal(parseWindowInput({ opensAt, closesAt }).error, undefined);
  });
});

describe("student identity", () => {
  const candidates = [
    {
      id: "s1",
      className: "10",
      section: "A",
      rollNo: "12",
      admissionNo: "ADM-9",
    },
    {
      id: "s2",
      className: "10",
      section: "A",
      rollNo: "13",
      admissionNo: null,
    },
  ];

  it("uses one message for a wrong roll, a wrong admission number, and a duplicate", () => {
    assert.equal(matchStudentIdentity(candidates, { className: "10", section: "A", rollNo: "99" }).error, IDENTITY_MISMATCH);
    assert.equal(
      matchStudentIdentity(candidates, {
        className: "10",
        section: "A",
        rollNo: "12",
        admissionNo: "nope",
      }).error,
      IDENTITY_MISMATCH
    );
    const duplicated = [...candidates, { ...candidates[1], id: "s3" }];
    assert.equal(
      matchStudentIdentity(duplicated, { className: "10", section: "A", rollNo: "13" }).error,
      IDENTITY_MISMATCH
    );
  });

  it("matches the admission number when the school has one", () => {
    const input = { className: "10", section: "A", rollNo: "12", admissionNo: "adm-9" };
    assert.equal(matchStudentIdentity(candidates, input).student.id, "s1");
  });

  it("matches the date of birth when there is no admission number", () => {
    const withDob = [{ ...candidates[1], dob: "2011-04-09T00:00:00.000Z" }];
    const input = { className: "10", section: "a", rollNo: "13" };
    assert.equal(matchStudentIdentity(withDob, { ...input, dob: "2011-04-09" }).student.id, "s2");
    for (const dob of ["2011-04-10", "", undefined, "nonsense"]) {
      assert.equal(matchStudentIdentity(withDob, { ...input, dob }).error, IDENTITY_MISMATCH);
    }
  });

  it("never accepts a roll number alone", () => {
    for (const student of candidates) {
      const { className, section, rollNo } = student;
      assert.equal(matchStudentIdentity(candidates, { className, section, rollNo }).error, IDENTITY_MISMATCH);
    }
  });
});

describe("uploads", () => {
  it("accepts student photos and rejects PDFs", () => {
    assert.equal(studentImageError(jpeg).mime, "image/jpeg");
    assert.equal(studentImageError(png).mime, "image/png");
    assert.equal(studentImageError(pdf, "application/pdf").error, STUDENT_IMAGE_ONLY);
    assert.match(studentImageError(Buffer.from("nope"), "image/heic").error, /HEIC/);
  });

  it("accepts a question-paper PDF", () => {
    assert.equal(questionPaperFileError(pdf).mime, "application/pdf");
    assert.equal(questionPaperFileError(jpeg).mime, "image/jpeg");
  });
});

describe("question scheme and marks", () => {
  it("blocks a scheme whose maxima exceed the subject ceiling on confirm", () => {
    const draft = normalizeQuestions(
      [
        { label: "1", prompt: "Define a cell.", maxMarks: 40 },
        { label: "2", prompt: "Draw a diagram.", maxMarks: 30 },
      ],
      50,
      { enforceCeiling: false }
    );
    assert.ok(draft.warning);
    const confirmed = normalizeQuestions(draft.questions, 50, { enforceCeiling: true });
    assert.match(confirmed.error, /above the subject maximum/);
  });

  it("rejects a mark above the question maximum and a register overwrite", () => {
    const questions = [{ id: "q1", label: "1", maxMarks: 5 }];
    assert.match(normalizeAwards(questions, [{ questionId: "q1", marks: 6 }]).error, /cannot be above 5/);
    const scored = normalizeAwards(questions, [{ questionId: "q1", marks: 4, validation: "PARTIAL" }]);
    assert.equal(scored.total, 4);
    assert.equal(scored.complete, true);
    assert.match(planRegisterCopy({ total: 4, subjectMax: 3, existingStatus: "DRAFT" }).error, /subject maximum/);
    assert.match(
      planRegisterCopy({ total: 4, subjectMax: 10, existingStatus: "APPROVED" }).error,
      /already submitted or approved/
    );
    assert.equal(planRegisterCopy({ total: 4, subjectMax: 10, existingStatus: "DRAFT" }).marksObtained, 4);
    assert.equal(schemeIsLocked(1), true);
    assert.equal(schemeIsLocked(0), false);
  });
});

describe("teacher routing", () => {
  const section = { id: "sec", classTeacherId: "class-teacher" };
  const assignments = [{ userId: "maths", classSectionId: "sec", subjectId: "maths", teacherName: "Meera" }];

  it("sends a paper to the subject teacher and lets the class teacher view it", () => {
    assert.equal(
      canMarkPaper({ role: "TEACHER", userId: "maths", section, subjectId: "maths", assignments }),
      true
    );
    assert.equal(
      canMarkPaper({ role: "TEACHER", userId: "class-teacher", section, subjectId: "maths", assignments }),
      false
    );
    assert.equal(
      sectionVisibleTo({ role: "TEACHER", userId: "class-teacher", section, assignments, subjectId: "maths" }),
      true
    );
    assert.equal(
      sectionVisibleTo({ role: "TEACHER", userId: "other", section, assignments, subjectId: "maths" }),
      false
    );
    assert.deepEqual(assignedTeacherNames("sec", "maths", assignments), ["Meera"]);
    assert.deepEqual(assignedTeacherNames("sec", "science", assignments), []);
  });

  it("lets the co-ordinator mark and keeps the principal from marking", () => {
    assert.equal(canMarkPaper({ role: "EXAM_COORDINATOR", userId: "c", section, subjectId: "maths", assignments }), true);
    assert.equal(canMarkPaper({ role: "PRINCIPAL", userId: "p", section, subjectId: "maths", assignments }), false);
  });
});
