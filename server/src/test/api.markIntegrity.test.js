import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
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
});
