import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatDate, formatDateTime } from "./formatDate.js";

describe("display dates", () => {
  it("uses one day-month-year order", () => {
    assert.equal(formatDate("2026-03-09"), "9 Mar 2026");
    assert.match(formatDateTime("2026-03-09T15:04:00Z"), /9 Mar 2026/);
  });

  it("keeps a date-only value on the same calendar day", () => {
    assert.equal(formatDate("2012-05-01T00:00:00.000Z"), "1 May 2012");
  });
});
