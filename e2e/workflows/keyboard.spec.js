import { test, expect } from "@playwright/test";

async function signIn(page, email) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill("password123");
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL((url) => url.pathname === "/");
}

test.describe("Keyboard access", () => {
  test("skip link moves focus to the main content", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, "principal@school.edu");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeAttached();
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("mobile menu traps focus and returns it to the menu button", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "principal@school.edu");
    const menu = page.getByRole("button", { name: "Open menu" });
    await menu.click();
    const close = page.locator("aside").getByRole("button", { name: "Close menu", exact: true });
    await expect(close).toBeFocused();

    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.locator("aside").evaluate((aside) => aside.contains(document.activeElement));
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(page.locator("aside")).toHaveAttribute("inert", "");

    await page.keyboard.press("Tab");
    const stillInMenu = await page.locator("aside").evaluate((aside) => aside.contains(document.activeElement));
    expect(stillInMenu).toBe(false);
  });

  test("the mark register scroll area can be focused", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await signIn(page, "principal@school.edu");
    await page.goto("/marks");
    const subject = page.getByLabel("Subject");
    await expect(subject).toBeVisible();
    const allSubjects = subject.locator("option", { hasText: "All assigned subjects" });
    if (await allSubjects.count()) {
      await subject.selectOption({ label: "All assigned subjects" });
    }
    const register = page.getByRole("region", { name: "Mark register" });
    await expect(register).toBeVisible();
    await register.focus();
    await expect(register).toBeFocused();
  });
});
