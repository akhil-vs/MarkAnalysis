import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test.describe("Upload page on a small phone", () => {
  test.use({ storageState: path.join(__dirname, "../.auth/coordinator.json") });

  test("has no page overflow at 320px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/upload");
    await expect(page.getByRole("heading", { name: "Bulk upload" })).toBeVisible();
    const file = page.getByLabel("Marks file");
    await expect(file).toBeVisible();
    const box = await file.boundingBox();
    expect(box).toBeTruthy();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
