import { test, expect } from "@playwright/test";
import { ROUTES } from "../src/lib/routes";
import { mockBackend } from "./fixtures";

const PUBLIC = ROUTES.filter((route) => route.indexable).map((route) => route.path);

test("the public pages can be read without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  for (const path of PUBLIC) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  }
  await context.close();
});

test("the page stays the same when the application starts, in a saved theme too", async ({ page }) => {
  await mockBackend(page);
  await page.addInitScript(() => localStorage.setItem("etproject-theme", "dark"));
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  for (const path of PUBLIC) {
    const html = await (await page.request.get(path)).text();
    await page.goto(path);
    // The name of the theme is on its button only when the application runs.
    await expect(page.getByRole("button", { name: "Colour theme: Dark" })).toBeVisible();
    const text = await page.locator("main").innerHTML();
    const before = await page.evaluate((source) =>
      new DOMParser().parseFromString(source, "text/html").querySelector("main")!.textContent, html);
    expect(await page.locator("main").textContent(), path).toBe(before);
    expect(text).not.toContain("route-fallback");
  }
  expect(errors).toEqual([]);
});

test("every link of the public pages goes somewhere", async ({ page }) => {
  await mockBackend(page);
  const inside = new Set<string>();
  for (const path of PUBLIC) {
    await page.goto(path);
    for (const link of await page.locator("a[href^='/']").all()) inside.add((await link.getAttribute("href"))!);
  }
  for (const path of PUBLIC) expect([...inside], `nothing links to ${path}`).toContain(path);
  for (const address of inside) {
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: /Page not found|No such/ }), address).toHaveCount(0);
  }
});
