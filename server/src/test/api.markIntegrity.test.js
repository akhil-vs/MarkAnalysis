import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { applyMarkPlans, writePlan } from "../lib/markSave.js";
import { prisma } from "../lib/prisma.js";
import { startSchoolFixture } from "./schoolFixture.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API mark integrity", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let school;
  before(async () => {
    school = await startSchoolFixture();
  });
  after(() => school?.close());

  const save = (person, exam, entries) =>
    school.as(person, "/api/marks", { method: "PUT", body: { examId: exam.id, entries } });
  const cell = (pupil, subject, marksObtained, over = {}) => ({
    studentId: pupil.id,
    subjectId: subject.id,
    marksObtained: String(marksObtained),
    ...over,
  });
  const markOf = (pupil, exam) =>
    school.inTenant(() => prisma.mark.findFirst({ where: { studentId: pupil.id, examId: exam.id } }));

  describe("late entry and edit grants", () => {
    it("apply only to the class they were given for", async () => {
      const [a, b] = [await school.makeClass(), await school.makeClass()];
      const subject = await school.makeSubject();
      const [pupilA, pupilB] = [await school.makePupil(a), await school.makePupil(b)];
      const teacher = await school.makeStaff({ teaches: [[a, subject], [b, subject]] });
      const exam = await school.makeExam({ marksEntryDeadline: new Date(Date.now() - 3 * 86_400_000) });
      await school.create("markEntryAccessRequest", {
        examId: exam.id,
        teacherId: teacher.id,
        classSectionId: a.id,
        subjectId: subject.id,
        kind: "LATE_ENTRY",
        status: "APPROVED",
      });

      for (const order of [[pupilA, pupilB], [pupilB, pupilA]]) {
        const res = await save(teacher, exam, order.map((pupil, i) => cell(pupil, subject, 50 + i)));
        assert.equal(res.status, 200, res.text);
        const byPupil = new Map(res.json.results.map((r) => [r.studentId, r]));
        assert.equal(byPupil.get(pupilA.id).error, undefined);
        assert.match(byPupil.get(pupilB.id).error, /deadline has passed/);
      }
      assert.equal(await markOf(pupilB, exam), null);
    });
  });

  describe("the audit log", () => {
    let cls;
    let subject;
    let exam;
    let pupil;
    before(async () => {
      cls = await school.makeClass();
      subject = await school.makeSubject("Biology", { maxMarks: 70, practicalMaxMarks: 30 });
      exam = await school.makeExam();
      pupil = await school.makePupil(cls);
    });
    const history = async () =>
      (await school.as(school.principal, `/api/marks/audit?examId=${exam.id}&classSectionId=${cls.id}`)).json.rows
        .filter((row) => row.source === "mark")
        .reverse()
        .map((row) => [row.action, row.oldLabel, row.newLabel]);

    it("keeps every change after a mark is cleared, including practical marks", async () => {
      const coordinator = await school.makeStaff({ role: "EXAM_COORDINATOR" });
      for (const [theory, practical] of [[40, 20], [40, 25], ["", ""], [38, 25]]) {
        const res = await save(coordinator, exam, [cell(pupil, subject, theory, { practicalMarks: String(practical) })]);
        assert.equal(res.json.results[0].error, undefined, res.text);
      }
      assert.deepEqual(await history(), [
        ["MARK_CHANGED", "—", "40+20"],
        ["MARK_CHANGED", "40+20", "40+25"],
        ["MARK_DELETED", "40+25", "deleted"],
        ["MARK_CHANGED", "—", "38+25"],
      ]);
      const rows = (await school.as(school.principal, `/api/marks/audit?examId=${exam.id}`)).json.rows;
      const cleared = rows.find((row) => row.action === "MARK_DELETED");
      assert.equal(cleared.student.rollNo, pupil.rollNo);
      assert.equal(cleared.subject.name, "Biology");
    });

    it("stops a coordinator rewriting an approved mark", async () => {
      const coordinator = await school.makeStaff({ role: "EXAM_COORDINATOR" });
      const saved = await save(coordinator, exam, [cell(pupil, subject, 48, { practicalMarks: "20" })]);
      assert.equal(saved.status, 200, saved.text);
      const mark = await markOf(pupil, exam);
      await school.inTenant(() => prisma.mark.update({ where: { id: mark.id }, data: { status: "APPROVED" } }));
      const rewritten = await save(coordinator, exam, [cell(pupil, subject, 11, { practicalMarks: "20" })]);
      assert.equal(rewritten.status, 409, rewritten.text);
      assert.match(rewritten.json.error, /Moderate/);
      const unchanged = await markOf(pupil, exam);
      assert.equal(unchanged.status, "APPROVED");
      assert.equal(unchanged.marksObtained, 48);
    });

    it("never saves a mark without its audit row", async () => {
      const other = await school.makePupil(cls);
      const parsed = { outcome: "SCORED", marksObtained: 50, practicalMarks: null };
      await assert.rejects(
        school.inTenant(() =>
          applyMarkPlans(prisma, {
            examId: exam.id,
            userId: school.principal.json.user.id,
            plans: [
              writePlan(other.id, subject.id, null, parsed),
              // The audit row for this cell has no pupil to point at.
              { ...writePlan("nobody", subject.id, null, parsed), type: "delete", existing: { id: "none" } },
            ],
          })
        )
      );
      assert.equal(await markOf(other, exam), null);
    });
  });
});
