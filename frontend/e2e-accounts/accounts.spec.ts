import { expect, test, type Browser, type Page } from "@playwright/test";

const errors: string[] = [];

/** A person with a browser of their own. */
async function visitor(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto("/");
  return page;
}

async function signIn(page: Page, name: string) {
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: `Continue as ${name}` }).click();
  await expect(page.getByRole("button", { name: `Account: ${name}` })).toBeVisible();
}

async function scan(page: Page, repository: string): Promise<string> {
  await page.goto("/");
  await page.getByLabel("Repository address").fill(`https://github.com/${repository}`);
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(page.getByRole("heading", { name: repository, level: 1 })).toBeVisible();
  return page.url();
}

const inHistory = (page: Page, repository: string) =>
  page.getByRole("main").getByRole("link", { name: new RegExp(repository) });

test.beforeEach(() => { errors.length = 0; });
test.afterEach(() => expect(errors).toEqual([]));

test("sign in, scan, sign out, and the old cookie is worth nothing", async ({ browser }) => {
  const page = await visitor(browser);
  await page.goto("/scans");
  await signIn(page, "alice");
  await expect(page).toHaveURL(/\/scans$/);
  await scan(page, "acme/one");
  await page.goto("/scans");
  await expect(inHistory(page, "acme/one")).toBeVisible();

  const session = (await page.context().cookies()).find((cookie) => cookie.name === "session")!;
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  expect(await page.evaluate(() => document.cookie)).toBe("");

  await page.getByRole("button", { name: "Account: alice" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.goto("/scans");
  await expect(page.getByText("No scans yet.")).toBeVisible();

  const answer = await page.request.get("/api/scans", { headers: { Cookie: `session=${session.value}` } });
  expect(answer.status()).toBe(401);
});

test("one person does not see the history of another, and a link still works", async ({ browser }) => {
  const [alice, bob] = [await visitor(browser), await visitor(browser)];
  await signIn(alice, "alice");
  await signIn(bob, "bob");
  const report = await scan(alice, "acme/two");
  await bob.goto("/scans");
  await expect(bob.getByText("No scans yet.")).toBeVisible();
  await bob.goto(report);
  await expect(bob.getByRole("heading", { name: "acme/two", level: 1 })).toBeVisible();
});

test("the scans of this browser come along at sign-in, and can be deleted", async ({ browser }) => {
  const page = await visitor(browser);
  const report = await scan(page, "acme/three");
  await signIn(page, "bob");
  await expect(page).toHaveURL(report);
  await page.goto("/scans");

  const button = page.getByRole("button", { name: "Delete the scan of acme/three" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Delete the scan of acme/three?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(inHistory(page, "acme/three")).toBeVisible();
  await expect(button).toBeFocused();

  await button.click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No scans yet.")).toBeVisible();
});

test("deleting the account ends it everywhere", async ({ browser }) => {
  const [here, elsewhere] = [await visitor(browser), await visitor(browser)];
  await signIn(here, "alice");
  await signIn(elsewhere, "alice");
  await scan(here, "acme/four");
  await here.getByRole("button", { name: "Account: alice" }).click();
  await here.getByRole("button", { name: "Delete account" }).click();
  await here.getByRole("dialog").getByRole("button", { name: "Delete account" }).click();
  await expect(here.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(here).toHaveURL(/\/$/);

  await elsewhere.goto("/scans");
  await expect(elsewhere.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(elsewhere.getByText("No scans yet.")).toBeVisible();
});

test("a cancelled sign-in changes nothing, and an old one says so", async ({ browser }) => {
  const page = await visitor(browser);
  await page.goto("/scans");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/scans$/);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  await page.goto("/api/auth/callback?code=x&state=y");
  await expect(page.getByText(/The sign-in took too long/)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
