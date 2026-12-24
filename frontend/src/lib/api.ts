import type { WireReport, WireFile, WireFileCode, WireScanRow, WireScanStatus } from "./wire-types";

type ScanResult = WireReport | WireFile[];

// The API is on the page's own origin, behind /api: Caddy in production, Vite's
// proxy in development. The session cookie depends on that.
export const API_BASE = (import.meta.env.VITE_API_BASE ?? "/api")
  .replace(/\/+$/, "");

// Sent as X-API-Key when the backend has API_KEY configured.
//
// CAVEAT, deliberately accepted: anything inlined into a static bundle is
// readable by anyone who loads the page. This key raises the cost of drive-by
// abuse of the expensive /scan route (which clones repositories); it is NOT a
// per-user secret. Real multi-user auth needs a login + short-lived token flow
// — roadmap item G. Leave VITE_API_KEY unset for local dev, where the backend
// also leaves API_KEY unset and the API is open.
//
// Resolved at CALL time, from two sources in order (D36):
//   1. window.__ACRA_CONFIG__.apiKey, set by /config.js. A deployed web
//      container renders that file from its own API_KEY on each request
//      (config.js.template + Caddy templates). This is how a published image,
//      which is public and so can never carry a key, still sends one.
//   2. import.meta.env.VITE_API_KEY, inlined at build time. Local development
//      only: the static default public/config.js sets no key.
// Call time rather than module load mirrors api_guard's env-at-call-time rule,
// and is what lets tests change the key without re-importing this module.
export function resolveApiKey(): string {
  const runtime = window.__ACRA_CONFIG__?.apiKey;
  if (typeof runtime === "string" && runtime !== "") return runtime;
  return import.meta.env.VITE_API_KEY ?? "";
}

// Longer than the server's own limit for a scan (SCAN_TIMEOUT_SECONDS, default
// 10 minutes), so the server's explanation arrives before this gives up.
const SCAN_TIMEOUT_MS = 12 * 60 * 1000;
const POLL_REQUEST_TIMEOUT_MS = 15_000;  // per-request timeout (15s)

// Every request goes through this so a newly added call cannot forget the key.
function apiHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const key = resolveApiKey();
  if (key) headers["X-API-Key"] = key;
  return headers;
}

// A request that changes something. The server refuses one without this header,
// which a page of another site cannot send.
async function change(method: "POST" | "DELETE", path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers: apiHeaders({ "X-Requested-With": "fetch", ...(body ? { "Content-Type": "application/json" } : {}) }),
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("The server cannot be reached. Check your connection and try again.");
  }
  if (!response.ok) throw new ApiError(await extractErrorMessage(response), response.status);
  return response;
}

// EventSource cannot set headers, so the stream URL carries the key in the
// query string — the one place the backend accepts it (api_guard.is_stream_path).
// Exported for the tests in api.test.ts; not part of the page-facing API.
export function streamUrl(scanId: string): string {
  const base = `${API_BASE}/scan/${encodeURIComponent(scanId)}/stream`;
  const key = resolveApiKey();
  return key ? `${base}?api_key=${encodeURIComponent(key)}` : base;
}

