/** The sections' own rules. Report.test.tsx covers the page around them. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getFileCode = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), getFileCode }));

import { mapApiResponse } from "@/lib/response-mapper";
import type { WireFile, WireReport } from "@/lib/wire-types";
import { DependenciesSection } from "./DependenciesSection";
import { FilesSection } from "./FilesSection";
import { StructureSection } from "./StructureSection";
import { SummarySection } from "./SummarySection";

const report = (wire: WireReport) => mapApiResponse(wire, "https://github.com/acme/widget", "scan-1");
const show = (element: ReactNode, address = "/r/scan-1") => {
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: [address] });
  return render(<RouterProvider router={router} />);
};
const file = (path: string, over: Partial<WireFile> = {}): WireFile =>
  ({ file_path: path, score: 80, language: "Python", ...over });

beforeEach(() => { getFileCode.mockReset(); });

describe("summary", () => {
  it("shows the parts of the score with their weights, so the whole can be checked", () => {
    show(<SummarySection report={report({
      repository_summary: { health_score: 53, average_quality_score: 90.56, avg_documentation_coverage: 12, avg_cyclomatic_complexity: 9 },
      file_reports: [file("a.py")],
    })} />);
    const parts = screen.getAllByText(/% of the score/).map((el) => el.closest("div")!.textContent);
    expect(parts).toEqual([
      "Maintainability 35% of the score91", "Security 25% of the score100",
      "Documentation 20% of the score12", "Simplicity 20% of the score73",
    ]);
  });

  it("starts with production files and leaves test files out", () => {
    show(<SummarySection report={report({ file_reports: [
      file("a.py", { issues: [{ message: "real problem", severity: "Low" }] }),
      file("test_a.py", { file_type: "test", issues: [{ message: "test problem", severity: "High" }] }),
    ] })} />);
    expect(screen.getByText("real problem")).toBeInTheDocument();
    expect(screen.queryByText("test problem")).toBeNull();
  });

  it("shows three things to fix, and folds the rest", () => {
    const { container } = show(<SummarySection report={report({ file_reports: [
      file("a.py", { issues: ["one", "two", "three", "four"].map((message) => ({ message, severity: "Low" })) }),
    ] })} />);
    expect(container.querySelectorAll("ol > li")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "See all 4 findings" })).toBeInTheDocument();
    expect(container.querySelectorAll("details")).toHaveLength(3);
    expect(container.querySelectorAll("details[open]")).toHaveLength(0);
  });

  it("says that findings are critical, also when only tests have them", () => {
    const bad = { issues: [{ message: "bad", severity: "Critical" }] };
    const { unmount } = show(<SummarySection report={report({ file_reports: [file("test_a.py", { file_type: "test", ...bad })] })} />);
    expect(screen.getByText("1 finding in 1 file. 1 is critical, in test files only.")).toBeInTheDocument();
    unmount();
    show(<SummarySection report={report({ file_reports: [file("a.py", bad)] })} />);
    expect(screen.getByText("1 finding in 1 file. 1 is critical.")).toBeInTheDocument();
  });

  it("does not fold away a known vulnerability", () => {
    show(<SummarySection report={report({ file_reports: [file("a.py")], dependencies: [
      { name: "bad", version: "1.0", vuln_lookup: "checked", vulnerabilities: [{ id: "CVE-1", severity: "High" }] }] })} />);
    expect(screen.getByRole("link", { name: "1 package with known vulnerabilities" }).closest("details")).toBeNull();
  });

  it("gives whole addresses in the badge", () => {
    show(<SummarySection report={report({ file_reports: [file("a.py")] })} />);
    expect(screen.getByText(/^\[!\[code health\]/).textContent).toMatch(
      /^\[!\[code health\]\(https?:\/\/.+\/badge\/github\.com\/acme\/widget\.svg\)\]\(https?:\/\/.+\/repo\/github\.com\/acme\/widget\)$/);
  });

  it("states a change, and why it may not be the repository's", () => {
    show(<SummarySection report={report({
      file_reports: [file("a.py")],
      changes: {
        previous: { commit_sha: "b".repeat(40), health_score: 70 }, unreliable: ["analyzer"],
        new: [{ file: "a.py", line: 4, type: "security", severity: "High", message: "exec used" }], new_count: 60,
        gone: [], gone_count: 0,
      },
    })} />);
    expect(screen.getByText("60 new findings")).toBeInTheDocument();
    expect(screen.getByText("0 findings no longer reported")).toBeInTheDocument();
    expect(screen.getByText("The first 1 of 60, the worst first.")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/different versions of the analyzer/);
  });
});

describe("structure", () => {
  it("ranks files by their worst function, not by their average", () => {
    show(<StructureSection report={report({ file_reports: [
      file("many_small.py", { cyclomatic_complexity: 7, max_cyclomatic_complexity: 8 }),
      file("one_monster.py", { cyclomatic_complexity: 3, max_cyclomatic_complexity: 35 }),
    ] })} />);
    expect(screen.getAllByTitle(/complexity/).map((el) => el.title)).toEqual(
      ["one_monster.py: complexity 35", "many_small.py: complexity 8"]);
  });
});

describe("dependencies", () => {
  it("does not say that nothing was found when nothing could be checked", () => {
    show(<DependenciesSection report={report({ dependencies: [{ name: "a", version: "unknown", vuln_lookup: "unreachable" }] })} />);
    expect(screen.getByText("1 package. None could be checked for known vulnerabilities.")).toBeInTheDocument();
    expect(screen.queryByText(/No known vulnerabilities/)).toBeNull();
  });

  it("calls a complete lookup complete, whether or not the versions were compared", () => {
    // npm: the newest version is never looked up.
    show(<DependenciesSection report={report({ dependencies: [
      { name: "a", version: "1.0", latest_version: "unknown", vuln_lookup: "checked" },
      { name: "b", version: "1.0", latest_version: "unknown", vuln_lookup: "checked" }] })} />);
    expect(screen.getByText("No known vulnerabilities were found in 2 packages.")).toBeInTheDocument();
  });

  it("counts an outdated package whose lookup failed as not checked", () => {
    show(<DependenciesSection report={report({ dependencies: [
      { name: "a", version: "1.0", latest_version: "2.0", is_outdated: true, vuln_lookup: "unreachable" },
      { name: "b", version: "1.0", latest_version: "1.0", vuln_lookup: "checked" }] })} />);
    expect(screen.getByText("No known vulnerabilities were found in 2 packages. 1 could not be checked. 1 is outdated.")).toBeInTheDocument();
  });

  it("shows the packages with a problem, and folds the others", () => {
    show(<DependenciesSection report={report({ dependencies: [
      { name: "bad", version: "1.0", latest_version: "1.0", vuln_lookup: "checked", vulnerabilities: [{ id: "CVE-1", severity: "High" }] },
      { name: "fine", version: "1.0", latest_version: "1.0", vuln_lookup: "checked" },
    ] })} />);
    expect(screen.getByText("1 of 2 packages has known vulnerabilities.")).toBeInTheDocument();
    expect(screen.getByText("fine").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("bad").closest("details")).toBeNull();
  });

  it("claims no result it does not have", () => {
    show(<DependenciesSection report={report({ dependencies: [
      { name: "a", version: "unknown", latest_version: "3.0", vuln_lookup: "skipped", scope: "build", risk_level: "Low" },
      { name: "b", version: "1.0", latest_version: "unknown", vuln_lookup: "checked" },
      { name: "c", version: "1.0", latest_version: "1.0", vuln_lookup: "checked" },
    ] })} />);
    expect(screen.getByText("No known vulnerabilities were found in 3 packages. 1 could not be checked.")).toBeInTheDocument();
    expect(screen.getByText(/1 up to date, 2 not compared/)).toBeInTheDocument();
    expect(screen.getByText("version not pinned")).toBeInTheDocument();
    expect(screen.getByText("not checked, no exact version")).toBeInTheDocument();
    expect(screen.getByText("build")).toBeInTheDocument();
    expect(screen.queryByText("Low")).toBeNull();
  });
});

describe("files", () => {
  const edited = file("main.py", {
    original_code: "def hello():\n    print('x')", improved_code: "def hello() -> None:\n    print('x')",
    patch: "--- a\n+++ b\n", refactor_changes: [{ kind: "return_hint", target: "function", name: "hello", line: 1 }],
  });
  const slim = (path: string, edits = 0) => file(path, { code_on_demand: true, suggested_edit_count: edits });
  const files = (...list: WireFile[]) =>
    show(<FilesSection report={report({ file_reports: list })} />, `/r/scan-1?view=files&file=${list[0].file_path}`);

  it("shows the list alone, then one file alone, and the way back", () => {
    show(<FilesSection report={report({ file_reports: [file("a.py"), file("b.py")] })} />);
    expect(screen.queryByText("About this file")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search files"), { target: { value: "b" } });
    fireEvent.click(screen.getByRole("link", { name: /b\.py/ }));
    expect(screen.getByRole("heading", { name: "b.py" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Search files")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "All files" }));
    expect(screen.getByLabelText("Search files")).toHaveValue("b");
  });

  it("names the panes for what the engine does", () => {
    files(edited);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Original", "Suggested edits", "What changed"]);
  });

  it("does not call a file without suggestions clean", () => {
    files(file("clean.py", { original_code: "x = 1" }));
    expect(screen.queryByRole("tab", { name: "What changed" })).toBeNull();
    // Radix opens a tab on mousedown, not on a synthetic click.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Suggested edits" }));
    expect(screen.getByText(/not a clean bill of health/i)).toBeInTheDocument();
  });

  it("renders the explanation as markdown and says who wrote it", () => {
    files(file("a.py", { explanation: "This is **important**.", explanation_source: "deterministic" }));
    expect(screen.getByText("important").tagName).toBe("STRONG");
    expect(screen.getByText("Worded by rules")).toBeInTheDocument();
  });

  it("asks for the open file only", async () => {
    getFileCode.mockResolvedValue({ original_code: "first = 1" });
    files(slim("a.py", 2), slim("b.py"));
    expect(await screen.findByRole("tab", { name: "What changed" })).toBeInTheDocument();
    expect(getFileCode.mock.calls.map((call) => call.slice(0, 2))).toEqual([["scan-1", "a.py"]]);
  });

  it("never shows a late answer under another file's name", async () => {
    const answers: Record<string, (code: object) => void> = {};
    getFileCode.mockImplementation((_id: string, path: string) => new Promise((resolve) => { answers[path] = resolve; }));
    files(slim("a.py"), slim("b.py"));
    fireEvent.click(screen.getByRole("link", { name: "All files" }));
    fireEvent.click(screen.getByRole("link", { name: /b\.py/ }));
    await vi.waitFor(() => expect(answers["b.py"]).toBeDefined());
    await act(async () => answers["a.py"]({ original_code: "from_a = 1" }));
    expect(document.body).not.toHaveTextContent("from_a");
    await act(async () => answers["b.py"]({ original_code: "from_b = 1" }));
    expect(document.body).toHaveTextContent("from_b = 1");
  });

  it("says when the code could not be loaded, and tries again", async () => {
    getFileCode.mockRejectedValueOnce(new Error("File not found in this scan.")).mockResolvedValue({ original_code: "back = 1" });
    files(slim("a.py"));
    expect(await screen.findByRole("alert")).toHaveTextContent("File not found in this scan.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("back = 1")).toBeInTheDocument();
  });
});
