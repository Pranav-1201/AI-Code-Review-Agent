/**
 * F10 — the scanner must say which languages it analyses before a user
 * spends a clone finding out. B6 gives them the answer afterwards; this is
 * the half that gives it beforehand.
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RepositoryScanner from "./RepositoryScanner";
import { SUPPORTED_LANGUAGES } from "@/lib/languages";

const triggerScan = vi.hoisted(() => vi.fn());
vi.mock("@/context/ScanContext", () => ({
  useScan: () => ({
    triggerScan,
    loadDemo: vi.fn(),
    isScanning: false,
    scanError: null,
    scanStatus: null,
  }),
}));

function renderScanner() {
  return render(
    <MemoryRouter>
      <RepositoryScanner />
    </MemoryRouter>
  );
}

describe("RepositoryScanner — stating the analysis boundary", () => {
  it("names every supported language on the page", () => {
    renderScanner();
    for (const language of SUPPORTED_LANGUAGES) {
      expect(
        screen.getByText(language, { exact: true })
      ).toBeInTheDocument();
    }
  });

  it("says other languages are skipped rather than implying full coverage", () => {
    renderScanner();
    expect(
      screen.getByText(/other languages are skipped/i)
    ).toBeInTheDocument();
  });
});

describe("RepositoryScanner: scanning one commit", () => {
  const fill = (commit: string) => {
    renderScanner();
    fireEvent.change(screen.getByPlaceholderText(/github.com/), {
      target: { value: "https://github.com/a/b" },
    });
    fireEvent.change(screen.getByLabelText(/Commit/), { target: { value: commit } });
    return screen.getByRole("button", { name: "Scan" });
  };

  it("sends a full SHA with the scan", () => {
    fireEvent.click(fill("a1".repeat(20)));
    expect(triggerScan).toHaveBeenCalledWith("https://github.com/a/b", "a1".repeat(20));
  });

  it("does not start with a short SHA, and says why", () => {
    expect(fill("a1b2c3d")).toBeDisabled();
    expect(screen.getByText(/all 40 characters/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Commit/)).toHaveAttribute("aria-invalid", "true");
  });
});
