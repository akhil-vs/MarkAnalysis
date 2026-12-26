import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { ROUTES, goRoute } from "../helpers/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Marks a teacher has typed but not saved must never disappear without a warning. */
test.describe("Unsaved marks", () => {
  test.use({ storageState: path.join(__dirname, "../.auth/coordinator.json") });

  /** Types a new value in the first open cell and returns a way to find that cell again. */
  async function typeMark(page) {
    await goRoute(page, ROUTES.marks);
    const cell = page.locator('main input[inputmode="decimal"]:enabled').first();
    await expect(cell).toBeVisible();
    const label = await cell.getAttribute("aria-label");
    const saved = await cell.inputValue();
    const typed = saved === "41" ? "42" : "41";
    await cell.fill(typed);
    const again = page.getByLabel(label, { exact: true }).first();
    return { again, saved, typed };
  }
  async function save(page) {
    await page.getByRole("button", { name: /^Save progress/ }).first().click();
  }
  /**
   * 9-A Biology is approved by the launch-flow test that runs first.
   * 9-B Final Exam Biology stays empty in the seed, so a coordinator can still save a draft.
   */
  async function typeOpenDraft(page) {
    await goRoute(page, ROUTES.marks);
    const classSelect = page.locator("main label", { hasText: /^Class/ }).locator("select");
    const examSelect = page.locator("main label", { hasText: /^Exam/ }).locator("select").last();
    const subjectSelect = page.locator("main label", { hasText: /^Subject/ }).locator("select");
    await expect(classSelect).toBeEnabled();
    const finalExam = examSelect.locator("option", { hasText: "Final Exam · 2025-26" });
    await examSelect.selectOption(await finalExam.getAttribute("value"));
    await classSelect.selectOption({ label: "9-B" });
    await expect(classSelect.locator("option:checked")).toHaveText("9-B");
    await expect(subjectSelect.locator("option", { hasText: /^Biology$/ })).toHaveCount(1);
    await subjectSelect.selectOption({ label: "Biology" });
    await expect(page.getByText(/9-B · Final Exam · 2025-26 · Biology/)).toBeVisible();
    const cell = page.locator('main input[inputmode="decimal"]:enabled').first();
    await expect(cell).toBeVisible();
    const label = await cell.getAttribute("aria-label");
    const saved = await cell.inputValue();
    const typed = saved === "41" ? "42" : "41";
    await cell.fill(typed);
    const again = page.getByLabel(label, { exact: true }).first();
    return { again, saved, typed };
  }
  const leaveDialog = (page) => page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

  test("warn before leaving, and come back afterwards", async ({ page }) => {
    const { again, typed } = await typeMark(page);
    const home = page.getByRole("navigation").getByRole("link", { name: /^Exams$/i }).first();

    await home.click();
    await expect(leaveDialog(page)).toContainText(/Leave with 1 unsaved mark/);
    await page.getByRole("button", { name: "Stay here" }).click();
    await expect(page).toHaveURL(/\/marks/);
    await expect(again).toHaveValue(typed);

    await home.click();
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(page).toHaveURL(/\/exams/);

    await goRoute(page, ROUTES.marks);
    await expect(again).toHaveValue(typed);
    await expect(page.getByText(/1 unsaved mark put back/)).toBeVisible();
  });

  test("warn before switching class", async ({ page }) => {
    const { again, typed } = await typeMark(page);
    const classSelect = page.locator("main label", { hasText: /^Class/ }).locator("select");
    const before = await classSelect.inputValue();
    await classSelect.selectOption({ index: 1 });
    await expect(leaveDialog(page)).toContainText(/unsaved mark/);
    await page.getByRole("button", { name: "Stay here" }).click();
    await expect(classSelect).toHaveValue(before);
    await expect(again).toHaveValue(typed);
  });

  test("survive a busy server and signing in again", async ({ page, context }) => {
    const { again, typed } = await typeOpenDraft(page);
    const expired = (route) => route.fulfill({ status: 401, json: { error: "Session expired" } });

    await page.route("**/api/marks", expired);
    await page.route("**/api/auth/refresh", (route) => route.fulfill({ status: 429, json: { error: "Busy" } }));
    await save(page);
    await expect(page.getByText(/could not confirm your sign-in/i)).toBeVisible();
    await expect(page).toHaveURL(/\/marks/);
    await expect(again).toHaveValue(typed);

    await page.unroute("**/api/auth/refresh");
    await page.route("**/api/auth/refresh", expired);
    await context.clearCookies();
    await save(page);
    await expect(page).toHaveURL(/\/login\?next=/);

    await page.unroute("**/api/auth/refresh");
    await page.unroute("**/api/marks");
    await page.locator('input[type="email"]').fill("coordinator@school.edu");
    await page.locator('input[type="password"]').fill("password123");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/marks/);
    await expect(again).toHaveValue(typed);
  });
});
