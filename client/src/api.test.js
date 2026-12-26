import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.sessionStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};
const { api, hasSessionHint, setSessionHint } = await import("./api.js");

/** Answers each path with its queued statuses, repeating the last one. */
function fakeServer(plan) {
  const calls = [];
  globalThis.fetch = async (path) => {
    calls.push(path);
    const queue = plan[path];
    const status = queue.length > 1 ? queue.shift() : queue[0];
    if (status === "offline") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: `HTTP ${status}` }), { status });
  };
  return calls;
}

describe("an expired access cookie", () => {
  let visited;
  beforeEach(() => {
    visited = [];
    globalThis.window = {
      location: { pathname: "/marks", search: "?examId=e1", assign: (url) => visited.push(url) },
    };
    setSessionHint(true);
  });
  afterEach(() => {
    delete globalThis.window;
  });

  it("is renewed without the caller noticing", async () => {
    fakeServer({ "/api/marks": [401, 200], "/api/auth/refresh": [200] });
    assert.deepEqual(await api("/api/marks", { method: "PUT", body: {} }), { ok: true });
    assert.deepEqual(visited, []);
  });

  it("uses the cookies another tab just renewed", async () => {
    fakeServer({ "/api/marks": [401, 200], "/api/auth/refresh": [409] });
    assert.deepEqual(await api("/api/marks", { method: "PUT", body: {} }), { ok: true });
    assert.deepEqual(visited, []);
  });

  for (const status of [429, 503, "offline"]) {
    it(`keeps the page open when renewal answers ${status}`, async () => {
      fakeServer({ "/api/marks": [401], "/api/auth/refresh": [status] });
      await assert.rejects(api("/api/marks", { method: "PUT", body: {} }), (err) => {
        assert.equal(err.code, "SESSION_CHECK_FAILED");
        assert.notEqual(err.status, 401);
        return true;
      });
      assert.deepEqual(visited, []);
      assert.equal(hasSessionHint(), true);
    });
  }

  it("goes to sign-in and remembers the page once the session is really over", async () => {
    fakeServer({ "/api/marks": [401], "/api/auth/refresh": [401] });
    await assert.rejects(api("/api/marks", { method: "PUT", body: {} }));
    assert.deepEqual(visited, [`/login?next=${encodeURIComponent("/marks?examId=e1")}`]);
    assert.equal(hasSessionHint(), false);
  });
});
