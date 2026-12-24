import { test, expect, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures";

/** Phase 5's limit. The old pages reached 41,711 px on the same repository. */
const MAX_HEIGHT = 6000;
/** Phase 6: what a reader sees first is short. Before, up to 3,703 px on a phone. */
const FIRST_HEIGHT = 2000;
const VIEWS = ["summary", "findings", "files", "dependencies", "structure"];

const size = (page: Page) => page.evaluate(() => {
  const el = document.documentElement;
  return { overflow: el.scrollWidth - el.clientWidth, height: el.scrollHeight };
});

for (const example of ["click", "express"]) {
  test(`the ${example} report fits: every section`, async ({ page }) => {
    // Opened by address in a new browser context, with no backend at all.
    for (const view of VIEWS) {
      await page.goto(`/example/${example}?view=${view}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(example);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      for (const link of await page.getByRole("navigation", { name: "Report sections" }).getByRole("link").all()) {
        await expect(link).toBeInViewport({ ratio: 1 });
      }
      const { overflow, height } = await size(page);
      expect(overflow, `${view} overflows sideways`).toBeLessThanOrEqual(1);
      expect(height, `${view} shows too much at once`).toBeLessThanOrEqual(FIRST_HEIGHT);
      await page.locator("main details").evaluateAll((all) => all.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
      await page.waitForTimeout(100);
      const opened = await size(page);
      expect(opened.overflow, `${view} overflows sideways when all is open`).toBeLessThanOrEqual(1);
      expect(opened.height, `${view} is too tall`).toBeLessThanOrEqual(MAX_HEIGHT);
    }
  });
}

test("a scan gets an address at once, and the report survives a reload", async ({ page }) => {
  await mockBackend(page);
  await page.goto("/r/e2e-scan-1");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Findings", exact: true }).click();
  await expect(page).toHaveURL(/\/r\/e2e-scan-1\?view=findings$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Findings", level: 2 })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/r\/e2e-scan-1$/);
});

test("the menus stay on the screen", async ({ page }) => {
  await page.goto("/example/click");
  for (const [button, items] of [["More actions", 4], ["More", 2], [/Colour theme/, 3]] as const) {
    const trigger = page.getByRole("button", { name: button, exact: true });
    await trigger.click();
    const entries = trigger.locator("xpath=following-sibling::div").locator("a, button");
    await expect(entries).toHaveCount(items);
    for (const entry of await entries.all()) await expect(entry).toBeInViewport({ ratio: 1 });
    // A click elsewhere closes it.
    await page.mouse.click(4, 500);
    await expect(entries).toHaveCount(0);
  }
});

test("a finding opens from the keyboard", async ({ page }) => {
  await page.goto("/example/click?view=findings");
  const summary = page.locator("details > summary").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  const card = page.locator("details[open]").getByRole("button", { expanded: false }).first();
  const name = (await card.textContent())!;
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("details[open]").getByRole("button", { name, expanded: true }).first()).toBeVisible();
});

test("controls are at least 24 px high", async ({ page }) => {
  for (const view of VIEWS) {
    await page.goto(`/example/click?view=${view}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Links inside a sentence are exempt (WCAG 2.5.8).
    const small = await page.locator("main :is(button, select, input, summary, nav a, li > a)").evaluateAll(
      (els) => els.filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.height < 24; })
        .filter((el) => getComputedStyle(el).display !== "inline").map((el) => el.outerHTML.slice(0, 120)));
    expect(small, view).toEqual([]);
  }
});
