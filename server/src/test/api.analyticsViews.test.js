import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { initializeMaterializedViews, refreshAnalyticsViews } from "../lib/materializedViews.js";
import { prisma } from "../lib/prisma.js";
import { startSchoolFixture } from "./schoolFixture.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API analytics view refresh", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let school;

  before(async () => {
    school = await startSchoolFixture();
    await initializeMaterializedViews();
  });

  after(() => school?.close());

  it("saves a mark without logging a missing refresh function", async () => {
    const errors = [];
    const original = console.error;
    console.error = (...args) => {
      errors.push(args.map(String).join(" "));
      original(...args);
    };
    try {
      const cls = await school.makeClass();
      const subject = await school.makeSubject();
      const pupil = await school.makePupil(cls);
      const exam = await school.makeExam();
      const teacher = await school.makeStaff({ teaches: [[cls, subject]] });
      const saved = await school.as(teacher, "/api/marks", {
        method: "PUT",
        body: {
          examId: exam.id,
          entries: [{ studentId: pupil.id, subjectId: subject.id, marksObtained: "41" }],
        },
      });
      assert.equal(saved.status, 200, saved.text);
      await refreshAnalyticsViews();
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(
        errors.some((line) => line.includes("refresh_analytics_views")),
        false,
        errors.join("\n")
      );
      const row = await school.inTenant(() =>
        prisma.mark.findFirst({ where: { studentId: pupil.id, examId: exam.id } })
      );
      assert.equal(row?.marksObtained, 41);
    } finally {
      console.error = original;
    }
  });
});
