import type { Page } from "@playwright/test";

/**
 * A minimal but realistic /scan result. Shapes are taken from what
 * response-mapper.ts actually reads, not invented.
 */
export const scanResult = {
  repository_summary: {
    files_analyzed: 2,
    files_with_issues: 1,
    average_quality_score: 74,
    total_security_issues: 1,
    total_lines: 180,
    health_score: 68,
    avg_documentation_coverage: 55,
    avg_cyclomatic_complexity: 4,
    production_files: 1,
    test_files: 1,
  },
  file_reports: [
    {
      file_path: "src/app.py",
      file_type: "production",
      language: "python",
      score: 74,
      lines_of_code: 120,
      cyclomatic_complexity: 4,
      documentation_coverage: 55,
      explanation: "Handles request routing.",
      original_code: "import os\n\ndef run(name):\n    os.system('ls ' + name)\n",
      improved_code: "import os\n\ndef run(name) -> None:\n    os.system('ls ' + name)\n",
      patch: "@@ -1,4 +1,4 @@\n import os\n \n-def run(name):\n+def run(name) -> None:\n     os.system('ls ' + name)\n",
      refactor_changes: [{ kind: "return_hint", target: "function", name: "run", line: 3, line_count: 1 }],
      suggestions: ["Extract the validation helper."],
      issues: [
        {
          message: "Function exceeds recommended length",
          severity: "Medium",
          type: "maintainability",
          line: 42,
        },
      ],
      security: [
        {
          type: "command_injection",
          severity: "High",
          description: "Shell invocation built from a request parameter",
          line: 88,
          recommendation: "Pass an argument list and never use shell=True.",
        },
      ],
    },
    {
      file_path: "tests/test_app.py",
      file_type: "test",
      language: "python",
      score: 90,
      lines_of_code: 60,
      issues: [],
      security: [],
    },
  ],
  dependencies: [
    {
      name: "lodash",
      version: "4.17.20",
      latest_version: "4.17.21",
      is_outdated: true,
      risk_level: "High",
      vulnerabilities: [
        { id: "CVE-2021-23337", summary: "Command injection in template", severity: "High" },
      ],
    },
  ],
  dependency_graph: {
    nodes: [{ id: "src/app.py" }, { id: "tests/test_app.py" }],
    links: [{ source: "tests/test_app.py", target: "src/app.py" }],
  },
  duplicates: [],
};

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

/**
 * Intercepts every backend call the frontend makes. Registration order
 * matters: Playwright matches the MOST RECENTLY registered route first, so
 * the specific patterns go last.
 */
export async function mockBackend(page: Page) {

  await page.route("**/api/scans", (route) => route.fulfill({ json: { scans: [] } }));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { sign_in: true, user: null } }));

  await page.route("**/scan", (route) =>
    route.fulfill({ json: { scan_id: "e2e-scan-1" } })
  );

  // Polling fallback path. `*` does not cross a slash, so this does not
  // capture /scan/:id/stream.
  await page.route("**/scan/*", (route) =>
    route.fulfill({ json: { status: "complete", repo: "https://github.com/acme/widget", result: scanResult } })
  );

  await page.route("**/scan/*/stream", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
      body:
        sse({ status: "running", stage: "analysis", progress: 60, stage_detail: "Analyzing" }) +
        sse({ status: "complete", repo: "https://github.com/acme/widget", result: scanResult }),
    })
  );
}
