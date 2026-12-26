import { test, expect, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures";

const chooseTheme = async (page: Page, name: "Light" | "Dark" | "System") => {
  await page.getByRole("button", { name: /Colour theme/ }).click();
  await page.getByRole("radio", { name }).click();
};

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
 * nobody expected. On paper a browser leaves out every background, except where
 * print-color-adjust says exact.
 */
function unreadable(onPaper = false): string[] {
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
      if (!onPaper || style.printColorAdjust === "exact") background = over(parse(style.backgroundColor), background);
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
    for (const path of ["/", "/method", "/faq", "/privacy", "/scans", "/does-not-exist", "/r/e2e-scan-1?view=findings",
      ...sections.map((view) => `/example/click?view=${view}`)]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await page.locator("details").evaluateAll((all) => all.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
      // The menu of actions, and the first explanations.
      await page.locator("main button[aria-expanded=false]").evaluateAll((all) => all.slice(0, 6).forEach((b) => (b as HTMLElement).click()));
      // The bar has colours of its own. A real click elsewhere would close it.
      await page.getByRole("button", { name: /Colour theme/ }).evaluate((button) => (button as HTMLElement).click());
      await expect(page.getByRole("radio", { name: "Dark" })).toBeVisible();
      expect(await page.evaluate(unreadable), path).toEqual([]);
    }

    await page.route("**/api/auth/session", (route) => route.fulfill({ json: { sign_in: true, user: { login: "alice" } } }));
    await page.goto("/");
    await page.getByRole("button", { name: "Account: alice" }).click();
    await expect(page.getByText("Signed in as alice")).toBeVisible();
    expect(await page.evaluate(unreadable), "account menu").toEqual([]);
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await page.evaluate(unreadable), "delete account").toEqual([]);

    await page.goto("/r/e2e-scan-1?view=files&file=src/app.py");
    await page.getByText("About this file").click();
    await page.getByText("Code and suggested edits").click();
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

test("all text can be read on paper, printed from the dark theme too", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/example/click");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await expect(page.getByText("Critical", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(unreadable, true)).toEqual([]);
  // A bar is nothing but its background.
  const bars = page.getByRole("progressbar").locator("> *");
  expect(await bars.evaluateAll((all) => all.map((bar) => getComputedStyle(bar).printColorAdjust))).toEqual(Array(4).fill("exact"));
});

test("a report can be printed from the moment it is on the screen", async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector("article h1")) return;
      observer.disconnect();
      window.dispatchEvent(new Event("beforeprint"));
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/example/click");
  await expect(page.getByText("Critical", { exact: true }).first()).toBeVisible();
});

/** Counts the transitions of the page. */
const countTransitions = () => {
  const counter = window as unknown as { transitions: number };
  counter.transitions = 0;
  const start = document.startViewTransition.bind(document);
  document.startViewTransition = ((change: () => void) => { counter.transitions++; return start(change); }) as typeof start;
};
const transitions = () => (window as unknown as { transitions: number }).transitions;

test("a change of theme spreads from the button, and the last click wins", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.addInitScript(countTransitions);
  await page.goto("/example/click");
  await chooseTheme(page, "Dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect.poll(() => page.evaluate(() => document.getAnimations()
    .some((a) => (a.effect as KeyframeEffect).pseudoElement === "::view-transition-new(root)"))).toBe(true);
  // Not waiting for the end of one before the next.
  await chooseTheme(page, "Light");
  await chooseTheme(page, "Dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(transitions)).toBe(3);
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  // "System" is light here. Choosing light after it changes no colour.
  await chooseTheme(page, "System");
  await chooseTheme(page, "Light");
  expect(await page.evaluate(transitions)).toBe(4);
  // Two clicks before the browser has taken its first picture.
  await page.evaluate(async () => {
    for (const choice of [1, 0]) {
      document.querySelector<HTMLElement>('[aria-label^="Colour theme:"]')!.click();
      await Promise.resolve();
      document.querySelectorAll<HTMLElement>("[role=radio]")[choice].click();
      await Promise.resolve();
    }
  });
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.getByRole("button", { name: "Colour theme: Light" })).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  expect(errors).toEqual([]);
});

test("nothing moves for a reader who asked for less motion, or when the system changes", async ({ page }) => {
  await page.addInitScript(countTransitions);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/example/click");
  await chooseTheme(page, "Dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await chooseTheme(page, "System");
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(transitions)).toBe(0);
});

test("the keyboard goes through the page in reading order", async ({ page }) => {
  await page.goto("/example/click");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const visited: { y: number; ring: boolean; name: string }[] = [];
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press("Tab");
    visited.push(await page.evaluate(() => {
      const element = document.activeElement!;
      const style = getComputedStyle(element);
      return { y: Math.round(element.getBoundingClientRect().top + scrollY), name: element.textContent!.slice(0, 30),
        ring: style.outlineStyle !== "none" || style.boxShadow !== "none" };
    }));
  }
  expect(visited.filter((stop) => !stop.ring), "no visible focus").toEqual([]);
  // The bar stays at the top. Elements in one row can differ by some pixels.
  const back = visited.filter((stop, i) => i > 0 && stop.y < visited[i - 1].y - 40);
  expect(back, "focus jumps up").toEqual([]);
});
