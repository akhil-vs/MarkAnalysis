import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { hashPassword } from "../lib/password.js";
import { prisma } from "../lib/prisma.js";
import { runWithoutTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("API password reset", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  const tag = `pr${Date.now().toString(36)}`;
  const email = `principal-${tag}@reset.school`;
  const oldPassword = "password123";
  const newPassword = "ResetPass12";
  let server;
  let schoolId;
  let userId;

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1:5173";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
    const passwordHash = await hashPassword(oldPassword);
    const school = await runWithoutTenant(() =>
      prisma.school.create({
        data: {
          slug: tag,
          joinCode: tag.toUpperCase().slice(0, 12),
          name: `Reset school ${tag}`,
          board: "CBSE",
        },
      })
    );
    schoolId = school.id;
    const user = await runWithoutTenant(() =>
      prisma.user.create({
        data: {
          tenantId: schoolId,
          name: "Reset Principal",
          email,
          passwordHash,
          role: "PRINCIPAL",
          status: "ACTIVE",
        },
      })
    );
    userId = user.id;
  });

  after(async () => {
    if (schoolId) {
      await runWithoutTenant(async () => {
        await prisma.emailOutbox.deleteMany({ where: { toEmail: email } });
        await prisma.user.deleteMany({ where: { tenantId: schoolId } });
        await prisma.school.delete({ where: { id: schoolId } });
      });
    }
    if (server) await server.close();
  });

  it("emails a reset link promptly and accepts it once", async () => {
    const started = Date.now();
    const unknown = await server.request("/api/auth/forgot-password", {
      method: "POST",
      body: { email: `missing-${tag}@reset.school` },
    });
    assert.equal(unknown.status, 200);
    assert.match(unknown.json.message, /reset link/i);

    const requested = await server.request("/api/auth/forgot-password", {
      method: "POST",
      body: { email },
    });
    assert.equal(requested.status, 200);
    assert.equal(requested.json.message, unknown.json.message);
    assert.ok(Date.now() - started < 120_000);

    const mail = await runWithoutTenant(() =>
      prisma.emailOutbox.findFirst({
        where: { toEmail: email, kind: "password_reset" },
        orderBy: { createdAt: "desc" },
      })
    );
    assert.ok(mail, "reset email was queued");
    assert.notEqual(mail.status, "PENDING");
    const created = Date.parse(mail.createdAt);
    const finished = Date.parse(mail.sentAt || mail.createdAt);
    assert.ok(finished - created < 120_000);
    const token = new URL(mail.bodyText.match(/https?:\/\/\S+/)[0]).searchParams.get("token");
    assert.ok(token);

    const reset = await server.request("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: newPassword },
    });
    assert.equal(reset.status, 200);

    const reused = await server.request("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: "AnotherPass12" },
    });
    assert.equal(reused.status, 400);

    const oldLogin = await loginAs(server, { email, password: oldPassword });
    assert.equal(oldLogin.status, 401);
    const newLogin = await loginAs(server, { email, password: newPassword });
    assert.equal(newLogin.status, 200);
  });

  it("keeps the scheduled mail flush to once a day", async () => {
    const vercel = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));
    const mailCron = vercel.crons.find((cron) => cron.path === "/api/cron/mail");
    assert.match(mailCron.schedule, /^\d+ \d+ \* \* \*$/);
  });
});
