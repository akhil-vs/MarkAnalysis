import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { registerActionLabel } from "./registerActions.js";

describe("register action labels", () => {
  it("shows request edit in words", () => {
    assert.equal(registerActionLabel("REQUEST_EDIT"), "Request edit");
    assert.equal(registerActionLabel("REQUEST_LATE"), "Request late entry");
    assert.equal(registerActionLabel("ENTER"), "Enter marks");
  });
});
