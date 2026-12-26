import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithTenant, runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const LAST_YEAR = "2024-25";
const THIS_YEAR = "2025-26";

/** Pupil and staff records must survive year rollover, imports, and staff changes. */
describe("API record integrity", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `ri${Date.now().toString(36)}`;
  let server;
  let principal;
  let tenantId;
  let actorId;
  const inTenant = (fn) => runWithTenant(tenantId, fn);

  async function makeClass(suffix, className = `T${tag}`) {
    return inTenant(() => prisma.classSection.create({ data: { className, section: suffix, tenantId } }));
  }

  async function makePupil(cls, over = {}) {
    return inTenant(() =>
      prisma.student.create({
        data: {
          name: "Aarav Fernandes",
          rollNo: "01",
          classSectionId: cls.id,
          academicYear: LAST_YEAR,
          status: "ACTIVE",
          tenantId,
          ...over,
        },
        omit: { photoBytes: true },
      })
    );
  }

  const findPupil = (id) =>
    inTenant(() => prisma.student.findUnique({ where: { id }, omit: { photoBytes: true } }));
  const pupilsIn = (cls) =>
    inTenant(() =>
      prisma.student.findMany({
        where: { classSectionId: cls.id },
        orderBy: [{ academicYear: "asc" }, { rollNo: "asc" }],
        omit: { photoBytes: true },
      })
    );

  function importFile(cls, rows, fields = {}) {
    const body = new FormData();
    const lines = ["Class,Section,Roll No,Name,Admission No", ...rows.map((r) => `${cls.className},${cls.section},${r}`)];
    body.append("file", new Blob([lines.join("\n")], { type: "text/csv" }), "students.csv");
    for (const [key, value] of Object.entries(fields)) body.append(key, value);
    return server.request("/api/students/upload", { method: "POST", jar: principal.jar, body });
  }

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
  });

  after(async () => {
    await runWithoutTenant(async () => {
      await prisma.exam.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.subject.deleteMany({ where: { className: { startsWith: `T${tag}` } } });
      await prisma.classSection.deleteMany({ where: { className: { startsWith: `T${tag}` } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
    });
    if (server) await server.close();
  });

  describe("student import", () => {
    it("adds a new pupil beside a promoted one who had the same roll", async () => {
      const cls = await makeClass("A");
      const old = await makePupil(cls, { status: "PROMOTED", guardianPhone: "111" });

      const preview = await importFile(cls, ["01,Zara Newpupil,"], { commit: "false" });
      assert.equal(preview.status, 200, preview.text);
      assert.equal(preview.json.createCount, 1);
      assert.equal(preview.json.updateCount, 0);

      const done = await importFile(cls, ["01,Zara Newpupil,"], { commit: "true" });
      assert.equal(done.status, 200, done.text);
      assert.equal(done.json.created, 1);

      const kept = await findPupil(old.id);
      assert.equal(kept.name, "Aarav Fernandes");
      assert.equal(kept.guardianPhone, "111");
      const rows = await pupilsIn(cls);
      assert.deepEqual(
        rows.map((r) => [r.name, r.academicYear, r.status]),
        [
          ["Aarav Fernandes", LAST_YEAR, "PROMOTED"],
          ["Zara Newpupil", THIS_YEAR, "ACTIVE"],
        ]
      );
    });

    it("needs confirmation before changing the name on an active record", async () => {
      const cls = await makeClass("B");
      const pupil = await makePupil(cls, { academicYear: THIS_YEAR, guardianPhone: "222" });

      const preview = await importFile(cls, ["01,Arav Fernandes,"], { commit: "false" });
      assert.equal(preview.json.renames.length, 1);
      assert.equal(preview.json.renames[0].from, "Aarav Fernandes");

      const refused = await importFile(cls, ["01,Arav Fernandes,"], { commit: "true" });
      assert.equal(refused.status, 409);
      assert.equal(refused.json.code, "RENAMES_NEED_CONFIRMATION");
      assert.equal((await findPupil(pupil.id)).name, "Aarav Fernandes");

      const confirmed = await importFile(cls, ["01,Arav Fernandes,"], { commit: "true", confirmRenames: "true" });
      assert.equal(confirmed.status, 200, confirmed.text);
      const after = await findPupil(pupil.id);
      assert.equal(after.name, "Arav Fernandes");
      assert.equal(after.guardianPhone, "222", "blank cells keep existing details");
    });

    it("refuses to replace an active pupil from an earlier year", async () => {
      const cls = await makeClass("C");
      const pupil = await makePupil(cls);
      const res = await importFile(cls, ["01,Zara Newpupil,"], { commit: "true", confirmRenames: "true" });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.created + res.json.updated, 0);
      assert.match(res.json.errors[0].error, /still held by Aarav Fernandes/);
      assert.equal((await findPupil(pupil.id)).name, "Aarav Fernandes");
    });

    it("keeps one active pupil per roll when adding by hand", async () => {
      const cls = await makeClass("D");
      await makePupil(cls);
      const res = await server.request("/api/students", {
        method: "POST",
        jar: principal.jar,
        body: { name: "Zara Newpupil", rollNo: "01", classSectionId: cls.id, academicYear: THIS_YEAR },
      });
      assert.equal(res.status, 409);
      assert.match(res.json.error, /Aarav Fernandes/);
    });
  });

  describe("staff who leave", () => {
    async function addStaff(suffix, role = "EXAM_COORDINATOR") {
      const res = await server.request("/api/users", {
        method: "POST",
        jar: principal.jar,
        body: { name: `Leaver ${suffix}`, email: `${tag}-${suffix}@school.edu`, password: "password123", role },
      });
      assert.equal(res.status, 201, res.text);
      return res.json;
    }

    it("keeps answer scripts, portal links, and audit names after removal", async () => {
      const staff = await addStaff("coord");
      const cls = await makeClass("S");
      const pupil = await makePupil(cls, { academicYear: THIS_YEAR });
      const kept = await inTenant(async () => {
        const subject = await prisma.subject.create({
          data: { name: "Physics", className: cls.className, maxMarks: 100, tenantId },
        });
        const exam = await prisma.exam.create({
          data: { name: `${tag} scripts`, type: "UNIT_TEST", term: "Term 1", academicYear: THIS_YEAR, date: new Date(), tenantId },
        });
        const window = await prisma.answerScriptWindow.create({
          data: {
            tenantId,
            examId: exam.id,
            tokenHash: `${tag}-window`,
            opensAt: new Date(),
            closesAt: new Date(Date.now() + 3_600_000),
            createdById: staff.id,
          },
        });
        const paper = await prisma.answerScriptPaper.create({
          data: { tenantId, windowId: window.id, examId: exam.id, subjectId: subject.id },
        });
        const script = await prisma.answerScript.create({
          data: { tenantId, paperId: paper.id, examId: exam.id, studentId: pupil.id, subjectId: subject.id },
        });
        const link = await prisma.portalAccessLink.create({
          data: { tenantId, tokenHash: `${tag}-link`, studentIds: [pupil.id], createdById: staff.id },
        });
        const audit = await prisma.activityAudit.create({
          data: { tenantId, actorId: staff.id, action: "EXAM_CREATED", summary: `${tag} audit` },
        });
        return { window, script, link, audit };
      });

      const removed = await server.request(`/api/users/${staff.id}`, { method: "DELETE", jar: principal.jar });
      assert.equal(removed.status, 200, removed.text);
      assert.equal(removed.json.deactivated, true);

      await inTenant(async () => {
        assert.ok(await prisma.answerScriptWindow.findUnique({ where: { id: kept.window.id } }));
        assert.ok(await prisma.answerScript.findUnique({ where: { id: kept.script.id } }));
        assert.ok(await prisma.portalAccessLink.findUnique({ where: { id: kept.link.id } }));
        const audit = await prisma.activityAudit.findUnique({ where: { id: kept.audit.id } });
        assert.equal(audit.actorId, staff.id);
        await assert.rejects(prisma.user.delete({ where: { id: staff.id } }), "the database refuses it too");
      });

      const login = await loginAs(server, { email: staff.email });
      assert.equal(login.status, 403, login.text);

      const listed = await server.request(`/api/users?q=${tag}-coord`, { jar: principal.jar });
      assert.equal((listed.json.items || listed.json).length, 0);
      const former = await server.request(`/api/users?q=${tag}-coord&status=DEACTIVATED`, { jar: principal.jar });
      assert.equal((former.json.items || former.json).length, 1);

      const back = await server.request(`/api/users/${staff.id}`, {
        method: "PATCH",
        jar: principal.jar,
        body: { status: "ACTIVE" },
      });
      assert.equal(back.status, 200, back.text);
      assert.equal((await loginAs(server, { email: staff.email })).status, 200);
      await inTenant(async () => {
        await prisma.activityAudit.deleteMany({ where: { actorId: staff.id } });
        await prisma.portalAccessLink.delete({ where: { id: kept.link.id } });
      });
    });

    it("signs out a deactivated member of staff straight away", async () => {
      const staff = await addStaff("live");
      const session = await loginAs(server, { email: staff.email });
      assert.equal(session.status, 200, session.text);
      await server.request(`/api/users/${staff.id}`, { method: "DELETE", jar: principal.jar });
      assert.equal((await server.request("/api/auth/me", { jar: session.jar })).status, 401);
      const refresh = await server.request("/api/auth/refresh", { method: "POST", jar: session.jar });
      assert.equal(refresh.status, 401);
    });
  });

  describe("promotion", () => {
    const NEXT_YEAR = "2026-27";
    const promote = (from, to, pupils, toYear = NEXT_YEAR) =>
      server.request("/api/students/promote", {
        method: "POST",
        jar: principal.jar,
        body: {
          fromClassSectionId: from.id,
          toClassSectionId: to.id,
          toYear,
          students: pupils.map((p) => ({ studentId: p.id, rollNo: p.newRoll || p.rollNo })),
        },
      });
    const year = { academicYear: THIS_YEAR };

    let savedYears;
    const setYears = async (academicYears) => {
      const res = await server.request("/api/school", { method: "PATCH", jar: principal.jar, body: { academicYears } });
      assert.equal(res.status, 200, res.text);
    };

    before(async () => {
      const school = await runWithoutTenant(() => prisma.school.findUnique({ where: { id: tenantId } }));
      savedYears = school.academicYears;
      await setYears([NEXT_YEAR, THIS_YEAR, LAST_YEAR]);
    });
    after(() => setYears(savedYears));

    it("moves nobody when one roll is taken, and names every clash", async () => {
      const seven = await makeClass("P7");
      const eight = await makeClass("P8");
      const pupils = [];
      for (const rollNo of ["01", "02", "03"]) pupils.push(await makePupil(seven, { ...year, rollNo }));
      await makePupil(eight, { ...year, rollNo: "02", name: "Still Here" });
      await makePupil(eight, { ...year, rollNo: "03", name: "Also Here" });

      const res = await promote(seven, eight, pupils);
      assert.equal(res.status, 409, res.text);
      assert.equal(res.json.problems.length, 2);
      assert.match(res.json.error, /No students were promoted.*Still Here.*Also Here/);
      assert.ok((await pupilsIn(seven)).every((p) => p.status === "ACTIVE"));
      assert.equal((await pupilsIn(eight)).length, 2);
    });

    it("lets a class move up once the class above has moved out", async () => {
      const seven = await makeClass("Q7");
      const eight = await makeClass("Q8");
      const nine = await makeClass("Q9");
      const older = await makePupil(eight, year);
      const younger = await makePupil(seven, {
        ...year,
        guardianEmail: "parent@example.com",
        photoBytes: Buffer.from("not really a photo"),
        photoMimeType: "image/png",
      });
      assert.equal((await promote(eight, nine, [older])).status, 201);
      const res = await promote(seven, eight, [younger]);
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.promoted, 1);

      const [moved] = (await pupilsIn(eight)).filter((p) => p.academicYear === NEXT_YEAR);
      assert.equal(moved.promotedFromId, younger.id);
      assert.equal(moved.guardianEmail, "parent@example.com");
      const photo = await inTenant(() =>
        prisma.student.findUnique({ where: { id: moved.id }, select: { photoBytes: true } })
      );
      assert.equal(Buffer.from(photo.photoBytes).toString(), "not really a photo");
      assert.equal((await findPupil(younger.id)).status, "PROMOTED");
    });

    it("refuses to promote a pupil into the year they are already in", async () => {
      const seven = await makeClass("R7");
      const eight = await makeClass("R8");
      const pupil = await makePupil(seven, year);
      const res = await promote(seven, eight, [pupil], THIS_YEAR);
      assert.equal(res.status, 409, res.text);
      assert.equal((await findPupil(pupil.id)).status, "ACTIVE");
    });

    it("promotes each pupil once when the button is pressed twice", async () => {
      const seven = await makeClass("U7");
      const eight = await makeClass("U8");
      const pupils = [await makePupil(seven, year), await makePupil(seven, { ...year, rollNo: "02" })];
      const results = await Promise.all([promote(seven, eight, pupils), promote(seven, eight, pupils)]);
      assert.equal(results.filter((r) => r.status === 201).length, 1, results.map((r) => r.text).join("\n"));
      assert.equal((await pupilsIn(eight)).length, 2);
    });
  });
});
