import { shortTitle } from "./findings";
import { describe, expect, it } from "vitest";

import { fromFileIssue } from "./findings";
import type { FileAnalysis, FileIssue } from "./types";

const issue: FileIssue = {
  message: "Function exceeds the complexity budget",
  severity: "Medium",
  category: "maintainability",
  line: 7,
  why_it_matters: "Complex functions are harder to test and change safely.",
  how_to_fix: "Extract the branching into helper functions.",
  confidence: 0.5,
};

const file = { name: "runner.py", path: "backend/app/runner.py" } as FileAnalysis;

describe("fromFileIssue", () => {
  it("uses the message as the title and the issue's own category", () => {
    const view = fromFileIssue(issue, file);

    expect(view.title).toBe("Function exceeds the complexity budget");
    expect(view.detail).toBeUndefined();
    expect(view.category).toBe("maintainability");
    expect(view.fileName).toBe("runner.py");
    expect(view.filePath).toBe("backend/app/runner.py");
    expect(view.whyItMatters).toBe(issue.why_it_matters);
    expect(view.howToFix).toBe("Extract the branching into helper functions.");
  });

  it("leaves absent fields undefined", () => {
    const bare: FileIssue = { message: "Unused import", severity: "Low", category: "style" };
    const view = fromFileIssue(bare, file);

    expect(view.whyItMatters).toBeUndefined();
    expect(view.howToFix).toBeUndefined();
    expect(view.confidence).toBeUndefined();
    expect(view.line).toBeUndefined();
  });
});

describe("snippet handling", () => {
  const issueFixture = (snippet?: string): FileIssue => ({
    message: "Function exceeds recommended length",
    severity: "Medium",
    category: "maintainability",
    line: 42,
    snippet,
  });

  const fileFixture = { name: "runner.py", path: "backend/app/runner.py" } as FileAnalysis;

  it("carries a real snippet through to the view", () => {
    const code = "41:     cmd = request.args.get(\"cmd\")\n42:     subprocess.run(cmd, shell=True)";

    expect(fromFileIssue(issueFixture(code), fileFixture).snippet).toBe(code);
  });

  // These are the exact two shapes found across the 523 cached scans in
  // backend/app/.cache/ — 271 findings carry the field and none carry code.
  it("drops the legacy placeholder that cached scans still contain", () => {
    expect(fromFileIssue(issueFixture("Line 481 indicates: Command Injection"), fileFixture).snippet)
      .toBeUndefined();
    expect(fromFileIssue(issueFixture("Line 7 indicates: SQL Injection"), fileFixture).snippet)
      .toBeUndefined();
  });

  it("treats an empty or whitespace snippet as absent", () => {
    for (const snippet of ["", "   ", undefined]) {
      expect(fromFileIssue(issueFixture(snippet), fileFixture).snippet).toBeUndefined();
    }
  });

  it("keeps code that merely starts with a number", () => {
    // A real snippet is always line-numbered, so it must not be mistaken for
    // the placeholder. "42: ..." has a colon and code after it; "Line 42"
    // does not.
    expect(fromFileIssue(issueFixture("42: return None"), fileFixture).snippet).toBe("42: return None");
    expect(fromFileIssue(issueFixture("Line 42"), fileFixture).snippet).toBeUndefined();
  });
});

describe("shortTitle", () => {
  it.each([
    ["High cyclomatic complexity (19): one function has many separate paths.", "High cyclomatic complexity (19)"],
    ["File is 782 lines with low cohesion (0.00 < 0.40). Its functions barely share state.", "File is 782 lines with low cohesion (0.00 < 0.40)"],
    ["Use of pickle.loads() detected which may allow unsafe deserialization.", "Use of pickle.loads() detected"],
    ["Dynamic argument to subprocess, no shell involved: check where the name comes from.", "Dynamic argument to subprocess, no shell involved"],
    // The name after the colon is the finding.
    ["Unused import: os.path", "Unused import: os.path"],
    ["Unused import: numpy as np", "Unused import: numpy as np"],
    ["Use of yaml.load() without a safe Loader detected, which may allow unsafe deserialization.", "Use of yaml.load() without a safe Loader detected"],
    ["Hardcoded value (key: a b c) found.", "Hardcoded value (key: a b c) found"],
  ])("%s", (whole, short) => { expect(shortTitle(whole)).toBe(short); });
});
