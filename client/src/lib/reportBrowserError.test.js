import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reportBrowserError } from "./reportBrowserError.js";

describe("reportBrowserError", () => {
  it("posts the message and page path without the query string", async () => {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return { ok: true };
    };
    try {
      await reportBrowserError(new Error("render failed"), { path: "/marks?exam=secret" });
    } finally {
      globalThis.fetch = original;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/client-errors");
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.message, "render failed");
    assert.equal(body.path, "/marks");
  });
});
