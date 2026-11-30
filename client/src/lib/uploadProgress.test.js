import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { uploadProgressPercent } from "./uploadProgress.js";

describe("uploadProgressPercent", () => {
  it("returns 0 before any bytes are known", () => {
    assert.equal(uploadProgressPercent(), 0);
    assert.equal(uploadProgressPercent({ completedBytes: 0, loaded: 0, totalBytes: 0 }), 0);
  });

  it("reports the share of bytes sent across the whole selection", () => {
    assert.equal(uploadProgressPercent({ completedBytes: 0, loaded: 500, totalBytes: 1000 }), 50);
    assert.equal(uploadProgressPercent({ completedBytes: 1000, loaded: 500, totalBytes: 2000 }), 75);
  });

  it("clamps overshoot and ignores negative counts", () => {
    assert.equal(uploadProgressPercent({ completedBytes: 900, loaded: 500, totalBytes: 1000 }), 100);
    assert.equal(uploadProgressPercent({ completedBytes: -20, loaded: -5, totalBytes: 1000 }), 0);
  });
});
