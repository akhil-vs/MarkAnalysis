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
});
