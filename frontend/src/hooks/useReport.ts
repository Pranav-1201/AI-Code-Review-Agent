import { useEffect, useState } from "react";

import { ApiError, getScanStatus, watchScan } from "@/lib/api";
import { mapApiResponse } from "@/lib/response-mapper";
import type { ScanReport } from "@/lib/types";
import type { WireReport, WireScanStatus } from "@/lib/wire-types";

export type ReportState =
  | { kind: "loading" }
  | { kind: "scanning"; status: WireScanStatus }
  | { kind: "ready"; report: ScanReport }
  /** The server deleted the report and kept its numbers. */
  | { kind: "expired"; status: WireScanStatus }
  | { kind: "failed"; message: string; status?: WireScanStatus }
  | { kind: "missing" }
  | { kind: "unreachable"; message: string };

function settle(id: string, status: WireScanStatus): ReportState {
  if (status.status === "error") {
    return { kind: "failed", message: status.error ?? "The scan failed for an unknown reason.", status };
  }
  if (status.status !== "complete") return { kind: "scanning", status };
  if (!status.result) return { kind: "expired", status };
  const wire: WireReport = Array.isArray(status.result)
    ? { file_reports: status.result } : status.result;
  const report = mapApiResponse(wire, status.repo ?? "", id);
  return report.files.length === 0
    ? { kind: "failed", message: "The scan finished, but it found no files to analyse.", status }
    : { kind: "ready", report };
}

/**
 * The report at an address: whatever state its scan is in, and every state
 * after it. Nothing is kept outside the page, so a reload, the back button and
 * a link opened somewhere else all show the same thing.
 */
export function useReport(id: string) {
  const [attempt, setAttempt] = useState(0);
  const key = `${id}\n${attempt}`;
  const [current, setCurrent] = useState<{ key: string; state: ReportState } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const show = (state: ReportState) => {
      if (!controller.signal.aborted) setCurrent({ key, state });
    };

    (async () => {
      try {
        const first = await getScanStatus(id, controller.signal);
        show(settle(id, first));
        if (first.status === "complete" || first.status === "error") return;
        show(settle(id, await watchScan(id, (status) => {
          if (status.status !== "complete" && status.status !== "error") show(settle(id, status));
        }, controller.signal)));
      } catch (err) {
        show(err instanceof ApiError && err.status === 404
          ? { kind: "missing" }
          : { kind: "unreachable", message: (err as Error).message });
      }
    })();
    return () => controller.abort();
  }, [id, key]);

  const state: ReportState = current?.key === key ? current.state : { kind: "loading" };
  return { state, retry: () => setAttempt((n) => n + 1) };
}
