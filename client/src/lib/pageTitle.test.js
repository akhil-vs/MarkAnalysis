import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { isAppShellPath, titleForPath } from "./pageTitle.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("page titles", () => {
  it("names public and desk pages", () => {
    assert.equal(titleForPath("/privacy"), "Privacy · TermLens");
    assert.equal(titleForPath("/marks"), "Mark register · TermLens");
    assert.equal(titleForPath("/analysis/students/abc"), "Student analysis · TermLens");
  });

  it("marks an unknown path as not found and not an app shell", () => {
    assert.equal(titleForPath("/no-such-page"), "Page not found · TermLens");
    assert.equal(isAppShellPath("/no-such-page"), false);
    assert.equal(isAppShellPath("/login"), true);
  });

  it("does not rewrite every unknown address to the app shell", async () => {
    const vercel = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));
    assert.equal(
      vercel.rewrites.some((rule) => rule.source === "/((?!api/).*)"),
      false
    );
    assert.equal(
      vercel.rewrites.some((rule) => rule.source === "/login" && rule.destination === "/index.html"),
      true
    );
    const robots = await readFile(path.join(root, "client/public/robots.txt"), "utf8");
    assert.match(robots, /Sitemap:/);
    const html = await readFile(path.join(root, "client/index.html"), "utf8");
    assert.match(html, /og:image/);
  });
});
