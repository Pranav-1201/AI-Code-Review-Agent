import { test, expect } from "@playwright/test";
import { mockBackend } from "./fixtures";

test("fonts come from this site and nothing is asked of another one", async ({ page, baseURL }) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(baseURL!)) elsewhere.push(request.url());
  });
  await page.goto("/example/click?view=files");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replace(/"/g, ""));
  });
  expect([...new Set(loaded)].sort()).toEqual(["Bricolage Grotesque", "Instrument Sans", "JetBrains Mono"]);
  expect(elsewhere).toEqual([]);
});

/**
 * Text below WCAG AA as the browser paints it. theme-contrast.test.ts measures
 * the tokens. It cannot see a tint, an opacity, or a token on a surface that
 * nobody expected.
 */
function unreadable(): string[] {
  type Colour = [number, number, number, number];
  const parse = (text: string): Colour => {
    const [r = 0, g = 0, b = 0, a = 1] = (text.match(/[\d.]+/g) ?? ["0", "0", "0", "0"]).map(Number);
    return [r, g, b, a];
  };
  const over = (top: Colour, under: Colour): Colour =>
    [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Colour;
  const light = (colour: Colour) => {
    const [r, g, b] = colour.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const found = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const element = walker.currentNode.parentElement!;
    const text = walker.currentNode.textContent!.trim();
    if (!text || element.closest("script, style, title, option, .sr-only, :disabled") || !element.checkVisibility()) continue;
    const chain: Element[] = [];
    for (let at: Element | null = element; at; at = at.parentElement) chain.unshift(at);
    let background: Colour = [255, 255, 255, 1];
    let opacity = 1;
    for (const at of chain) {
      const style = getComputedStyle(at);
      background = over(parse(style.backgroundColor), background);
      opacity *= Number(style.opacity);
    }
    const style = getComputedStyle(element);
    const ink = parse(element instanceof SVGElement ? style.fill : style.color);
    const pair = [light(over([ink[0], ink[1], ink[2], ink[3] * opacity], background)), light(background)].sort((a, b) => b - a);
    const ratio = (pair[0] + 0.05) / (pair[1] + 0.05);
    const size = parseFloat(style.fontSize);
    const needed = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < needed) found.add(`${ratio.toFixed(2)} "${text.slice(0, 40)}" ${element.className}`);
  }
  return [...found];
}

for (const theme of ["light", "dark"] as const) {
  test(`all text can be read in the ${theme} theme`, async ({ page }) => {
    // Colours must be at their end, not on the way there.
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await mockBackend(page);
    const sections = ["summary", "findings", "files", "dependencies", "structure"];
    for (const path of ["/", "/scans", "/does-not-exist", "/r/e2e-scan-1?view=findings",
      ...sections.map((view) => `/example/click?view=${view}`)]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await page.locator("details").evaluateAll((all) => all.slice(0, 3).forEach((d) => { (d as HTMLDetailsElement).open = true; }));
      for (const closed of (await page.locator("main button[aria-expanded=false]").all()).slice(0, 2)) await closed.click();
      expect(await page.evaluate(unreadable), path).toEqual([]);
    }

    await page.goto("/r/e2e-scan-1?view=files");
    for (const tab of ["Original", "Suggested edits", "What changed"]) {
      await page.getByRole("tab", { name: tab }).click();
      const pane = page.getByRole("tabpanel", { name: tab });
      const diff = pane.getByRole("button", { name: "View raw diff" });
      if (await diff.count()) await diff.click();
      await expect(pane).toContainText("def run(name)");
      expect(await page.evaluate(unreadable), tab).toEqual([]);
    }
  });
}
