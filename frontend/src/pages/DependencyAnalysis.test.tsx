/**
 * Phase 2 / C7. A scan of pallets/click showed "5 Up to Date" for five
 * packages whose versions were all unknown. Nothing had been compared.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import DependencyAnalysis from "./DependencyAnalysis";
import { dependencyState } from "@/lib/dependencies";
import type { Dependency } from "@/lib/types";

let dependencies: Dependency[] = [];
vi.mock("@/context/ScanContext", () => ({
  useScan: () => ({ currentReport: { dependencies } }),
}));

const dep = (over: Partial<Dependency>): Dependency => ({
  name: "pkg", version: "1.0", latestVersion: "1.0", isOutdated: false, riskLevel: "Low",
  vulnerabilities: [], vulnLookup: "checked", constraint: "", versionSource: "pinned", ...over,
});

const tile = (label: string) => screen.getByText(label).previousElementSibling?.textContent;

describe("dependencyState", () => {
  it.each([
    [{ isOutdated: true, latestVersion: "2.0" }, "outdated"],
    [{}, "current"],
    [{ version: "unknown" }, "unknown"],
    // npm packages: the version is known and the latest one is never looked up.
    [{ latestVersion: "unknown" }, "unknown"],
  ])("%o is %s", (over, expected) => {
    expect(dependencyState(dep(over))).toBe(expected);
  });
});

describe("DependencyAnalysis tiles", () => {
  beforeEach(() => { dependencies = []; });

  it("counts an unknown version as unknown, never as up to date", () => {
    dependencies = [
      dep({ name: "a", version: "unknown", vulnLookup: "skipped" }),
      dep({ name: "b", latestVersion: "unknown" }),
      dep({ name: "c" }),
    ];
    render(<DependencyAnalysis />);
    expect(tile("Up to Date")).toBe("1");
    expect(tile("Not Compared")).toBe("2");
  });

  it("does not print a version or a risk level it does not have", () => {
    dependencies = [dep({ name: "a", version: "unknown", latestVersion: "3.0", vulnLookup: "skipped" })];
    render(<DependencyAnalysis />);
    expect(screen.queryByText("vunknown")).not.toBeInTheDocument();
    expect(screen.getByText("version not pinned")).toBeInTheDocument();
    expect(screen.queryByText("Low")).not.toBeInTheDocument();
  });

  it("labels a build-time dependency", () => {
    dependencies = [dep({ name: "flit_core", scope: "build" })];
    render(<DependencyAnalysis />);
    expect(screen.getByText("build")).toBeInTheDocument();
  });
});
