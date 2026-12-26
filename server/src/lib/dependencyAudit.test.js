import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("dependency audit gate", () => {
  it("fails CI when the client or server audit reports high or critical", () => {
    const ci = readFileSync(join(repoRoot, ".github/workflows/ci.yml"), "utf8");
    assert.match(ci, /\(cd client && npm audit --audit-level=high\)/);
    assert.match(ci, /\(cd server && npm audit --audit-level=high\)/);
    assert.doesNotMatch(ci, /AUDIT_STRICT/);
    assert.doesNotMatch(ci, /npm audit --audit-level=high\) \|\| true/);
  });
});
