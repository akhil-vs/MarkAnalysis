import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { CookieJar, loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API session probe", () => {
  let server = null;

  before(async () => {
    if (!hasDb) return;
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
  });

  after(async () => {
    if (server) await server.close();
  });

  it("answers a signed-out visit without 401", async (t) => {
    if (!hasDb) return t.skip("DATABASE_URL not set");
    const res = await server.request("/api/auth/session", { jar: new CookieJar() });
    assert.equal(res.status, 200);
    assert.equal(res.json.user, null);
    assert.equal(res.json.canRefresh, false);
    const me = await server.request("/api/auth/me", { jar: new CookieJar() });
    assert.equal(me.status, 401);
  });

  it("returns the signed-in staff session", async (t) => {
    if (!hasDb) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "principal@school.edu" });
    const res = await server.request("/api/auth/session", { jar: login.jar });
    assert.equal(res.status, 200);
    assert.equal(res.json.user?.role, "PRINCIPAL");
    assert.equal(res.json.canRefresh, true);
  });
});
