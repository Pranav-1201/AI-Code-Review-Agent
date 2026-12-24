import { useState } from "react";
import { Link } from "react-router-dom";

import { DependencyGraphView } from "@/components/DependencyGraphView";
import { ShowMore } from "@/components/ShowMore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ScanReport } from "@/lib/types";
import { plural, viewLink } from "./views";

const ROWS = 10;

interface Row {
  path: string;
  value: number;
  note?: string;
}

/** One measure per file, as bars with their numbers. */
function Bars({ rows, unit, known }: { rows: Row[]; unit: (n: number) => string; known: Set<string> }) {
  const max = Math.max(...rows.map((row) => row.value));
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.path} title={`${row.path}: ${unit(row.value)}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {known.has(row.path)
              ? <Link to={viewLink("files", { file: row.path })} className="min-w-0 break-all font-mono text-xs text-link underline underline-offset-2">{row.path}</Link>
              : <span className="min-w-0 break-all font-mono text-xs">{row.path}</span>}
            <span className="shrink-0 font-mono text-xs">{row.value}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-r bg-chart" style={{ width: `${(row.value / max) * 100}%` }} />
        </li>
      ))}
    </ul>
  );
}

export function StructureSection({ report }: { report: ScanReport }) {
  const known = new Set(report.files.map((f) => f.path));
  const complex = report.files
    .filter((f) => f.fileType === "production" && f.maxCyclomaticComplexity > 0)
    .sort((a, b) => b.maxCyclomaticComplexity - a.maxCyclomaticComplexity)
    .slice(0, ROWS)
    .map((f) => ({ path: f.path, value: f.maxCyclomaticComplexity }));

  const importers = new Map<string, number>();
  for (const link of report.dependency_graph?.links ?? []) {
    importers.set(link.target, (importers.get(link.target) ?? 0) + 1);
  }
  const imported = [...importers]
    .map(([path, value]) => ({ path, value }))
    .sort((a, b) => b.value - a.value || a.path.localeCompare(b.path))
    .slice(0, ROWS);

  return (
    <section className="space-y-6" aria-labelledby="structure-title">
      <h2 id="structure-title" className="text-xl font-semibold">Structure</h2>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Most complex files</CardTitle>
            <p className="text-sm text-muted-foreground">
              Cyclomatic complexity of the worst function in each production file. Above 10 is hard to test.
            </p>
          </CardHeader>
          <CardContent>
            {complex.length > 0 ? <Bars rows={complex} unit={(n) => `complexity ${n}`} known={known} />
              : <p className="text-sm text-muted-foreground">Not measured for these files.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Most imported modules</CardTitle>
            <p className="text-sm text-muted-foreground">
              How many files of this repository import each module, its own or from a package.
            </p>
          </CardHeader>
          <CardContent>
            {imported.length > 0 ? <Bars rows={imported} unit={(n) => `imported by ${plural(n, "file")}`} known={known} />
              : <p className="text-sm text-muted-foreground">No imports between files were found.</p>}
          </CardContent>
        </Card>
      </div>

      {/* The labels cannot be read on a phone. The list above says the same. */}
      {imported.length > 0 && (
        <Card className="hidden md:block">
          <CardHeader><CardTitle className="text-lg">Import graph</CardTitle></CardHeader>
          <CardContent><DependencyGraphView graph={report.dependency_graph} /></CardContent>
        </Card>
      )}

      <Duplicates report={report} />
    </section>
  );
}

function Duplicates({ report }: { report: ScanReport }) {
  const [limit, setLimit] = useState(ROWS);
  const pairs = [...(report.duplicates ?? [])].sort((a, b) => b.similarity - a.similarity).slice(0, 50);
  const total = report.duplicateCount ?? pairs.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Duplicated code</CardTitle>
        <p className="text-sm text-muted-foreground">
          {total === 0 ? "No two files share a large block of code."
            : `${plural(total, "pair")} of files share code.${total > pairs.length ? ` The ${pairs.length} most similar are listed.` : ""}`}
        </p>
      </CardHeader>
      {pairs.length > 0 && (
        <CardContent>
          <ul className="divide-y divide-border/50">
            {pairs.slice(0, limit).map((pair) => (
              <li key={`${pair.file1}\n${pair.file2}`} className="flex items-center gap-4 py-2">
                <span className="w-12 shrink-0 font-mono text-sm font-bold">{Math.round(pair.similarity)}%</span>
                <span className="min-w-0 break-all font-mono text-xs">{pair.file1}<br />{pair.file2}</span>
              </li>
            ))}
          </ul>
          <ShowMore shown={Math.min(limit, pairs.length)} total={pairs.length} step={ROWS} what="pairs" onMore={() => setLimit(limit + ROWS)} />
        </CardContent>
      )}
    </Card>
  );
}
