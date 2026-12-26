import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../index.css"), "utf8");

function rule(selector) {
  const match = css.match(new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]+)\\}`));
  assert.ok(match, `missing ${selector}`);
  return match[1];
}

describe("touch target sizes", () => {
  it("keeps shared buttons and fields at least 44px tall", () => {
    for (const selector of [".btn", ".field", ".field-filter", ".field-search", ".pager-btn"]) {
      const body = rule(selector);
      assert.match(body, /min-h-\[2\.75rem\]/, `${selector} lost its 44px minimum`);
      assert.doesNotMatch(body, /sm:min-h-0/, `${selector} drops the minimum on wider screens`);
    }
    assert.match(rule(".btn-icon"), /h-11/);
    assert.match(rule(".btn-icon"), /w-11/);
  });

  it("does not shrink the shared controls at the tablet breakpoint", () => {
    assert.doesNotMatch(css, /\.btn[^{]*\{[^}]*sm:min-h-0/);
    assert.doesNotMatch(css, /\.field[^{]*\{[^}]*sm:min-h-0/);
    assert.match(css, /input\[type="checkbox"\]/);
    assert.match(css, /width:\s*2\.75rem/);
    assert.match(css, /height:\s*2\.75rem/);
  });
});