// Helper: extract a readable error from a failed response
async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json();
    // FastAPI reports a rejected field as a list of { loc, msg }.
    const detail = Array.isArray(body?.detail)
      ? body.detail.map((d: { msg?: string }) => d?.msg).filter(Boolean).join("; ")
      : body?.detail;
    return detail || body?.message || body?.error || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status} ${response.statusText}`;
  }
}

// Start Scan
export async function startScan(repoUrl: string, commit?: string): Promise<string> {
  const response = await change("POST", "/scan", { repo_path: repoUrl, commit: commit || undefined });
  const data = await response.json();

  if (!data?.scan_id) {
    throw new Error("Backend did not return a scan_id. Check your /scan endpoint response shape.");
  }

  return data.scan_id;
}

/** The server answered with an error. `status` is the HTTP code. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Poll Scan Progress (with per-request timeout)
export async function getScanStatus(scanId: string, signal?: AbortSignal): Promise<WireScanStatus> {
  const controller = new AbortController();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", () => controller.abort(), { once: true });
  const timeoutId = setTimeout(() => controller.abort(), POLL_REQUEST_TIMEOUT_MS);

  let response: Response;

  try {
    response = await fetch(`${API_BASE}/scan/${encodeURIComponent(scanId)}`, {
      headers: apiHeaders(),
      signal: controller.signal,
    });
  } catch (err) {
    // Read structurally: an abort is a DOMException, which is not an Error
    // in every runtime this code meets (jsdom among them).
    const { name, message } = (err ?? {}) as { name?: string; message?: string };
    if (name === "AbortError") {
      throw new Error(`Poll request timed out after ${POLL_REQUEST_TIMEOUT_MS / 1000}s`);
    }
    throw new Error(`Network error while polling: ${message}`);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const reason = await extractErrorMessage(response);
    throw new ApiError(`Failed to get scan status: ${reason}`, response.status);
  }

  return response.json();
}

// Time a scan may run before the page gives up. Waiting in the queue does not
// count: the scan has not started, and the page shows its place in the queue.
function scanClock() {
  let startedAt = Date.now();
  return {
    see(status: WireScanStatus) {
      if (status.status === "queued") startedAt = Date.now();
    },
    remaining: () => startedAt + SCAN_TIMEOUT_MS - Date.now(),
  };
}

const timedOut = () => new Error(`Scan timed out after ${SCAN_TIMEOUT_MS / 60_000} minutes`);

// Poll a scan to completion, where a stream is not available.
async function pollScanResult(
  scanId: string,
  onProgress?: (status: WireScanStatus) => void,
  clock = scanClock(),
  signal?: AbortSignal,
) {
  while (true) {
    const status = await getScanStatus(scanId, signal);
    clock.see(status);
    if (clock.remaining() <= 0 && status.status !== "complete" && status.status !== "error") {
      throw timedOut();
    }

    if (onProgress) onProgress(status);

    if (status.status === "complete") return status.result;

    if (status.status === "error") {
      throw new Error(status.error ?? "The scan failed for an unknown reason.");
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

// Subscribe to a scan over Server-Sent Events (Item E). One long-lived
// connection replaces 2s polling. On ANY failure — no EventSource in the
// runtime, a proxy that strips the stream, or a backend without the endpoint
// (404) — we transparently fall back to polling the same scan_id, so behaviour
// is never worse than before. Each SSE frame is the same dict shape that
// getScanStatus returns, so downstream handling is identical.
function streamScanResult(
  scanId: string,
  onProgress?: (status: WireScanStatus) => void,
  signal?: AbortSignal,
): Promise<ScanResult> {
  const clock = scanClock();

  // No EventSource (very old runtime / SSR) → poll.
  if (typeof EventSource === "undefined") {
    return pollScanResult(scanId, onProgress, clock, signal);
  }

  return new Promise((resolve, reject) => {
    const es = new EventSource(streamUrl(scanId));
    let settled = false;

    // The server sends a frame only when something changes, so a scan can wait
    // in one place for a long time without one.
    let waiting = false;
    const deadlineTimer = setInterval(() => {
      if (!waiting && clock.remaining() <= 0) settle(() => reject(timedOut()));
    }, 1000);

    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearInterval(deadlineTimer);
      es.close();
      fn();
    };
    signal?.addEventListener("abort", () => settle(() => {}), { once: true });

    es.onmessage = (evt: MessageEvent) => {
      let status: WireScanStatus;
      try {
        status = JSON.parse(evt.data);
      } catch {
        return; // ignore an unparsable frame
      }

      // Leaving the queue starts the clock.
      if (waiting) clock.see({ ...status, status: "queued" });
      clock.see(status);
      waiting = status.status === "queued";

      if (onProgress) onProgress(status);

      if (status.status === "complete") {
        settle(() => resolve(status.result));
      } else if (status.status === "error") {
        settle(() =>
          reject(new Error(status.error ?? "The scan failed for an unknown reason."))
        );
      }
    };

    es.onerror = () => {
      // Connection error before a terminal frame (endpoint missing, proxy
      // dropped the stream, transient network). EventSource would auto-retry,
      // but we close it and fall back to polling from the same scan_id —
      // idempotent, it just reads state. A benign post-close error that fires
      // after a terminal frame is ignored because `settled` is already true.
      if (waiting) clock.see({ status: "queued", progress: 0 });
      settle(() => pollScanResult(scanId, onProgress, clock, signal).then(resolve, reject));
    };
  });
}

/**
 * Follow a scan until it finishes or fails, and return its last state.
 *
 * Over Server-Sent Events, or by polling where a stream is not available.
 * Losing the connection is not the end of a scan, so both paths read the same
 * state again. Aborting closes the stream and leaves the promise pending: the
 * page that asked is gone.
 */
export function watchScan(
  scanId: string,
  onProgress: (status: WireScanStatus) => void,
  signal: AbortSignal,
): Promise<WireScanStatus> {
  let last: WireScanStatus | undefined;
  return streamScanResult(scanId, (status) => {
    last = status;
    onProgress(status);
  }, signal).then(
    () => last!,
    (err) => {
      if (last?.status === "error") return last;
      throw err;
    },
  );
}

/** The id of the newest report of "host/owner/name", or null without one. */
export async function getLatestScan(address: string, signal?: AbortSignal): Promise<string | null> {
  const path = address.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${API_BASE}/repo/${path}`, { headers: apiHeaders(), signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(await extractErrorMessage(response), response.status);
  return (await response.json()).scan_id;
}

// One file's source and suggested edits. The report leaves them out.
export async function getFileCode(scanId: string, path: string, signal?: AbortSignal): Promise<WireFileCode> {
  const response = await fetch(
    `${API_BASE}/scan/${encodeURIComponent(scanId)}/file?path=${encodeURIComponent(path)}`,
    { headers: apiHeaders(), signal },
  );
  if (!response.ok) throw new Error(await extractErrorMessage(response));
  return response.json();
}

/** Who is signed in, and whether this server offers it. */
export async function getSession(): Promise<{ sign_in: boolean; user: { login: string } | null }> {
  const response = await fetch(`${API_BASE}/auth/session`, { headers: apiHeaders() });
  if (!response.ok) throw new ApiError(await extractErrorMessage(response), response.status);
  return response.json();
}

/** The GitHub page to send the browser to. `returnTo` is the page to come back to. */
export async function startSignIn(returnTo: string): Promise<string> {
  return (await (await change("POST", "/auth/sign-in", { return_to: returnTo })).json()).url;
}

export async function signOut(): Promise<void> {
  await change("POST", "/auth/sign-out");
}

export async function deleteAccount(): Promise<void> {
  await change("DELETE", "/account");
}

export async function deleteScan(scanId: string): Promise<void> {
  await change("DELETE", `/scan/${encodeURIComponent(scanId)}`);
}

// The caller's own scans, newest first, in every state.
export async function listScans(): Promise<WireScanRow[]> {
  const response = await fetch(`${API_BASE}/scans`, { headers: apiHeaders() });

  if (!response.ok) {
    throw new ApiError(await extractErrorMessage(response), response.status);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : (data.scans || []);
}

