import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteAccount, deleteScan, getSession, listScans, resolveApiKey, signOut, startScan, startSignIn, streamUrl, watchScan,
} from "./api";

// D36: the key reaches a deployed browser at runtime through /config.js, which
// sets window.__ACRA_CONFIG__. VITE_API_KEY is only a local-development
// fallback. Both are reset after every test so no case leaks into another.
afterEach(() => {
  delete window.__ACRA_CONFIG__;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("resolveApiKey: runtime config before build-time env", () => {
  it("prefers the runtime key served by /config.js", () => {
    vi.stubEnv("VITE_API_KEY", "build-time-key");
    window.__ACRA_CONFIG__ = { apiKey: "runtime-key" };
    expect(resolveApiKey()).toBe("runtime-key");
  });

  it("falls back to VITE_API_KEY when the runtime key is empty", () => {
    // The static public/config.js that vite dev, vite preview and Playwright
    // serve sets no key; local development must keep working from the env.
    vi.stubEnv("VITE_API_KEY", "build-time-key");
    window.__ACRA_CONFIG__ = { apiKey: "" };
    expect(resolveApiKey()).toBe("build-time-key");
  });

  it("falls back to VITE_API_KEY when /config.js never loaded", () => {
    vi.stubEnv("VITE_API_KEY", "build-time-key");
    expect(resolveApiKey()).toBe("build-time-key");
  });

  it("returns an empty string when neither source has a key", () => {
    vi.stubEnv("VITE_API_KEY", "");
    expect(resolveApiKey()).toBe("");
  });

  it("reads at call time, so a key set after import is still used", () => {
    vi.stubEnv("VITE_API_KEY", "");
    expect(resolveApiKey()).toBe("");
    window.__ACRA_CONFIG__ = { apiKey: "late-key" };
    expect(resolveApiKey()).toBe("late-key");
  });
});

describe("requests carry the resolved key", () => {
  function stubFetch() {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("sends the runtime key as X-API-Key", async () => {
    const fetchMock = stubFetch();
    window.__ACRA_CONFIG__ = { apiKey: "runtime-key" };
    await listScans();
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-API-Key"]).toBe("runtime-key");
  });

  it("sends no X-API-Key header when there is no key", async () => {
    const fetchMock = stubFetch();
    vi.stubEnv("VITE_API_KEY", "");
    await listScans();
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).not.toHaveProperty("X-API-Key");
  });

  it("puts the runtime key on the stream URL, URL-encoded", () => {
    // EventSource cannot set headers, so the stream is the one place the key
    // travels in the query string (api_guard.is_stream_path).
    window.__ACRA_CONFIG__ = { apiKey: 'a"b\\c<d&e' };
    const url = new URL(streamUrl("scan-1"), "http://localhost");
    expect(url.searchParams.get("api_key")).toBe('a"b\\c<d&e');
  });

  it("leaves the stream URL bare when there is no key", () => {
    vi.stubEnv("VITE_API_KEY", "");
    expect(streamUrl("scan-1")).not.toContain("api_key");
  });
});

it("marks every request that changes something, and no other", async () => {
  // The server refuses a change without this header (api_guard.SessionGuard).
  const fetchMock = vi.fn(async () => new Response('{"scan_id":"s","url":"u","scans":[]}'));
  vi.stubGlobal("fetch", fetchMock);
  const changes = [startScan("x"), startSignIn("/"), signOut(), deleteAccount(), deleteScan("s")];
  await Promise.all([...changes, listScans(), getSession()]);
  const marked = (fetchMock.mock.calls as unknown as [string, RequestInit][])
    .map(([, init]) => (init.headers as Record<string, string>)["X-Requested-With"] === "fetch");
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
