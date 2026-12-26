import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function undersized(page) {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll("button, input, select, textarea, nav a, aside a, aside button")];
    const bad = [];
    for (const el of nodes) {
      if (el.classList.contains("sr-only")) continue;
      const tag = el.tagName.toLowerCase();
      const inMenu = Boolean(el.closest("nav, aside"));
      const menuItem = inMenu && (tag === "a" || tag === "button");
      const control = ["button", "input", "select", "textarea"].includes(tag);
      if (!control && !menuItem) continue;
      if (el.closest("[inert]")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (rect.height + 0.5 < 44 || rect.width + 0.5 < 44) {
        const name = (el.getAttribute("aria-label") || el.textContent || tag).trim().slice(0, 40);
        bad.push(`${name} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      }
    }
    return bad;
  });
}

test.describe("Touch targets", () => {
  test.use({ storageState: path.join(__dirname, "../.auth/principal.json") });

  for (const width of [390, 768]) {
    for (const pathName of ["/", "/marks", "/answer-scripts"]) {
      test(`${pathName} controls are at least 44px at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(pathName);
        await expect(page.locator("main")).toBeVisible();
        if (pathName === "/marks") {
          const subject = page.getByLabel("Subject");
          await expect(subject).toBeVisible();
          const allSubjects = subject.locator("option", { hasText: "All assigned subjects" });
          if (await allSubjects.count()) await subject.selectOption({ label: "All assigned subjects" });
        }
        await page.waitForTimeout(800);
        expect(await undersized(page)).toEqual([]);
      });
    }
  }
});
