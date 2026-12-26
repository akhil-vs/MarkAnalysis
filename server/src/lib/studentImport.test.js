import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importUpdateData, planStudentImport } from "./studentImport.js";

const item = (over = {}) => ({
  row: 2,
  name: "Zara Newpupil",
  rollNo: "01",
  admissionNo: null,
  classSectionId: "c8a",
  classLabel: "8-A",
  ...over,
});
const pupil = (over = {}) => ({
  id: "s1",
  name: "Aarav Fernandes",
  rollNo: "01",
  admissionNo: null,
  classSectionId: "c8a",
  academicYear: "2025-26",
  status: "ACTIVE",
  ...over,
});

describe("planStudentImport", () => {
  it("creates a new pupil over a roll held by someone promoted last year", () => {
    const plan = planStudentImport([item()], [pupil({ status: "PROMOTED" })], "2026-27");
    assert.equal(plan.creates.length, 1);
    assert.equal(plan.updates.length, 0);
    assert.equal(plan.errors.length, 0);
  });

  it("refuses a roll used earlier in the same year by a pupil who is no longer active", () => {
    for (const status of ["PROMOTED", "LEFT", "TRANSFERRED"]) {
      const plan = planStudentImport([item()], [pupil({ status })], "2025-26");
      assert.equal(plan.creates.length + plan.updates.length, 0);
      assert.match(plan.errors[0].error, /Aarav Fernandes/);
    }
  });

  it("refuses to replace a different pupil who has not been promoted yet", () => {
    const plan = planStudentImport([item()], [pupil()], "2026-27");
    assert.equal(plan.updates.length, 0);
    assert.match(plan.errors[0].error, /still held by Aarav Fernandes \(2025-26\)/);
  });

  it("updates the same pupil without asking, matched by name or admission number", () => {
    const byName = planStudentImport([item({ name: " aarav  fernandes " })], [pupil()], "2025-26");
    assert.equal(byName.updates.length, 1);
    assert.equal(byName.renames.length, 0);
    const byAdmission = planStudentImport(
      [item({ name: "Aarav Fernandez", admissionNo: "a1" })],
      [pupil({ admissionNo: "A1" })],
      "2025-26"
    );
    assert.equal(byAdmission.updates.length, 1);
    assert.equal(byAdmission.renames.length, 0);
  });

  it("lists a changed name for confirmation, and refuses a different admission number", () => {
    const rename = planStudentImport([item()], [pupil()], "2025-26");
    assert.deepEqual(rename.renames, [
      { row: 2, roll: "01", classLabel: "8-A", from: "Aarav Fernandes", to: "Zara Newpupil" },
    ]);
    const other = planStudentImport([item({ admissionNo: "B2" })], [pupil({ admissionNo: "A1" })], "2025-26");
    assert.equal(other.updates.length, 0);
    assert.match(other.errors[0].error, /admission no A1/);
  });
});

describe("importUpdateData", () => {
  it("does not blank out details the file leaves empty", () => {
    assert.deepEqual(importUpdateData({ name: "A", admissionNo: null, dob: null, guardianName: null, guardianPhone: "9" }), {
      name: "A",
      guardianPhone: "9",
    });
  });
});
