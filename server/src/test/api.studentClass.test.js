import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithTenant, runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API pupil class ownership", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `sc${Date.now().toString(36)}`;
  let server;
  let principal;
  let tenantId;
  let otherClassId;
  let otherTenantId;
  let ownClass;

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
    ownClass = await runWithTenant(tenantId, () =>
      prisma.classSection.create({ data: { className: `T${tag}`, section: "A", tenantId } })
    );
    const other = await runWithoutTenant(() =>
      prisma.school.findFirst({ where: { id: { not: tenantId } }, select: { id: true } })
    );
    assert.ok(other, "seed needs a second school");
    otherTenantId = other.id;
    const otherClass = await runWithoutTenant(() =>
      prisma.classSection.create({
        data: { className: `T${tag}`, section: "Z", tenantId: otherTenantId },
      })
    );
    otherClassId = otherClass.id;
  });

  after(async () => {
    await runWithoutTenant(async () => {
      await prisma.student.deleteMany({ where: { classSectionId: { in: [ownClass?.id, otherClassId].filter(Boolean) } } });
      await prisma.classSection.deleteMany({ where: { className: { startsWith: `T${tag}` } } });
    });
    if (server) await server.close();
  });

  it("returns 404 when a pupil is added to another school's class", async () => {
    const res = await server.request("/api/students", {
      method: "POST",
      jar: principal.jar,
      body: { name: "Cross School Pupil", rollNo: "99", classSectionId: otherClassId, academicYear: "2025-26" },
    });
    assert.equal(res.status, 404, res.text);
    const rows = await runWithoutTenant(() =>
      prisma.student.findMany({ where: { classSectionId: otherClassId, name: "Cross School Pupil" } })
    );
    assert.equal(rows.length, 0);
  });

  it("returns 404 when a pupil is moved into another school's class", async () => {
    const pupil = await runWithTenant(tenantId, () =>
      prisma.student.create({
        data: {
          name: "Own Pupil",
          rollNo: "01",
          classSectionId: ownClass.id,
          academicYear: "2025-26",
          status: "ACTIVE",
          tenantId,
        },
      })
    );
    const res = await server.request(`/api/students/${pupil.id}`, {
      method: "PATCH",
      jar: principal.jar,
      body: { classSectionId: otherClassId },
    });
    assert.equal(res.status, 404, res.text);
    const after = await runWithTenant(tenantId, () =>
      prisma.student.findUnique({ where: { id: pupil.id }, select: { classSectionId: true } })
    );
    assert.equal(after.classSectionId, ownClass.id);
  });

  it("rejects a pupil row whose class belongs to another school", async () => {
    await assert.rejects(
      () =>
        runWithoutTenant(() =>
          prisma.student.create({
            data: {
              name: "Mismatched Pupil",
              rollNo: "98",
              classSectionId: otherClassId,
              academicYear: "2025-26",
              status: "ACTIVE",
              tenantId,
            },
          })
        ),
      (err) => {
        assert.match(String(err?.message || err), /foreign key|Student_classSectionId_tenantId_fkey|violat/i);
        return true;
      }
    );
  });
});
