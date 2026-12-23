import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Report from "./Report";
import { ThemeProvider } from "@/context/ThemeContext";

const ID = "00000000-0000-4000-8000-000000000001";
const SHA = "abcdef0123".repeat(4);

const issue = (message: string, over = {}) =>
  ({ message, severity: "Low", type: "style", line: 3, how_to_fix: `Fix ${message}`, ...over });

const result = {
  repository_summary: { health_score: 72, files_analyzed: 2, average_quality_score: 80 },
  commit_sha: SHA, scanned_at: "2026-01-02T00:00:00+00:00",
  file_reports: [
    { file_path: "src/a/__init__.py", score: 50, language: "Python", code_on_demand: true,
      issues: [issue("eval used", { severity: "High", type: "security" }), ...Array.from({ length: 12 }, () => issue("Nested loop (2)"))] },
    { file_path: "src/b/__init__.py", score: 90, language: "Python", issues: [issue("Nested loop (3)")] },
  ],
  dependencies: [{ name: "left-pad", version: "1.0.0", vuln_lookup: "unreachable" }],
  duplicates: Array.from({ length: 60 }, (_, i) => ({ file1: `x${i}.py`, file2: `y${i}.py`, similarity: 60 })),
  duplicate_count: 900,
};
const complete = { status: "complete", progress: 100, repo: "https://github.com/acme/widget", result };

function answer(body: unknown, status = 200) {
  const mock = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve(new Response(JSON.stringify(body), { status })));
  vi.stubGlobal("fetch", mock);
  return mock;
}

function open(address = `/r/${ID}`) {
  const router = createMemoryRouter(
    [{ path: "/r/:id", element: <Report /> }, { path: "/", element: <p>home</p> }],
    { initialEntries: [address] });
  render(<ThemeProvider><RouterProvider router={router} /></ThemeProvider>);
  return router;
}

beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
afterEach(() => vi.unstubAllGlobals());

describe("a report at its address", () => {
  it("renders from the address alone, with commit and repository", async () => {
    answer(complete);
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "acme/widget" })).toBeInTheDocument();
    expect(screen.getByText(SHA.slice(0, 7))).toBeInTheDocument();
    await waitFor(() => expect(document.title).toMatch(/^acme\/widget/));
  });

  it("states the count, groups the same finding, and names whole paths", async () => {
    answer(complete);
    open(`/r/${ID}?view=findings`);
    expect(await screen.findByText("14 findings, 2 kinds.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "src/a/__init__.py:3" });
    expect(link).toHaveAttribute("href", `https://github.com/acme/widget/blob/${SHA}/src/a/__init__.py#L3`);
    expect(screen.getByText(/13 times in 2 files/)).toBeInTheDocument();
  });

  it("keeps the filter in the address", async () => {
    answer(complete);
    const router = open(`/r/${ID}?view=findings`);
    fireEvent.change(await screen.findByLabelText("Severity"), { target: { value: "High" } });
    expect(screen.getByText("1 of 14 findings match, 1 kind.")).toBeInTheDocument();
    expect(router.state.location.search).toBe("?view=findings&severity=High");
  });

  it("opens the file the address names and loads its code", async () => {
    const mock = answer(complete);
    mock.mockImplementation((url: string) => Promise.resolve(new Response(JSON.stringify(
      url.includes("/file?") ? { original_code: "print('hi')" } : complete))));
    open(`/r/${ID}?view=files&file=src/a/__init__.py`);
    expect(await screen.findByText("print('hi')")).toBeInTheDocument();
  });

  it("does not call an unavailable lookup clean", async () => {
    answer(complete);
    open(`/r/${ID}?view=dependencies`);
    expect(await screen.findByText("vulnerability lookup unavailable")).toBeInTheDocument();
    expect(screen.queryByText("no known vulnerabilities")).toBeNull();
  });

  it("shows a few duplicates and states how many there are", async () => {
    answer(complete);
    open(`/r/${ID}?view=structure`);
    expect(await screen.findByText(/900 pairs of files share code. The 50 most similar are listed/)).toBeInTheDocument();
    expect(screen.getAllByText(/x\d+\.py/)).toHaveLength(10);
  });

  it("prints every finding with its explanation", async () => {
    answer(complete);
    open();
    await screen.findByRole("heading", { level: 1 });
    fireEvent(window, new Event("beforeprint"));
    expect(screen.getAllByText("Fix Nested loop (2)")).toHaveLength(12);
    fireEvent(window, new Event("afterprint"));
    expect(screen.queryByText("Fix Nested loop (2)")).toBeNull();
  });
});

describe("an address without a report", () => {
  it("offers a new scan of the same commit when the report was deleted", async () => {
    const mock = answer({ status: "complete", progress: 100, result: null, expired: true,
      repo: "https://github.com/acme/widget", commit_sha: SHA,
      summary: { health_score: 61, files_analyzed: 4, issues_found: 9 } });
    const router = open();
    const button = await screen.findByRole("button", { name: "Scan this commit again" });
    expect(screen.getByText(/score of 61 and 9 findings in 4 files/)).toBeInTheDocument();
    mock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ scan_id: "new" }))));
    fireEvent.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/r/new"));
    const post = mock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(post![1]!.body as string)).toEqual({ repo_path: "https://github.com/acme/widget", commit: SHA });
  });

  it("says that an unknown address has no report", async () => {
    answer({ detail: "Scan not found." }, 404);
    open();
    expect(await screen.findByRole("heading", { name: "No report here" })).toBeInTheDocument();
  });

  it("gives the reason of a failed scan", async () => {
    answer({ status: "error", progress: 100, error: "The repository was not found.", repo: "https://github.com/a/b" });
    open();
    expect(await screen.findByText("The repository was not found.")).toBeInTheDocument();
  });

  it("can try again after the server was unreachable", async () => {
    answer({ detail: "down" }, 503);
    open();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/down/)).toBeInTheDocument();
    answer(complete);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "acme/widget" })).toBeInTheDocument();
  });

  it("follows a scan that is still waiting", async () => {
    vi.stubGlobal("EventSource", undefined);
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(
      ++calls < 3 ? { status: "queued", stage: "queued", progress: 0, queue_position: 2, repo: complete.repo } : complete)))));
    open();
    expect(await screen.findByText("Waiting: number 2 in the queue")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "acme/widget" }, { timeout: 4000 })).toBeInTheDocument();
  });
});
