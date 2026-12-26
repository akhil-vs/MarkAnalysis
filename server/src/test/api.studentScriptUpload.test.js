import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 86_400_000;

describe("Platform admin student exam paper upload", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let server;
  let admin;
  let school;
  let principal;
  let exam;
  let token;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;

    server = await startTestServer();
    admin = await loginAs(server, { email: "admin@platform.edu" });
    assert.equal(admin.status, 200, admin.text);

    const stamp = Date.now().toString(36);
    const email = `upload-${stamp}@example.edu`;
    const created = await server.request("/api/platform/schools", {
      method: "POST",
      jar: admin.jar,
      body: {
        name: "Upload Option School",
        slug: `upload-option-${stamp}`,
        board: "CBSE",
        principalName: "Upload Principal",
        principalEmail: email,
        principalPassword: "UploadPass1",
      },
    });
    assert.equal(created.status, 201, created.text);
    school = created.json;
    assert.equal(school.studentScriptUpload, true);

    await runWithTenant(school.id, async () => {
      const user = await prisma.user.findFirst({ where: { email } });
      await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
    });
    principal = await loginAs(server, { email, password: "UploadPass1" });
    assert.equal(principal.status, 200, principal.text);

    const className = "9";
    await runWithTenant(school.id, async () => {
      const section = await prisma.classSection.create({
        data: { tenantId: school.id, className, section: "A" },
      });
      const physics = await prisma.subject.create({
        data: { tenantId: school.id, name: "Physics", className, maxMarks: 100 },
      });
      const chemistry = await prisma.subject.create({
        data: { tenantId: school.id, name: "Chemistry", className, maxMarks: 100 },
      });
      await prisma.student.create({
        data: {
          tenantId: school.id,
          name: "Upload Pupil",
          rollNo: "1",
          classSectionId: section.id,
          academicYear: "2025-26",
          status: "ACTIVE",
          admissionNo: `UP-${stamp}`,
        },
      });
      const made = await prisma.exam.create({
        data: {
          tenantId: school.id,
          name: `Upload exam ${stamp}`,
          type: "UNIT_TEST",
          term: "Term 1",
          academicYear: "2025-26",
          date: new Date(),
          includedClassNames: [className],
        },
      });
      exam = made;
      for (const [subject, days] of [
        [physics, -2],
        [chemistry, 3],
      ]) {
        await prisma.examPaperSchedule.create({
          data: {
            tenantId: school.id,
            examId: made.id,
            subjectId: subject.id,
            className,
            paperDate: new Date(Date.now() + days * DAY),
          },
        });
      }
    });
  });

  after(async () => {
    if (school?.id && admin?.jar) {
      await server.request(`/api/platform/schools/${school.id}/data/delete`, {
        method: "POST",
        jar: admin.jar,
        body: {
          complete: true,
          deleteSchool: true,
          confirmSlug: school.slug,
          confirmName: school.name,
        },
      });
    }
    if (server) await server.close();
  });

  it("lets the platform admin remove and restore student upload", async () => {
    const shared = await server.request("/api/answer-scripts/windows", {
      method: "POST",
      jar: principal.jar,
      body: { examId: exam.id },
    });
    assert.equal(shared.status, 201, shared.text);
    token = shared.json.window.token;
    assert.ok(token);

    const open = await server.request("/api/script-portal/meta", { method: "POST", body: { token } });
    assert.equal(open.status, 200, open.text);

    const off = await server.request(`/api/platform/schools/${school.id}`, {
      method: "PATCH",
      jar: admin.jar,
      body: { studentScriptUpload: false },
    });
    assert.equal(off.status, 200, off.text);
    assert.equal(off.json.studentScriptUpload, false);

    const blockedMeta = await server.request("/api/script-portal/meta", { method: "POST", body: { token } });
    assert.equal(blockedMeta.status, 403, blockedMeta.text);
    assert.match(blockedMeta.json.error, /turned off/);

    const blockedShare = await server.request("/api/answer-scripts/windows", {
      method: "POST",
      jar: principal.jar,
      body: { examId: exam.id },
    });
    assert.equal(blockedShare.status, 403, blockedShare.text);

    const overview = await server.request(`/api/answer-scripts?examId=${exam.id}`, { jar: principal.jar });
    assert.equal(overview.status, 200, overview.text);
    assert.equal(overview.json.studentUploadEnabled, false);

    const principalSave = await server.request("/api/school", {
      method: "PATCH",
      jar: principal.jar,
      body: { optionalModules: { cpd: false } },
    });
    assert.equal(principalSave.status, 200, principalSave.text);
    const stillOff = await server.request(`/api/platform/schools/${school.id}`, { jar: admin.jar });
    assert.equal(stillOff.json.studentScriptUpload, false);

    const principalToggle = await server.request(`/api/platform/schools/${school.id}`, {
      method: "PATCH",
      jar: principal.jar,
      body: { studentScriptUpload: true },
    });
    assert.equal(principalToggle.status, 403);

    const on = await server.request(`/api/platform/schools/${school.id}`, {
      method: "PATCH",
      jar: admin.jar,
      body: { studentScriptUpload: true },
    });
    assert.equal(on.status, 200, on.text);
    assert.equal(on.json.studentScriptUpload, true);
    const restored = await server.request("/api/script-portal/meta", { method: "POST", body: { token } });
    assert.equal(restored.status, 200, restored.text);
  });
});
