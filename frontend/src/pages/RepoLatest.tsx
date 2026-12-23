import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router-dom";

import { Message } from "@/components/Message";
import { ReportSkeleton } from "@/components/report/ReportSkeleton";
import { Button } from "@/components/ui/button";
import { useStartScan } from "@/hooks/useStartScan";
import { getLatestScan } from "@/lib/api";

type Answer = { address: string; id?: string | null; error?: string };

/** /repo/<host>/<owner>/<name>: the newest report of a repository. */
export default function RepoLatest() {
  const { "*": address = "" } = useParams();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const { start, starting, error } = useStartScan();

  useEffect(() => {
    const controller = new AbortController();
    getLatestScan(address, controller.signal).then(
      (id) => setAnswer({ address, id }),
      (err: Error) => {
        if (!controller.signal.aborted) setAnswer({ address, error: err.message });
      });
    return () => controller.abort();
  }, [address]);

  if (answer?.address !== address) return <ReportSkeleton />;
  if (answer.id) return <Navigate to={`/r/${answer.id}`} replace />;
  if (answer.error) return <Message title="No report to show"><p role="alert">{answer.error}</p></Message>;
  return (
    <Message title="Not scanned yet">
      <p>Nobody has scanned <span className="break-all font-mono">{address}</span> here, or its scans were deleted.</p>
      <Button disabled={starting} onClick={() => start(`https://${address}`)}>{starting ? "Starting..." : "Scan it now"}</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </Message>
  );
}
