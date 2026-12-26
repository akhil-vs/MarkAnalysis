import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API question-paper reading opt-in", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let server;
  let principal;
  let tenantId;
  let previous;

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
    previous = await runWithTenant(tenantId, () =>
      prisma.school.findUnique({ where: { id: tenantId }, select: { privacySettings: true } })
    );
    await server.request("/api/school/privacy", {
      method: "PATCH",
      jar: principal.jar,
      body: { questionPaperAi: false },
    });
  });

  after(async () => {
    if (tenantId) {
      await runWithTenant(tenantId, () =>
        prisma.school.update({
          where: { id: tenantId },
          data: { privacySettings: previous?.privacySettings ?? null },
        })
      );
    }
    if (server) await server.close();
  });

  it("refuses to read a question paper until the school turns it on", async () => {
    const school = await server.request("/api/school", { jar: principal.jar });
    assert.equal(school.status, 200, school.text);
    assert.equal(school.json.privacy.questionPaperAi, false);

    const res = await server.request("/api/answer-scripts/papers/missing-subject/read", {
      method: "POST",
      jar: principal.jar,
      body: { examId: "missing-exam" },
    });
    assert.equal(res.status, 403, res.text);
    assert.match(res.json.error, /has not turned on question-paper reading/);
  });

  it("lets the principal turn question-paper reading on", async () => {
    const saved = await server.request("/api/school/privacy", {
      method: "PATCH",
      jar: principal.jar,
      body: { questionPaperAi: true },
    });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.privacy.questionPaperAi, true);
  });
});
