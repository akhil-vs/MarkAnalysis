import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { runWithoutTenant } from "../lib/tenant.js";
import { startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const ALERT = "ops-alerts@example.com";

describe("API request ids and error alerts", { skip: hasDb ? false : "DATABASE_URL not set" }, () => {
  let server;
  let previousAlert;
  const createdIds = [];

  before(async () => {
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    previousAlert = process.env.ALERT_EMAIL;
    process.env.ALERT_EMAIL = ALERT;
    server = await startTestServer();
  });

  after(async () => {
    if (previousAlert === undefined) delete process.env.ALERT_EMAIL;
    else process.env.ALERT_EMAIL = previousAlert;
    if (createdIds.length) {
      await runWithoutTenant(() => prisma.emailOutbox.deleteMany({ where: { id: { in: createdIds } } }));
    }
    if (server) await server.close();
  });

  it("returns a request id and queues the browser error for the alert address", async () => {
    const health = await server.request("/api/health");
    assert.equal(health.status, 200, health.text);
    assert.match(health.headers.get("x-request-id") || "", /^[A-Za-z0-9._-]{8,64}$/);

    const reported = await server.request("/api/client-errors", {
      method: "POST",
      body: { message: "Marks page crashed", path: "/marks", stack: "Error: Marks page crashed" },
    });
    assert.equal(reported.status, 202, reported.text);
    const requestId = reported.json?.requestId;
    assert.equal(requestId, reported.headers.get("x-request-id"));

    const row = await runWithoutTenant(() =>
      prisma.emailOutbox.findFirst({
        where: { kind: "incident_alert", toEmail: ALERT, subject: `TermLens error ${requestId}` },
        orderBy: { createdAt: "desc" },
      })
    );
    assert.ok(row, "alert mail was not queued");
    createdIds.push(row.id);
    assert.match(row.bodyText, new RegExp(requestId));
    assert.match(row.bodyText, /Marks page crashed/);
  });
});
