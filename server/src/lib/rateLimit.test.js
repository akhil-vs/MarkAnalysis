import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  attemptLimit,
  authAttemptKey,
  rateLimit,
  rateLimitOnStoreError,
  _resetRateLimitMemoryForTests,
} from "./rateLimit.js";

function mockReq(overrides = {}) {
  return {
    ip: "1.2.3.4",
    headers: {},
    body: {},
    ...overrides,
  };
}

function mockRes() {
  const headers = {};
  return {
    headers,
    statusCode: 200,
    body: null,
    setHeader(k, v) {
      headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe("rateLimit", () => {
  beforeEach(() => {
    process.env.RATE_LIMIT_STORE = "memory";
    _resetRateLimitMemoryForTests();
  });

  it("allows requests under the max", async () => {
    const limit = rateLimit({ name: "sample", windowMs: 60_000, max: 3, keyFn: () => "a" });
    for (let i = 0; i < 3; i++) {
      const res = mockRes();
      let nextCalled = false;
      await limit(mockReq(), res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(res.statusCode, 200);
    }
  });

  it("counts each limit apart, even for the same person", async () => {
    const writes = rateLimit({ name: "writes", max: 1 });
    const exports = rateLimit({ name: "exports", max: 1 });
    const status = async (limit, req) => {
      const res = mockRes();
      await limit(req, res, () => {});
      return res.statusCode;
    };
    const req = mockReq({ user: { userId: "u1" } });
    assert.equal(await status(writes, req), 200);
    assert.equal(await status(writes, req), 429);
    assert.equal(await status(exports, req), 200);
    assert.throws(() => rateLimit({ max: 1 }), /name/);
  });

  it("counts signed-in colleagues on one address apart", async () => {
    const limit = rateLimit({ name: "writes", max: 1 });
    for (const user of [{ userId: "u1" }, { userId: "u2" }, undefined]) {
      const res = mockRes();
      await limit(mockReq({ user }), res, () => {});
      assert.equal(res.statusCode, 200);
    }
  });

  it("blocks after max attempts", async () => {
    const limit = rateLimit({ name: "sample", windowMs: 60_000, max: 2, keyFn: () => "b" });
    await limit(mockReq(), mockRes(), () => {});
    await limit(mockReq(), mockRes(), () => {});
    const res = mockRes();
    let nextCalled = false;
    await limit(mockReq(), res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.code, "RATE_LIMITED");
  });
});

describe("rateLimitOnStoreError", () => {
  it("closes in production and stays open for tests", () => {
    assert.equal(rateLimitOnStoreError({ NODE_ENV: "production" }), "closed");
    assert.equal(rateLimitOnStoreError({ VERCEL: "1" }), "closed");
    assert.equal(rateLimitOnStoreError({ NODE_ENV: "production", RATE_LIMIT_FAIL_OPEN: "true" }), "memory");
    assert.equal(rateLimitOnStoreError({ NODE_ENV: "test" }), "memory");
  });
});

describe("authAttemptKey", () => {
  it("combines ip and identity", () => {
    assert.equal(
      authAttemptKey(mockReq({ body: { email: "A@School.Edu" } })),
      "1.2.3.4|a@school.edu"
    );
  });
});

describe("attemptLimit", () => {
  const limit = attemptLimit({ name: "test", max: 2 });

  it("refuses once the wrong guesses are used up, per id", async () => {
    assert.equal(await limit.take("a"), true);
    assert.equal(await limit.take("a"), true);
    assert.equal(await limit.take("a"), false);
    assert.equal(await limit.take("b"), true);
  });

  it("gives back a right guess", async () => {
    for (let i = 0; i < 5; i += 1) {
      assert.equal(await limit.take("c"), true);
      await limit.refund("c");
    }
  });

  it("starts again after a success clears it", async () => {
    await limit.take("d");
    await limit.take("d");
    await limit.clear("d");
    assert.equal(await limit.take("d"), true);
  });
});
