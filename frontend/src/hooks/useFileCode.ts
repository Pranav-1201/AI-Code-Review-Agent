import { useCallback, useEffect, useState } from "react";

import { getFileCode } from "@/lib/api";
import { mapFileCode, type FileCode } from "@/lib/response-mapper";
import type { FileAnalysis } from "@/lib/types";

interface Loaded {
  key: string;
  code?: FileCode;
  error?: string;
}

/**
 * The code of the file on screen.
 *
 * A stored report leaves code out, so it is fetched when a file is opened. The
 * demo report and reports from before that change carry it, and are used as
 * they are. The result is matched to the file by key, so a slow answer for the
 * previous file is never shown under the next one's name.
 */
export function useFileCode(scanId: string | undefined, file: FileAnalysis | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  const path = file?.codeOnDemand ? file.path : undefined;
  const key = `${scanId}\n${path}`;

  useEffect(() => {
    if (!scanId || !path) return;
    const controller = new AbortController();
    getFileCode(scanId, path, controller.signal).then(
      (wire) => setLoaded({ key, code: mapFileCode(wire) }),
      (err: Error) => {
        if (!controller.signal.aborted) setLoaded({ key, error: err.message });
      },
    );
    return () => controller.abort();
  }, [scanId, path, key, attempt]);

  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((n) => n + 1);
  }, []);

  if (!file) return { code: undefined, error: undefined, retry };
  if (!file.codeOnDemand) return { code: file as FileCode, error: undefined, retry };
  const current = loaded?.key === key ? loaded : null;
  return { code: current?.code, error: current?.error, retry };
}
