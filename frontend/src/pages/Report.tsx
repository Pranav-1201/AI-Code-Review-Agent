import { Link, useParams } from "react-router-dom";

import { Message } from "@/components/Message";
import { ReportSkeleton } from "@/components/report/ReportSkeleton";
import { ReportView } from "@/components/report/ReportView";
import { ScanProgress } from "@/components/report/ScanProgress";
import { plural } from "@/components/report/views";
import { Button } from "@/components/ui/button";
import { useReport } from "@/hooks/useReport";
import { useStartScan } from "@/hooks/useStartScan";
import { repoTitle } from "@/lib/source-links";
import type { WireScanStatus } from "@/lib/wire-types";

export default function Report() {
  const { id = "" } = useParams();
  const { state, retry } = useReport(id);

  switch (state.kind) {
    case "loading": return <ReportSkeleton />;
    case "scanning": return <ScanProgress status={state.status} />;
    case "ready": return <ReportView report={state.report} />;
    case "expired": return <Expired status={state.status} />;
    case "failed": return (
      <Message title="The scan failed">
        <p>{state.message}</p>
        {state.status?.repo && <ScanAgain repo={state.status.repo} />}
      </Message>
    );
    case "missing": return (
      <Message title="No report here">
        <p>
          This address does not belong to a scan. Check that the link is complete. Failed scans and
          very old ones are deleted.
        </p>
        <Link to="/" className="text-link underline underline-offset-2">Scan a repository</Link>
      </Message>
    );
    case "unreachable": return (
      <Message title="The report could not be loaded">
        <p role="alert">{state.message}</p>
        <Button onClick={retry}>Try again</Button>
      </Message>
    );
  }
}

function ScanAgain({ repo, commit }: { repo: string; commit?: string }) {
  const { start, starting, error } = useStartScan();
  return (
    <div className="space-y-2">
      <Button disabled={starting} onClick={() => start(repo, commit)}>
        {starting ? "Starting..." : commit ? "Scan this commit again" : "Scan again"}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function Expired({ status }: { status: WireScanStatus }) {
  const { summary = {}, repo = "", commit_sha: commit } = status;
  return (
    <Message title={`${repoTitle(repo)}: this report was deleted`}>
      <p>
        Only the newest reports are kept. This one
        {status.created_at && ` from ${new Date(status.created_at).toLocaleDateString()}`}
        {commit && <> of commit <code title={commit}>{commit.slice(0, 7)}</code></>} had a health
        score of {summary.health_score ?? 0} and {plural(summary.issues_found ?? 0, "finding")} in{" "}
        {plural(summary.files_analyzed ?? 0, "file")}.
      </p>
      {repo && <ScanAgain repo={repo} commit={commit ?? undefined} />}
    </Message>
  );
}
