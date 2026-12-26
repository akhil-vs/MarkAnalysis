import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import "dotenv/config";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../lib/authCookies.js";
import { CookieJar, loginAs, startTestServer } from "./httpHarness.js";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("API auth (real database)", () => {
  /** @type {Awaited<ReturnType<typeof startTestServer>> | null} */
  let server = null;

  before(async () => {
    if (!hasDb) return;
    process.env.JWT_SECRET ||= "api-test-secret";
    process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
    // Keep cookies usable over plain HTTP in tests.
    process.env.COOKIE_SECURE = "false";
    process.env.RATE_LIMIT_STORE = "memory";
    delete process.env.VERCEL;
    server = await startTestServer();
  });

  after(async () => {
    if (server) await server.close();
  });

  it("requires a seeded DATABASE_URL", (t) => {
    if (!hasDb) t.skip("DATABASE_URL not set");
  });

  it("GET /api/health returns ok without auth", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const res = await server.request("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.json?.ok, true);
    assert.equal(res.json?.service, "termlens-api");
  });

  it("GET /api/health?deep=1 pings the database", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const res = await server.request("/api/health?deep=1");
    assert.equal(res.status, 200);
    assert.equal(res.json?.ok, true);
    assert.equal(res.json?.db?.ok, true);
  });

  it("rejects login with wrong password", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const res = await loginAs(server, {
      email: "principal@school.edu",
      password: "wrong-password",
    });
    assert.equal(res.status, 401);
    assert.match(res.json?.error || "", /invalid/i);
    assert.equal(res.jar.has(ACCESS_COOKIE), false);
  });

  it("logs in, sets httpOnly cookies, and serves /api/auth/me", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "principal@school.edu" });
    assert.equal(login.status, 200, login.text);
    assert.equal(login.json?.user?.email, "principal@school.edu");
    assert.equal(login.json?.user?.role, "PRINCIPAL");
    assert.ok(Array.isArray(login.json?.assignments), "login should include assignments");
    assert.ok(Array.isArray(login.json?.classTeacherOf), "login should include classTeacherOf");
    // dashboardPath always set so the SPA can prefetch; embed is best-effort under budget.
    assert.equal(login.json?.dashboardPath, "/api/analytics/school?include=summary");
    if (login.json?.dashboard) {
      assert.equal(typeof login.json.dashboard, "object");
      assert.ok(login.json.dashboard.exam || login.json.dashboard.empty != null);
    }
    assert.ok(login.jar.has(ACCESS_COOKIE), "sma_access cookie missing");
    assert.ok(login.jar.has(REFRESH_COOKIE), "sma_refresh cookie missing");

    const me = await server.request("/api/auth/me", { jar: login.jar });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.json?.user?.email, "principal@school.edu");
    assert.ok(Array.isArray(me.json?.assignments));
  });

  it("rotates refresh cookies on /api/auth/refresh", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "anita.sharma@school.edu" });
    assert.equal(login.status, 200, login.text);
    const beforeRefresh = login.jar.header();

    const refreshed = await server.request("/api/auth/refresh", {
      method: "POST",
      jar: login.jar,
    });
    assert.equal(refreshed.status, 200, refreshed.text);
    assert.equal(refreshed.json?.user?.email, "anita.sharma@school.edu");
    assert.ok(login.jar.has(ACCESS_COOKIE));
    assert.ok(login.jar.has(REFRESH_COOKIE));
    // Opaque refresh token should rotate.
    assert.notEqual(login.jar.header(), beforeRefresh);

    const me = await server.request("/api/auth/me", { jar: login.jar });
    assert.equal(me.status, 200);
  });

  it("keeps a whole school signed in when many sessions refresh from one address", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "anita.sharma@school.edu" });
    for (let i = 0; i < 25; i += 1) {
      const res = await server.request("/api/auth/refresh", { method: "POST", jar: login.jar });
      assert.equal(res.status, 200, `refresh ${i + 1}: ${res.text}`);
    }
  });

  it("does not sign a browser out when two tabs refresh together", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "anita.sharma@school.edu" });
    const otherTab = new CookieJar();
    otherTab.cookies = new Map(login.jar.cookies);
    const results = await Promise.all(
      [login.jar, otherTab].map((jar) => server.request("/api/auth/refresh", { method: "POST", jar }))
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const late = results.find((r) => r.status === 409);
    assert.equal(late.headers.getSetCookie().length, 0, "the newer cookies must survive");
  });

  describe("guessing limits", () => {
    const wrongPassword = (email) =>
      server.request("/api/auth/login", { method: "POST", body: { email, password: "wrong-password" } });

    it("stops MFA guessing at the sixth wrong code, whatever else is sent", async (t) => {
      if (!server) return t.skip("DATABASE_URL not set");
      const jwt = (await import("jsonwebtoken")).default;
      const { prisma } = await import("../lib/prisma.js");
      const { runWithoutTenant } = await import("../lib/tenant.js");
      const { generateTotpSecret } = await import("../lib/totp.js");
      const { encryptSecret } = await import("../lib/secretCrypto.js");
      const where = { email: "meera.iyer@school.edu" };
      const setMfa = (data) => runWithoutTenant(() => prisma.user.update({ where, data }));
      const user = await setMfa({ mfaEnabled: true, mfaSecret: encryptSecret(generateTotpSecret()) });
      try {
        const statuses = [];
        for (let i = 0; i < 7; i += 1) {
          const mfaToken = jwt.sign({ purpose: "mfa", userId: user.id }, process.env.JWT_SECRET, { expiresIn: "5m" });
          const res = await server.request("/api/auth/mfa/verify", {
            method: "POST",
            body: { mfaToken, code: "000000", email: `ignored-${i}@example.com` },
          });
          statuses.push(res.status);
        }
        assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429, 429]);
      } finally {
        await setMfa({ mfaEnabled: false, mfaSecret: null });
      }
    });

    it("limits wrong passwords spread over many accounts from one address", async (t) => {
      if (!server) return t.skip("DATABASE_URL not set");
      const { _resetRateLimitMemoryForTests } = await import("../lib/rateLimit.js");
      _resetRateLimitMemoryForTests();
      const results = [];
      for (let i = 0; i < 65; i += 1) results.push((await wrongPassword(`nobody-${i}@school.edu`)).status);
      assert.equal(results.indexOf(429), 60);
      _resetRateLimitMemoryForTests();
      for (let i = 0; i < 15; i += 1) {
        const ok = await loginAs(server, { email: "anita.sharma@school.edu" });
        assert.equal(ok.status, 200, ok.text);
      }
      assert.equal((await wrongPassword("nobody@school.edu")).status, 401);
    });
  });

  it("logout clears cookies and blocks /me", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const login = await loginAs(server, { email: "coordinator@school.edu" });
    assert.equal(login.status, 200, login.text);

    const out = await server.request("/api/auth/logout", {
      method: "POST",
      jar: login.jar,
    });
    assert.equal(out.status, 200);
    assert.equal(login.jar.has(ACCESS_COOKIE), false);
    assert.equal(login.jar.has(REFRESH_COOKIE), false);

    const me = await server.request("/api/auth/me", { jar: login.jar });
    assert.equal(me.status, 401);
  });

  it("rejects /api/auth/me without cookies", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const res = await server.request("/api/auth/me", { jar: new CookieJar() });
    assert.equal(res.status, 401);
  });

  it("rejects portal and MFA JWTs on staff routes", async (t) => {
    if (!server) return t.skip("DATABASE_URL not set");
    const jwt = (await import("jsonwebtoken")).default;
    const secret = process.env.JWT_SECRET;
    const portal = jwt.sign(
      { kind: "portal", linkId: "link1", tenantId: "tenant1", studentIds: ["s1"] },
      secret,
      { expiresIn: "1h" }
    );
    const mfa = jwt.sign({ purpose: "mfa", userId: "user1" }, secret, { expiresIn: "5m" });

    const portalRes = await server.request("/api/students", {
      headers: { Authorization: `Bearer ${portal}` },
      jar: new CookieJar(),
    });
    assert.equal(portalRes.status, 401);

    const mfaRes = await server.request("/api/marks?classSectionId=x&examId=y", {
      headers: { Authorization: `Bearer ${mfa}` },
      jar: new CookieJar(),
    });
    assert.equal(mfaRes.status, 401);
  });
});
