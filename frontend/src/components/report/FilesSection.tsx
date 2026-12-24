import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ShowMore } from "@/components/ShowMore";
import { Input } from "@/components/ui/input";
import { FILE_SORT_MODES, sortFiles, type FileSortMode } from "@/lib/file-sort";
import type { ScanReport } from "@/lib/types";
import { FileDetails } from "./FileDetails";
import { plural, scoreClass, viewLink } from "./views";

const STEP = 50;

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
  const file = asked === null ? files[0] : report.files.find((f) => f.path === asked);

  return (
    <section className="space-y-4" aria-labelledby="files-title">
      <h2 id="files-title" className="text-xl font-semibold">Files</h2>
      <div className="grid gap-6 lg:grid-cols-4">
        <div className="min-w-0 space-y-3">
          <Input
            type="search" aria-label="Search files" placeholder="Search files" value={text}
            onChange={(e) => { setText(e.target.value); setLimit(STEP); }} className="h-9 bg-card"
          />
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <span role="status">{plural(files.length, "file")}</span>
            <select
              aria-label="Sort files by" value={sort} onChange={(e) => setSort(e.target.value as FileSortMode)}
              className="h-8 rounded-md border border-border bg-card px-2 text-xs"
            >
              {FILE_SORT_MODES.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
            </select>
          </div>
          <ul className="max-h-72 space-y-1 overflow-y-auto lg:max-h-[65vh]">
            {files.slice(0, limit).map((f) => (
              <li key={f.path}>
                <Link
                  to={viewLink("files", { file: f.path })} preventScrollReset
                  aria-current={f === file ? "true" : undefined}
                  className="group flex min-h-8 items-center gap-2 rounded-md px-2 py-1 hover:bg-secondary aria-[current]:bg-primary aria-[current]:text-primary-foreground"
                >
                  <span className="min-w-0 flex-1 break-all font-mono text-xs">{f.path}</span>
                  {f.fileType === "test" && <span className="text-[10px] text-muted-foreground group-aria-[current]:text-primary-foreground">test</span>}
                  <span className={`font-mono text-xs font-bold ${scoreClass(f.score)} group-aria-[current]:text-primary-foreground`}>{f.score}</span>
                </Link>
              </li>
            ))}
          </ul>
          <ShowMore shown={Math.min(limit, files.length)} total={files.length} step={STEP} what="files" onMore={() => setLimit(limit + STEP)} />
        </div>
        <div className="min-w-0 lg:col-span-3">
          {file
            ? <FileDetails key={file.path} report={report} file={file} />
            : <p className="text-sm text-muted-foreground">
                {asked === null ? "No file matches." : `This report has no file named ${asked}.`}
              </p>}
        </div>
      </div>
    </section>
  );
}
