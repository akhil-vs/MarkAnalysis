import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (name.endsWith(".jsx")) files.push(path);
  }
  return files;
}

describe("form field names", () => {
  it("ties each plain field label to the control that follows it", () => {
    const missing = [];
    const labelRe = /<label\b([^>]*)>([\s\S]*?)<\/label>/g;
    for (const file of walk(srcRoot)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(labelRe)) {
        const attrs = match[1];
        const inner = match[2];
        if (/<(input|select|textarea)\b/.test(inner)) continue;
        const rest = text.slice(match.index + match[0].length);
        const control = rest.match(/^\s*<(input|select|textarea)\b([^>]*)>/);
        if (!control) continue;
        const htmlFor = attrs.match(/htmlFor="([^"]+)"/);
        const id = control[2].match(/\bid="([^"]+)"/);
        if (!htmlFor || !id || htmlFor[1] !== id[1]) {
          missing.push(`${file.slice(srcRoot.length + 1)}: ${inner.replace(/\s+/g, " ").trim()}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  it("names the exam filter", () => {
    const source = readFileSync(join(srcRoot, "components/ExamSelect.jsx"), "utf8");
    assert.match(source, /aria-label=\{id \? undefined : label\}/);
    assert.match(source, /label = "Exam"/);
  });
});
