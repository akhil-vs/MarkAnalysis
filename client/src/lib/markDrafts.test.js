import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearMarkDrafts, countMarkDrafts, restoreMarkDraft, storeMarkDraft } from "./markDrafts.js";

function memoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}

const register = { userId: "u1", examId: "e1", classSectionId: "c1" };

describe("mark drafts", () => {
  let storage;
  beforeEach(() => {
    storage = memoryStorage();
  });
  const store = (draft, dirty, visible = Object.keys(draft), saved = {}) =>
    storeMarkDraft(register, { draft, saved, visible, dirty: new Set(dirty) }, storage);

  it("brings back unsaved marks, including a cleared one", () => {
    store({ "s1:m": "72", "s2:m": "" }, ["s1:m", "s2:m"], undefined, { "s2:m": "55" });
    const { restored, stale } = restoreMarkDraft(
      register,
      { saved: { "s2:m": "55" }, visible: ["s1:m", "s2:m"] },
      storage
    );
    assert.deepEqual(restored, { "s1:m": "72", "s2:m": "" });
    assert.equal(stale, 0);
  });

  it("does not put a mark back over one somebody else saved meanwhile", () => {
    store({ "s1:m": "72" }, ["s1:m"], undefined, { "s1:m": "60" });
    const { restored, stale } = restoreMarkDraft(register, { saved: { "s1:m": "65" }, visible: ["s1:m"] }, storage);
    assert.deepEqual(restored, {});
    assert.equal(stale, 1);
  });

  it("keeps another subject's marks when only one subject is on screen", () => {
    store({ "s1:m": "72", "s1:e": "40" }, ["s1:m", "s1:e"]);
    store({ "s1:m": "72" }, []);
    assert.equal(countMarkDrafts("u1", storage), 1);
    assert.deepEqual(restoreMarkDraft(register, { saved: {}, visible: ["s1:e"] }, storage).restored, { "s1:e": "40" });
  });

  it("counts and clears one person's marks only", () => {
    store({ "s1:m": "72" }, ["s1:m"]);
    storeMarkDraft(
      { ...register, userId: "u2" },
      { draft: { a: "1" }, saved: {}, visible: ["a"], dirty: new Set(["a"]) },
      storage
    );
    clearMarkDrafts("u1", storage);
    assert.equal(countMarkDrafts("u1", storage), 0);
    assert.equal(countMarkDrafts("u2", storage), 1);
  });
});
