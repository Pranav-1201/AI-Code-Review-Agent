import { test, expect } from "@playwright/test";
import { mockBackend } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
});

test("a scan goes to its own address and shows the report", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Repository address").fill("https://github.com/acme/widget");
  await page.getByRole("button", { name: "Scan", exact: true }).click();

  await expect(page).toHaveURL(/\/r\/e2e-scan-1$/);
  await expect(page.getByRole("heading", { name: "acme/widget", level: 1 })).toBeVisible();
});

test("every page has one heading, fits the screen and logs no error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  for (const path of ["/", "/scans", "/method", "/faq", "/privacy", "/notes/false-alarms", "/r/e2e-scan-1", "/example/click", "/example/nope", "/does-not-exist"]) {
    await page.goto(path);
    await expect(page.getByTestId("route-fallback")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${path} overflows sideways`).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test("the links in the top bar are reachable at every width", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "My scans" }).click();
  await expect(page).toHaveURL(/\/scans$/);
  await expect(page.getByRole("link", { name: "My scans" })).toHaveAttribute("aria-current", "page");
});

test("the top bar is one row, with and without an account", async ({ page }) => {
  for (const login of [null, "a-name-of-thirty-nine-characters-long-ab"]) {
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: { sign_in: true, user: login && { login } } }));
    await page.goto("/");
    await expect(page.getByRole("button", { name: login ? `Account: ${login}` : "Sign in" })).toBeVisible();
    expect((await page.locator("header").boundingBox())!.height).toBeLessThan(65);
  }
});

test("the keyboard can skip the top bar", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
});
