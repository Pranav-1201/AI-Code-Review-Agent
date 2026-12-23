/**
 * Phase 2 / C5. The page showed "Max CC 7" beside a warning about a function
 * with complexity 35: the tile took the maximum of the per-file averages.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import CodeQuality from "./CodeQuality";

const file = (path: string, average: number, worst: number) => ({
  name: path, path, fileType: "production", language: "Python", score: 80,
  cyclomaticComplexity: average, maxCyclomaticComplexity: worst,
  linesOfCode: 10, documentationCoverage: 50, issues: [], security: [], duplicates: [],
});

vi.mock("@/context/ScanContext", () => ({
  useScan: () => ({
    currentReport: {
      files: [file("many_small.py", 7, 8), file("one_monster.py", 3, 35)],
      summary: { avg_score: 80, avg_cyclomatic_complexity: 5, avg_documentation_coverage: 50 },
    },
  }),
}));

describe("CodeQuality complexity", () => {
  it("reports the worst function as the maximum", () => {
    render(<CodeQuality />);
    expect(screen.getByText("Max CC").previousElementSibling).toHaveTextContent("35");
  });

  it("ranks files by their worst function", () => {
    render(<CodeQuality />);
    const ranked = screen.getAllByText(/^CC: /).map((el) => el.textContent);
    expect(ranked).toEqual(["CC: 35", "CC: 8"]);
  });
});
