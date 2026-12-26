import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { hashPassword } from "../lib/password.js";
import { prisma } from "../lib/prisma.js";
import { runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API password attempts and school suspension", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `sg${Date.now().toString(36)}`;
  let server;
  let schoolId;
  let email;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
    email = `principal-${tag}@session.school`;
    const passwordHash = await hashPassword("password123");
    const school = await runWithoutTenant(() =>
      prisma.school.create({
        data: {
          slug: tag,
          joinCode: tag.toUpperCase().slice(0, 12),
          name: `Session school ${tag}`,
          board: "CBSE",
        },
      })
    );
    schoolId = school.id;
    await runWithoutTenant(() =>
      prisma.user.create({
        data: {
          tenantId: schoolId,
          name: "Session Principal",
          email,
          schoolId: `SG-${tag}`,
          passwordHash,
          role: "PRINCIPAL",
          status: "ACTIVE",
        },
      })
    );
  });

  after(async () => {
    if (schoolId) {
      await runWithoutTenant(async () => {
        await prisma.user.deleteMany({ where: { tenantId: schoolId } });
        await prisma.school.delete({ where: { id: schoolId } });
      });
    }
    if (server) await server.close();
  });

  it("limits password-change attempts for one signed-in user", async () => {
    const session = await loginAs(server, { email });
    assert.equal(session.status, 200, session.text);
    let last;
    for (let i = 0; i < 11; i++) {
      last = await server.request("/api/auth/change-password", {
        method: "POST",
        jar: session.jar,
        body: { currentPassword: "wrong-password", newPassword: "changed-pass-99" },
      });
    }
    assert.equal(last.status, 429, last.text);
    assert.equal(last.json?.code, "RATE_LIMITED");
  });

  it("blocks the next request after the school is suspended", async () => {
    const session = await loginAs(server, { email });
    assert.equal(session.status, 200, session.text);
    const before = await server.request("/api/auth/me", { jar: session.jar });
    assert.equal(before.status, 200, before.text);

    await runWithoutTenant(() =>
      prisma.school.update({ where: { id: schoolId }, data: { status: "SUSPENDED" } })
    );
    const blocked = await server.request("/api/auth/me", { jar: session.jar });
    assert.equal(blocked.status, 403, blocked.text);
    assert.match(blocked.json?.error || "", /suspended/i);

    await runWithoutTenant(() =>
      prisma.school.update({ where: { id: schoolId }, data: { status: "ACTIVE" } })
    );
    const restored = await server.request("/api/auth/me", { jar: session.jar });
    assert.equal(restored.status, 200, restored.text);
  });
});
