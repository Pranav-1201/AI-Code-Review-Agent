import { defineConfig, devices } from "@playwright/test";

// The other browser tests answer for the server. These run the real one, with a
// stand-in for GitHub, because a mock cannot show that a cookie was refused.
const SITE = "http://localhost:4174";
const PYTHON = process.env.PYTHON
  ?? (process.platform === "win32" ? "..\\venv\\Scripts\\python.exe" : "python");

export default defineConfig({
  testDir: "./e2e-accounts",
  outputDir: "node_modules/.accounts-results",   // the other run empties test-results
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { ...devices["Desktop Chrome"], baseURL: SITE, trace: "retain-on-failure" },
  webServer: [
    {
      command: `${PYTHON} ../backend/tests/accounts_app.py 8011 ${SITE}`,
      url: "http://127.0.0.1:8011/health",
      timeout: 60_000,
    },
    {
      command: "npx vite build --outDir node_modules/.accounts-dist && npx vite preview --outDir node_modules/.accounts-dist --port 4174 --strictPort",
      url: SITE,
      env: { API_TARGET: "http://127.0.0.1:8011" },
      timeout: 180_000,
    },
  ],
});
