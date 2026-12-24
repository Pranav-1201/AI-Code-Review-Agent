import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SUPPORTED_LANGUAGES } from "@/lib/languages";
import { dependencyState } from "@/lib/dependencies";
import { myScanIds, rememberScan } from "@/lib/my-scans";
import Example from "./Example";
import Home from "./Home";
import MyScans from "./MyScans";
import RepoLatest from "./RepoLatest";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const fetchMock = vi.fn();

function open(address: string) {
  const router = createMemoryRouter([
    { path: "/", element: <Home /> }, { path: "/scans", element: <MyScans /> },
    { path: "/repo/*", element: <RepoLatest /> }, { path: "/example/:name", element: <Example /> },
    { path: "/r/:id", element: <p>the report</p> },
  ], { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("the scan form", () => {
  const fill = (commit = "") => {
    const router = open("/");
    fireEvent.change(screen.getByLabelText("Repository address"), { target: { value: "https://github.com/a/b" } });
    fireEvent.change(screen.getByLabelText(/Commit/), { target: { value: commit } });
    return router;
  };

  it("says which languages it reads before a scan, and that the others are skipped", () => {
    open("/");
    const line = screen.getByText(/Files in other languages are skipped/);
    for (const language of SUPPORTED_LANGUAGES) expect(line).toHaveTextContent(language);
  });

  it("sends the commit, goes to the scan's address and remembers it", async () => {
    fetchMock.mockImplementation(() => json({ scan_id: id(1) }));
    const router = fill("a1".repeat(20));
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/r/${id(1)}`));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ repo_path: "https://github.com/a/b", commit: "a1".repeat(20) });
    expect(myScanIds()).toEqual([id(1)]);
  });

  it("does not start with a short SHA, and says why", () => {
    fill("a1b2c3d");
    expect(screen.getByRole("button", { name: "Scan" })).toBeDisabled();
    expect(screen.getByLabelText(/Commit/)).toHaveAccessibleDescription(/all 40 characters/);
  });

  it("stays and gives the server's reason when a scan is refused", async () => {
    fetchMock.mockImplementation(() => json({ detail: "Host 'x' is not an allowed git host." }, 422));
    const router = fill();
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not an allowed git host");
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByRole("button", { name: "Scan" })).toBeEnabled();
  });
});

describe("my scans", () => {
  it("asks for this browser's scans only, and each opens its report", async () => {
    rememberScan(id(1));
    rememberScan(id(2));
    fetchMock.mockImplementation(() => json({ scans: [
      { id: id(2), repo: "https://github.com/a/new", status: "queued" },
      { id: id(1), repo: "https://github.com/a/old", status: "complete", health_score: 81, issues_found: 1, files_analyzed: 3, expired: true },
    ] }));
    open("/scans");
    expect(await screen.findByRole("link", { name: /a\/old.*1 finding in 3 files, report deleted/ })).toHaveAttribute("href", `/r/${id(1)}`);
    expect(screen.getByRole("link", { name: /a\/new.*not finished/ })).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toContain(`/scans?ids=${id(2)},${id(1)}`);

    fireEvent.click(screen.getByRole("button", { name: "Remove a/old from this list" }));
    expect(screen.queryByRole("link", { name: /a\/old/ })).toBeNull();
    expect(myScanIds()).toEqual([id(2)]);
  });

  it("asks nothing when there are none", async () => {
    open("/scans");
    expect(await screen.findByText(/No scans yet/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the newest report of a repository", () => {
  it("opens it", async () => {
    fetchMock.mockImplementation(() => json({ scan_id: id(3) }));
    const router = open("/repo/gitlab.com/g/s/r");
    expect(await screen.findByText("the report")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/r/${id(3)}`);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/repo\/gitlab\.com\/g\/s\/r$/);
  });

  it("offers a scan when there is none", async () => {
    fetchMock.mockImplementation(() => json({ detail: "no" }, 404));
    open("/repo/github.com/a/b");
    expect(await screen.findByRole("button", { name: "Scan it now" })).toBeInTheDocument();
  });
});

it("an unknown example asks the server for nothing", () => {
  open("/example/..%2Fsecret");
  expect(screen.getByRole("heading", { name: "No such example" })).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("dependencyState", () => {
  it.each([
    [{ isOutdated: true, latestVersion: "2.0" }, "outdated"],
    [{}, "current"],
    [{ version: "unknown" }, "unknown"],
    // npm packages: the version is known and the latest one is never looked up.
    [{ latestVersion: "unknown" }, "unknown"],
  ])("%o is %s", (over, expected) => {
    expect(dependencyState({ version: "1.0", latestVersion: "1.0", isOutdated: false, ...over })).toBe(expected);
  });
});
