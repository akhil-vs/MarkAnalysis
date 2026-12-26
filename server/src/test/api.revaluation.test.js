import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithTenant, runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API revaluation marks", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `rv${Date.now().toString(36)}`;
  let server;
  let principal;
  let tenantId;
  let actorId;
  let exam;
  let subject;
  let pupil;
  let mark;
  let requestId;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
    principal = await loginAs(server, { email: "principal@school.edu" });
    assert.equal(principal.status, 200, principal.text);
    tenantId = principal.json.user.tenantId;
    actorId = principal.json.user.id;

    await runWithTenant(tenantId, async () => {
      const cls = await prisma.classSection.create({
        data: { className: `T${tag}`, section: "A", tenantId },
      });
      subject = await prisma.subject.create({
        data: { name: `Sub ${tag}`, className: cls.className, maxMarks: 40, tenantId },
      });
      pupil = await prisma.student.create({
        data: {
          name: "Reval Pupil",
          rollNo: "01",
          classSectionId: cls.id,
          academicYear: "2025-26",
          status: "ACTIVE",
          tenantId,
        },
      });
      exam = await prisma.exam.create({
        data: {
          name: `Exam ${tag}`,
          type: "UNIT_TEST",
          term: "Term 1",
          academicYear: "2025-26",
          date: new Date(),
          tenantId,
        },
      });
      mark = await prisma.mark.create({
        data: {
          studentId: pupil.id,
          subjectId: subject.id,
          examId: exam.id,
          marksObtained: 28,
          outcome: "SCORED",
          status: "APPROVED",
          enteredById: actorId,
          tenantId,
        },
      });
    });

    const created = await server.request("/api/board/revaluations", {
      method: "POST",
      jar: principal.jar,
      body: { examId: exam.id, studentId: pupil.id, subjectId: subject.id, reason: "Check the paper" },
    });
    assert.equal(created.status, 201, created.text);
    requestId = created.json.id;
  });

  after(async () => {
    await runWithoutTenant(async () => {
      if (exam?.id) {
        await prisma.revaluationRequest.deleteMany({ where: { examId: exam.id } });
        await prisma.markAudit.deleteMany({ where: { examId: exam.id } });
        await prisma.mark.deleteMany({ where: { examId: exam.id } });
        await prisma.exam.deleteMany({ where: { id: exam.id } });
      }
      if (pupil?.id) await prisma.student.deleteMany({ where: { id: pupil.id } });
      await prisma.subject.deleteMany({ where: { name: { startsWith: `Sub ${tag}` } } });
      await prisma.classSection.deleteMany({ where: { className: { startsWith: `T${tag}` } } });
    });
    if (server) await server.close();
  });

  it("returns 400 when the revised mark is above the subject maximum", async () => {
    const res = await server.request(`/api/board/revaluations/${requestId}`, {
      method: "PATCH",
      jar: principal.jar,
      body: { status: "COMPLETED", revisedMarks: 41 },
    });
    assert.equal(res.status, 400, res.text);
    assert.match(res.json.error, /exceed max/i);
    const saved = await runWithTenant(tenantId, () =>
      prisma.mark.findUnique({ where: { id: mark.id }, select: { marksObtained: true } })
    );
    assert.equal(saved.marksObtained, 28);
    const request = await runWithTenant(tenantId, () =>
      prisma.revaluationRequest.findUnique({ where: { id: requestId }, select: { status: true } })
    );
    assert.equal(request.status, "PENDING");
  });

  it("writes the revised mark and its audit row together", async () => {
    const res = await server.request(`/api/board/revaluations/${requestId}`, {
      method: "PATCH",
      jar: principal.jar,
      body: { status: "COMPLETED", revisedMarks: 36 },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.status, "COMPLETED");
    const saved = await runWithTenant(tenantId, () =>
      prisma.mark.findUnique({ where: { id: mark.id }, select: { marksObtained: true, status: true } })
    );
    assert.equal(saved.marksObtained, 36);
    assert.equal(saved.status, "APPROVED");
    const audits = await runWithTenant(tenantId, () =>
      prisma.markAudit.findMany({
        where: { markId: mark.id },
        select: { oldValue: true, newValue: true, reason: true, studentId: true },
      })
    );
    assert.equal(audits.length, 1);
    assert.equal(audits[0].oldValue, 28);
    assert.equal(audits[0].newValue, 36);
    assert.equal(audits[0].reason, "Revaluation");
    assert.equal(audits[0].studentId, pupil.id);
  });
});
