import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loginUrl, nextFromSearch } from "./loginReturn.js";

describe("return after sign-in", () => {
  it("round-trips a page with its filters", () => {
    const url = loginUrl("/marks?classSectionId=c1&examId=e1");
    assert.equal(nextFromSearch(url.slice(url.indexOf("?"))), "/marks?classSectionId=c1&examId=e1");
  });

  it("leaves the home and sign-in pages out", () => {
    assert.equal(loginUrl("/"), "/login");
    assert.equal(loginUrl("/login"), "/login");
  });

  it("ignores addresses outside the app", () => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/login?next=/x", ""]) {
      assert.equal(nextFromSearch(`?next=${encodeURIComponent(next)}`), null, next);
    }
  });
});
