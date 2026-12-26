import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clockInstant, parseTimeZonePatch, schoolTimeZone } from "./schoolTime.js";

const at = (...args) => new Date(clockInstant(...args)).toISOString();

describe("clockInstant", () => {
  it("follows daylight saving on both sides of the change", () => {
    assert.equal(at("2026-03-28", "09:00", "Europe/London"), "2026-03-28T09:00:00.000Z");
    assert.equal(at("2026-03-29", "09:00", "Europe/London"), "2026-03-29T08:00:00.000Z");
    assert.equal(at("2026-10-25", "09:00", "Europe/London"), "2026-10-25T09:00:00.000Z");
    assert.equal(at("2026-11-01", "00:30", "America/New_York"), "2026-11-01T04:30:00.000Z");
  });

  it("starts at local midnight without a time", () => {
    assert.equal(at("2026-11-29T00:00:00.000Z", null, "Asia/Kolkata"), "2026-11-28T18:30:00.000Z");
    assert.equal(clockInstant(null, "09:00"), null);
    assert.equal(clockInstant("nonsense", "09:00"), null);
  });
});

describe("schoolTimeZone", () => {
  it("uses the chosen zone, then the region", () => {
    assert.equal(schoolTimeZone({ timeZone: "Asia/Qatar" }), "Asia/Qatar");
    assert.equal(schoolTimeZone({ assessmentPolicy: { region: "GULF" } }), "Asia/Dubai");
    assert.equal(schoolTimeZone({ timeZone: "Nowhere/Real" }), "Asia/Kolkata");
  });

  it("accepts only real zones", () => {
    assert.deepEqual(parseTimeZonePatch("Asia/Dubai"), { value: "Asia/Dubai" });
    assert.deepEqual(parseTimeZonePatch(""), { value: null });
    assert.deepEqual(parseTimeZonePatch(undefined), {});
    assert.ok(parseTimeZonePatch("Mars/Olympus").error);
  });
});
