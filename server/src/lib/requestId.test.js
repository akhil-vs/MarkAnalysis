import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readRequestId, requestIdMiddleware } from "./requestId.js";

describe("request ids", () => {
  it("keeps a caller id that is a short safe token", () => {
    assert.equal(readRequestId("req-12345678"), "req-12345678");
    assert.equal(readRequestId("bad id"), null);
    assert.equal(readRequestId("short"), null);
  });

  it("sets a response header when the caller sent none", () => {
    const headers = {};
    const req = { headers: {} };
    const res = {
      setHeader(name, value) {
        headers[name] = value;
      },
    };
    let nextCalled = false;
    requestIdMiddleware(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.match(req.requestId, /^[A-Za-z0-9._-]{8,64}$/);
    assert.equal(headers["X-Request-Id"], req.requestId);
  });
});
