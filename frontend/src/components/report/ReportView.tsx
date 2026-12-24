import { ChevronDown, Download, ExternalLink, MoreHorizontal, Printer, RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { CopyButton } from "@/components/CopyButton";
import { Menu, menuItem } from "@/components/Menu";
import { buttonVariants } from "@/components/ui/button";
import { usePrinting } from "@/hooks/usePrinting";
import { useStartScan } from "@/hooks/useStartScan";
import { SITE_NAME } from "@/lib/routes";
import { repoPage, repoTitle } from "@/lib/source-links";
import type { ScanReport } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DependenciesSection } from "./DependenciesSection";
import { FilesSection } from "./FilesSection";
import { FindingsSection } from "./FindingsSection";
import { StructureSection } from "./StructureSection";
import { SummarySection } from "./SummarySection";
import { viewFrom, viewLink, VIEWS } from "./views";

const MAIN = VIEWS.slice(0, 3);
const MORE = VIEWS.slice(3);
const tab =
  "flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground sm:px-4 sm:text-base";
const currentTab = "bg-primary font-medium text-primary-foreground hover:text-primary-foreground";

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

  const hidden = MORE.find(({ id }) => id === view);

  return (
    <article className="mx-auto max-w-4xl space-y-10">
      <header className="space-y-6">
        <div>
          <h1 className="break-words text-3xl font-bold tracking-tight sm:text-4xl">{repoTitle(report.repoUrl)}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {report.commitSha && <>Commit <code title={report.commitSha}>{report.commitSha.slice(0, 7)}</code>, </>}
            scanned <time dateTime={report.timestamp} title={new Date(report.timestamp).toLocaleString()}>
              {new Date(report.timestamp).toLocaleDateString(undefined, { dateStyle: "medium" })}
            </time>
            {report.example && <span role="note">. Example report: the repository can have changed since.</span>}
          </p>
          {report.filesOverLimit && (
            <p role="note" className="mt-2 text-sm text-warning">
              This report is partial. {report.filesOverLimit} more source files are over the file
              limit and were not analysed.
            </p>
          )}
        </div>
        <div className="flex gap-2 print:hidden">
          <CopyButton text={`${window.location.origin}${window.location.pathname}`} label="Copy link" showLabel />
          <Menu
            label="More actions" button={<MoreHorizontal aria-hidden="true" />}
            buttonClassName={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {(close) => (
              <>
                {page && (
                  <a href={page} target="_blank" rel="noreferrer" onClick={close} className={menuItem}>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open the repository
                  </a>
                )}
                <button type="button" onClick={() => { close(); download(report); }} className={menuItem}>
                  <Download className="h-4 w-4" aria-hidden="true" /> Download as JSON
                </button>
                <button type="button" onClick={() => { close(); window.print(); }} className={menuItem}>
                  <Printer className="h-4 w-4" aria-hidden="true" /> Print or PDF
                </button>
                {page && (
                  <button type="button" disabled={starting} onClick={() => { close(); start(report.repoUrl); }} className={menuItem}>
                    <RotateCw className="h-4 w-4" aria-hidden="true" /> Scan again
                  </button>
                )}
              </>
            )}
          </Menu>
          {starting && <p role="status" className="self-center text-sm text-muted-foreground">Starting...</p>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <nav aria-label="Report sections" className="border-b border-border pb-3 print:hidden">
          <ul className="flex flex-wrap sm:gap-x-1">
            {MAIN.map(({ id, label }) => (
              <li key={id}>
                <Link to={viewLink(id)} aria-current={id === view ? "page" : undefined} className={cn(tab, id === view && currentTab)}>
                  {label}
                </Link>
              </li>
            ))}
            <li>
              <Menu
                align="right" buttonClassName={cn(tab, hidden && currentTab)}
                button={<>{hidden?.label ?? "More"} <ChevronDown className="h-4 w-4" aria-hidden="true" /></>}
              >
                {(close) => MORE.map(({ id, label }) => (
                  <Link key={id} to={viewLink(id)} onClick={close} aria-current={id === view ? "page" : undefined} className={menuItem}>
                    {label}
                  </Link>
                ))}
              </Menu>
            </li>
          </ul>
        </nav>
      </header>

      {printing ? (
        <>
          <SummarySection report={report} printing />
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
