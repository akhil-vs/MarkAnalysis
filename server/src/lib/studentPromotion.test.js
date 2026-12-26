import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planPromotion, promotionProblemMessage } from "./studentPromotion.js";

const pupil = (id, rollNo, academicYear = "2025-26") => ({ id, rollNo, name: `Pupil ${id}`, academicYear });
const plan = (over) =>
  planPromotion({ source: [], rows: [], holders: [], toYear: "2026-27", toClassLabel: "8-A", ...over });

describe("planPromotion", () => {
  it("keeps the old roll unless a new one is given", () => {
    const { moves, problems } = plan({
      source: [pupil("a", "1"), pupil("b", "2")],
      rows: [{ studentId: "a" }, { studentId: "b", rollNo: " 9 " }],
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(moves.map((m) => m.rollNo), ["1", "9"]);
  });

  it("reports every clash together", () => {
    const { problems } = plan({
      source: [pupil("a", "1"), pupil("b", "2"), pupil("c", "3"), pupil("d", "4", "2026-27")],
      rows: [{ studentId: "a" }, { studentId: "b" }, { studentId: "c", rollNo: "2" }, { studentId: "d" }],
      holders: [pupil("x", "1")],
    });
    assert.equal(problems.length, 3);
    assert.match(problems[0], /belongs to Pupil x \(2025-26\)\. Promote 8-A first/);
    assert.match(problems[1], /also given to Pupil b/);
    assert.match(problems[2], /already in 2026-27/);
  });

  it("shortens a long list of problems", () => {
    assert.match(promotionProblemMessage(["1", "2", "3", "4", "5", "6", "7"]), /and 2 more$/);
  });
});
