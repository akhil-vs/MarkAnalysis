import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import tailwindConfig from "../../tailwind.config.js";

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function channel(value) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const h = hex.replace("#", "");
  const r = channel(parseInt(h.slice(0, 2), 16));
  const g = channel(parseInt(h.slice(2, 4), 16));
  const b = channel(parseInt(h.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg, bg) {
  const lighter = Math.max(luminance(fg), luminance(bg));
  const darker = Math.min(luminance(fg), luminance(bg));
  return (lighter + 0.05) / (darker + 0.05);
}

function blend(fg, bg, alpha) {
  const f = fg.replace("#", "");
  const b = bg.replace("#", "");
  const mixed = [0, 2, 4].map((i) =>
    Math.round(parseInt(f.slice(i, i + 2), 16) * alpha + parseInt(b.slice(i, i + 2), 16) * (1 - alpha))
  );
  return `#${mixed.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.(jsx|js|css)$/.test(name) && !name.endsWith(".test.js")) files.push(path);
  }
  return files;
}

describe("text contrast tokens", () => {
  const { ink, paper, cream, clay, moss } = tailwindConfig.theme.extend.colors;

  it("keeps the accent readable as white text and as text on paper", () => {
    assert.ok(contrast("#ffffff", clay[500]) >= 4.5);
    assert.ok(contrast(clay[500], "#ffffff") >= 4.5);
    assert.ok(contrast(clay[500], paper) >= 4.5);
    assert.ok(contrast(clay[600], "#ffffff") >= 4.5);
    assert.ok(contrast(clay[600], paper) >= 4.5);
    assert.ok(contrast("#ffffff", moss[500]) >= 4.5);
  });

  it("keeps muted ink and dark-surface text at WCAG AA", () => {
    assert.ok(contrast(blend(ink[700], paper, 0.8), paper) >= 4.5);
    assert.ok(contrast(blend(ink[700], "#ffffff", 0.8), "#ffffff") >= 4.5);
    assert.ok(contrast(blend(cream, ink[950], 0.6), ink[950]) >= 4.5);
    assert.ok(contrast(blend(cream, ink[900], 0.6), ink[900]) >= 4.5);
    assert.ok(contrast(clay[300], ink[950]) >= 4.5);
    assert.ok(contrast(moss[300], ink[900]) >= 4.5);
  });

  it("does not use muted text classes that fall below 4.5:1", () => {
    const banned = [];
    for (const file of walk(srcRoot)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/text-ink-700\/(\d+)/g)) {
        if (Number(match[1]) < 80) banned.push(`${file}: ${match[0]}`);
      }
      for (const match of text.matchAll(/text-cream\/(\d+)/g)) {
        if (Number(match[1]) < 55) banned.push(`${file}: ${match[0]}`);
      }
      if (/\btext-clay-500\b/.test(text) || /\btext-moss-500\b/.test(text)) {
        banned.push(`${file}: dark-surface accent text`);
      }
    }
    assert.deepEqual(banned, []);
  });
});
