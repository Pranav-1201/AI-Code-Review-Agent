import { Download, Printer, RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { CopyButton } from "@/components/CopyButton";
import { Button } from "@/components/ui/button";
import { usePrinting } from "@/hooks/usePrinting";
import { useStartScan } from "@/hooks/useStartScan";
import { SITE_NAME } from "@/lib/routes";
import { repoPage, repoTitle } from "@/lib/source-links";
import type { ScanReport } from "@/lib/types";
import { DependenciesSection } from "./DependenciesSection";
import { FilesSection } from "./FilesSection";
import { FindingsSection } from "./FindingsSection";
import { StructureSection } from "./StructureSection";
import { SummarySection } from "./SummarySection";
import { viewFrom, viewLink, VIEWS } from "./views";

function download(report: ScanReport) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${report.repoName}-report.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/** One report: its header, and the section the address names. */
export function ReportView({ report }: { report: ScanReport }) {
  const [params] = useSearchParams();
  const printing = usePrinting();
  const { start, starting, error } = useStartScan();
  const view = viewFrom(params);
  const page = repoPage(report.repoUrl);

  // RouteHead has the page's general title. It takes over again on leaving.
  useEffect(() => {
    document.title = `${repoTitle(report.repoUrl)} · ${SITE_NAME}`;
  }, [report.repoUrl]);

  return (
    <article className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-4">
        <div>
          <h1 className="break-words text-3xl font-bold tracking-tight">{repoTitle(report.repoUrl)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {page && <><a href={page} target="_blank" rel="noreferrer" className="break-all underline underline-offset-2">{report.repoUrl}</a><br /></>}
            {report.commitSha && <>Commit <code title={report.commitSha}>{report.commitSha.slice(0, 7)}</code>, </>}
            scanned <time dateTime={report.timestamp}>{new Date(report.timestamp).toLocaleString()}</time>
          </p>
          {report.example && (
            <p role="note" className="mt-2 text-sm">
              This is an example: a stored report of a real scan. The repository can have changed since.
            </p>
          )}
          {report.filesOverLimit && (
            <p role="note" className="mt-2 text-sm text-warning">
              This report is partial. {report.filesOverLimit} more source files are over the file
              limit and were not analysed.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <CopyButton text={`${window.location.origin}${window.location.pathname}`} label="Copy link" showLabel />
          <Button variant="outline" size="sm" className="gap-2" onClick={() => download(report)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> JSON
          </Button>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" /> Print or PDF
          </Button>
          {page && (
            <Button variant="outline" size="sm" className="gap-2" disabled={starting} onClick={() => start(report.repoUrl)}>
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> {starting ? "Starting..." : "Scan again"}
            </Button>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <nav aria-label="Report sections" className="overflow-x-auto border-b border-border print:hidden">
          <ul className="flex gap-1">
            {VIEWS.map(({ id, label }) => (
              <li key={id}>
                <Link
                  to={viewLink(id)} aria-current={id === view ? "page" : undefined}
                  className="flex min-h-10 items-center border-b-2 border-transparent px-3 text-sm text-muted-foreground hover:text-foreground aria-[current]:border-primary aria-[current]:font-medium aria-[current]:text-foreground"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      {printing ? (
        <>
          <SummarySection report={report} />
          <FindingsSection report={report} printing />
        </>
      ) : view === "findings" ? <FindingsSection report={report} />
        : view === "files" ? <FilesSection report={report} />
        : view === "dependencies" ? <DependenciesSection report={report} />
        : view === "structure" ? <StructureSection report={report} />
        : <SummarySection report={report} />}
    </article>
  );
}
