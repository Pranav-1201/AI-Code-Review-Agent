import { ArrowLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ShowMore } from "@/components/ShowMore";
import { Input } from "@/components/ui/input";
import { FILE_SORT_MODES, sortFiles, type FileSortMode } from "@/lib/file-sort";
import type { ScanReport } from "@/lib/types";
import { FileDetails } from "./FileDetails";
import { plural, scoreClass, viewLink } from "./views";

const STEP = 15;

/** The list of files, or the one file that the address names. */
export function FilesSection({ report }: { report: ScanReport }) {
  const [params] = useSearchParams();
  const [text, setText] = useState("");
  const [sort, setSort] = useState<FileSortMode>("score");
  const [limit, setLimit] = useState(STEP);

  const files = useMemo(() => {
    const wanted = text.trim().toLowerCase();
    return sortFiles(report.files.filter((f) => f.path.toLowerCase().includes(wanted)), sort);
  }, [report, text, sort]);

  const asked = params.get("file");
  if (asked !== null) {
    const file = report.files.find((f) => f.path === asked);
    return (
      <section className="space-y-6" aria-label="File">
        <Link to={viewLink("files")} className="inline-flex min-h-6 items-center gap-2 text-sm text-link underline-offset-2 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All files
        </Link>
        {file ? <FileDetails key={file.path} report={report} file={file} />
          : <p className="text-muted-foreground">This report has no file named {asked}.</p>}
      </section>
    );
  }

  return (
    <section className="space-y-6" aria-labelledby="files-title">
      <h2 id="files-title" className="text-2xl font-semibold">Files</h2>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="search" aria-label="Search files" placeholder="Search" value={text}
          onChange={(e) => { setText(e.target.value); setLimit(STEP); }} className="min-w-0 bg-card sm:flex-1"
        />
        <select
          aria-label="Sort files by" value={sort} onChange={(e) => setSort(e.target.value as FileSortMode)}
          className="h-10 rounded-md border border-input bg-card px-3 text-sm"
        >
          {FILE_SORT_MODES.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
        </select>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {files.length === 0 ? "No file matches." : `${plural(files.length, "file")}. The number is the file's score out of 100.`}
      </p>
      {files.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {files.slice(0, limit).map((f) => (
            <li key={f.path}>
              <Link to={viewLink("files", { file: f.path })} className="flex min-h-12 items-center gap-4 py-2 hover:text-link">
                <span className={`w-8 shrink-0 font-mono font-bold ${scoreClass(f.score)}`}>{f.score}</span>
                <span className="min-w-0 flex-1 break-all font-mono text-sm">{f.path}</span>
                {f.fileType === "test" && <span className="text-xs text-muted-foreground">test</span>}
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ShowMore shown={Math.min(limit, files.length)} total={files.length} step={STEP * 2} what="files" onMore={() => setLimit(limit + STEP * 2)} />
    </section>
  );
}
