import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { startScan } from "@/lib/api";

/** Start a scan and go to its address, where its progress and report appear. */
export function useStartScan() {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (repoUrl: string, commit?: string) => {
    setStarting(true);
    setError(null);
    try {
      navigate(`/r/${await startScan(repoUrl, commit)}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setStarting(false);
    }
  };

  return { start, starting, error };
}
