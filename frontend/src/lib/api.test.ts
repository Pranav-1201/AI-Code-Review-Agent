import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteAccount, deleteScan, getSession, listScans, signOut, startScan, startSignIn, watchScan,
} from "./api";

afterEach(() => vi.unstubAllGlobals());

it("marks every request that changes something, and no other", async () => {
  // The server refuses a change without this header (api_guard.SessionGuard).
  const fetchMock = vi.fn(async () => new Response('{"scan_id":"s","url":"u","scans":[]}'));
  vi.stubGlobal("fetch", fetchMock);
  const changes = [startScan("x"), startSignIn("/"), signOut(), deleteAccount(), deleteScan("s")];
  await Promise.all([...changes, listScans(), getSession()]);
  const marked = (fetchMock.mock.calls as unknown as [string, RequestInit?][])
    .map(([, init]) => (init?.headers as Record<string, string>)?.["X-Requested-With"] === "fetch");
  expect(marked).toEqual([true, true, true, true, true, false, false]);
});

/**
 * A scan waits its turn on the server. The page's time limit is for the scan,
 * not for the wait.
 */
describe("the time limit and the queue", () => {
  const MINUTE = 60_000;
  let source: { onmessage: (e: { data: string }) => void; onerror: () => void; close: () => void };
  const send = (status: object) => source.onmessage({ data: JSON.stringify(status) });
  const reply = (body: object, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", class {
      constructor() { source = this as never; }
      close() {}
    });
  });
  afterEach(() => vi.useRealTimers());

  async function start(poll?: () => Response) {
    vi.stubGlobal("fetch", vi.fn(async () => poll!()));
    const outcome = vi.fn();
    watchScan("s1", () => {}, new AbortController().signal).then(
      (value) => outcome("done", value), (err: Error) => outcome("failed", err.message));
    await vi.advanceTimersByTimeAsync(0);
    return outcome;
  }

  it("does not run while the scan waits, and does once it starts", async () => {
    const outcome = await start();
    send({ status: "queued", queue_position: 3 });
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(outcome).not.toHaveBeenCalled();

    send({ status: "analyzing" });
    await vi.advanceTimersByTimeAsync(11 * MINUTE);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(outcome).toHaveBeenCalledWith("failed", expect.stringMatching(/timed out/));
  });

  it("keeps following a waiting scan by polling when the stream closes", async () => {
    const replies = [{ status: "queued" }, { status: "analyzing" }, { status: "complete", result: { files: [] } }];
    const outcome = await start(() => reply(replies.shift()!));
    send({ status: "queued" });
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    source.onerror();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(outcome).toHaveBeenCalledWith("done", { status: "complete", result: { files: [] } });
  });

  it("shows the server's own words when a limit is reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      reply({ detail: "You have started 50 scans." }, 429, { "Retry-After": "80000" })));
    await expect(startScan("x")).rejects.toThrow("You have started 50 scans.");
  });
});
