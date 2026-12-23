import { act, render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ScanReport } from "@/lib/types";

const mockUseScan = vi.fn();
vi.mock("@/context/ScanContext", () => ({ useScan: () => mockUseScan() }));
const mockGetFileCode = vi.fn();
vi.mock("@/lib/api", () => ({ getFileCode: (...args: unknown[]) => mockGetFileCode(...args) }));

import FileAnalysis from "./FileAnalysis";

/**
 * J3. The page had no test file at all before this. These cover the two code
 * panes specifically: that the tab strip stopped claiming the engine
 * "improved" anything, and that a file with no suggested edits says which two
 * checks ran rather than rendering an unchanged file in silence.
 */

const WITH_EDITS = {
  name: "main.py",
  path: "src/main.py",
  language: "Python",
  score: 72,
  cyclomaticComplexity: 4,
  fileType: "production",
  issues: [],
  security: [],
  suggestions: [],
  explanation: "",
  original_code: 'def hello():\n    print("x")',
  improved_code: 'def hello() -> None:\n    """Hello."""\n    print("x")',
  patch: "--- a/src/main.py\n+++ b/src/main.py\n@@ -1 +1 @@\n-def hello():\n+def hello() -> None:",
  refactorChanges: [
    { kind: "return_hint", target: "function", name: "hello", line: 1, lineCount: 1 },
    { kind: "docstring", target: "function", name: "hello", line: 2, lineCount: 1 },
  ],
};

const WITHOUT_EDITS = {
  name: "clean.py",
  path: "src/clean.py",
  language: "Python",
  score: 95,
  cyclomaticComplexity: 1,
  fileType: "production",
  issues: [],
  security: [],
  suggestions: [],
  explanation: "",
  original_code: 'def done() -> None:\n    """Done."""\n    print("x")',
  improved_code: "",
  patch: null,
  refactorChanges: [],
};

function renderWith(files: unknown[]) {
  mockUseScan.mockReturnValue({
    currentReport: { id: "scan-1", files } as unknown as ScanReport,
  });
  return render(<FileAnalysis />);
}

describe("FileAnalysis code panes", () => {
  it("labels the pane for what the engine actually does", () => {
    renderWith([WITH_EDITS]);

    expect(screen.getByRole("tab", { name: "Suggested edits" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Improved" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Patch" })).not.toBeInTheDocument();
  });

  it("offers the what-changed tab for a file that has edits", () => {
    renderWith([WITH_EDITS]);

    expect(screen.getByRole("tab", { name: "What changed" })).toBeInTheDocument();
  });

  it("explains the empty state for a file with no suggested edits", () => {
    renderWith([WITHOUT_EDITS]);

    // Radix activates a tab on mousedown/focus, never on a synthetic click —
    // fireEvent.click leaves the original tab mounted and the assertion below
    // then fails against the wrong panel.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Suggested edits" }));

    expect(screen.getByText(/Nothing to suggest here/i)).toBeInTheDocument();
    expect(screen.getByText(/not a clean bill of health/i)).toBeInTheDocument();
  });

  it("hides the what-changed tab when there is neither a change list nor a diff", () => {
    renderWith([WITHOUT_EDITS]);

    expect(screen.queryByRole("tab", { name: "What changed" })).not.toBeInTheDocument();
  });
});

/**
 * The stored report has no code in it, so the page asks for the file it shows.
 */
describe("FileAnalysis code on demand", () => {
  const slim = (path: string, edits = 0) => ({
    ...WITHOUT_EDITS, name: path, path, original_code: "", codeOnDemand: true,
    suggestedEditCount: edits,
  });

  it("asks for the open file only, and shows it", async () => {
    mockGetFileCode.mockReset().mockResolvedValue({ original_code: "first = 1" });
    renderWith([slim("a.py", 2), slim("b.py")]);

    expect(screen.getByRole("status")).toHaveTextContent("Loading code");
    expect(await screen.findByRole("tab", { name: "What changed" })).toBeInTheDocument();
    expect(document.body).toHaveTextContent("first = 1");
    expect(mockGetFileCode.mock.calls.map((c) => c.slice(0, 2))).toEqual([["scan-1", "a.py"]]);
  });

  it("never shows a late answer under another file's name", async () => {
    const answers: Record<string, (code: object) => void> = {};
    mockGetFileCode.mockReset().mockImplementation(
      (_id: string, path: string) => new Promise((resolve) => { answers[path] = resolve; }));
    renderWith([slim("a.py"), slim("b.py")]);
    fireEvent.click(screen.getByRole("button", { name: /b\.py/ }));

    await act(async () => answers["a.py"]({ original_code: "from_a = 1" }));
    expect(document.body).not.toHaveTextContent("from_a");
    await act(async () => answers["b.py"]({ original_code: "from_b = 1" }));
    expect(document.body).toHaveTextContent("from_b = 1");
  });

  it("says when the code could not be loaded, and tries again", async () => {
    mockGetFileCode.mockReset()
      .mockRejectedValueOnce(new Error("File not found in this scan."))
      .mockResolvedValue({ original_code: "back = 1" });
    renderWith([slim("a.py")]);

    expect(await screen.findByRole("alert")).toHaveTextContent("File not found in this scan.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("tab", { name: "Original" })).toBeInTheDocument();
    expect(document.body).toHaveTextContent("back = 1");
  });
});
