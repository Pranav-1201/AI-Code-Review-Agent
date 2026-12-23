import { describe, expect, it } from "vitest";
import { filterFindings, groupFindings } from "./finding-groups";
import type { FindingView } from "./findings";

const finding = (title: string, severity: FindingView["severity"] = "Low", filePath = "a.py"): FindingView =>
  ({ title, severity, category: "style", filePath });

describe("groupFindings", () => {
  it("joins the same finding across files and measurements, and loses none", () => {
    const groups = groupFindings([
      finding("Complexity (35)"), finding("Complexity (12)", "Low", "b.py"),
      finding("Unused import: h11"), finding("Unused import: h2"),
    ]);
    expect(groups.map((g) => [g.title, g.items.length])).toEqual([
      ["Complexity", 2], ["Unused import: h11", 1], ["Unused import: h2", 1],
    ]);
  });

  it("keeps the exact words when every member has them", () => {
    expect(groupFindings([finding("Depth 3"), finding("Depth 3")])[0].title).toBe("Depth 3");
  });

  it("puts the worst first, then the most frequent", () => {
    const groups = groupFindings([
      finding("one"), finding("two"), finding("two"), finding("bad", "Critical"),
    ]);
    expect(groups.map((g) => g.title)).toEqual(["bad", "two", "one"]);
  });
});

describe("filterFindings", () => {
  const all = [finding("eval", "High", "src/x.py"), finding("exec", "Low", "src/y.py")];
  it("filters by severity, type and text in the message or path", () => {
    expect(filterFindings(all, { severity: "High" })).toHaveLength(1);
    expect(filterFindings(all, { category: "security" })).toHaveLength(0);
    expect(filterFindings(all, { text: " SRC/Y " })[0].title).toBe("exec");
    expect(filterFindings(all, {})).toHaveLength(2);
  });

  it("tells test files from the rest", () => {
    const mixed = [finding("a"), { ...finding("b"), inTests: true }];
    expect(filterFindings(mixed, { scope: "tests" }).map((f) => f.title)).toEqual(["b"]);
    expect(filterFindings(mixed, { scope: "production" }).map((f) => f.title)).toEqual(["a"]);
  });
});
