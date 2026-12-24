import { Link } from "react-router-dom";

import { CopyButton } from "@/components/CopyButton";
import { ScoreRing } from "@/components/ScoreRing";
import { SeverityBadge } from "@/components/SeverityBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { API_BASE } from "@/lib/api";
import { allFindings, groupFindings, SEVERITIES } from "@/lib/finding-groups";
import { repoAddress } from "@/lib/source-links";
import type { ScanReport } from "@/lib/types";
import { ChangesCard } from "./ChangesCard";
import { plural, viewLink } from "./views";

// ScoreRing's bands.
function verdict(score: number): { word: string; className: string } {
  if (score >= 90) return { word: "Excellent", className: "text-success" };
  if (score >= 80) return { word: "Healthy", className: "text-success" };
  if (score >= 60) return { word: "Fair", className: "text-warning" };
  if (score >= 40) return { word: "Needs attention", className: "text-destructive" };
  return { word: "At risk", className: "text-destructive" };
}

/** The four parts of the health score, with the weights the backend applies. */
function scoreParts({ summary, files }: ScanReport) {
  const production = files.filter((f) => f.fileType === "production");
  const mean = (pick: (f: ScanReport["files"][number]) => number) =>
    production.reduce((sum, f) => sum + pick(f), 0) / (production.length || 1);
  const security = summary.security_issues === 0
    ? 100 : Math.max(0, 100 - Math.pow(summary.security_issues, 0.7) * 10);
  const documentation = summary.avg_documentation_coverage ?? mean((f) => f.documentationCoverage);
  const complexity = summary.avg_cyclomatic_complexity ?? mean((f) => f.cyclomaticComplexity);
  return [
    { name: "Maintainability", weight: 35, score: summary.avg_score },
    { name: "Security", weight: 25, score: security },
    { name: "Documentation", weight: 20, score: documentation },
    { name: "Simplicity", weight: 20, score: 100 - Math.min(complexity * 3, 80) },
  ].map((part) => ({ ...part, score: Math.round(part.score) }));
}

export function SummarySection({ report }: { report: ScanReport }) {
  const { summary, files } = report;
  const findings = allFindings(report);
  const inProduction = new Set(files.filter((f) => f.fileType === "production").map((f) => f.path));
  const first = groupFindings(findings.filter((f) => inProduction.has(f.filePath ?? ""))).slice(0, 5);
  const health = verdict(summary.healthScore);
  const bySeverity = SEVERITIES
    .map((severity) => ({ severity, count: findings.filter((f) => f.severity === severity).length }))
    .filter((row) => row.count > 0);

  return (
    <div className="space-y-6">
      <h2 className="sr-only">Summary</h2>
      <Card>
        <CardContent className="flex flex-col items-center gap-6 pt-6 md:flex-row">
          <ScoreRing score={summary.healthScore} size={140} label="Health score" className="shrink-0" />
          <div className="min-w-0 flex-1 space-y-4">
            <div>
              <p className={`text-2xl font-bold ${health.className}`}>{health.word}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {plural(findings.length, "finding")} in {plural(new Set(findings.map((f) => f.filePath)).size, "file")},
                out of {plural(summary.files, "file")} and {plural(summary.totalLines, "line")}.
                {summary.production_files != null &&
                  ` The score uses the ${plural(summary.production_files, "production file")} only.`}
              </p>
            </div>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {scoreParts(report).map((part) => (
                <div key={part.name}>
                  <div className="flex justify-between text-sm">
                    <dt>{part.name} <span className="text-xs text-muted-foreground">{part.weight}% of the score</span></dt>
                    <dd className="font-mono">{part.score}</dd>
                  </div>
                  <Progress value={part.score} aria-label={part.name} className="mt-1 h-1.5" />
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              {summary.languages.slice(0, 6).map((l) => `${l.name} ${l.label}`).join(", ")}
            </p>
          </div>
        </CardContent>
      </Card>

      {report.changes && <ChangesCard changes={report.changes} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Where to start</CardTitle>
            <p className="text-sm text-muted-foreground">The worst findings in production files.</p>
          </CardHeader>
          <CardContent>
            {first.length === 0 ? (
              <p className="text-sm text-muted-foreground">No findings in production files.</p>
            ) : (
              <ol className="space-y-3">
                {first.map((group) => (
                  <li key={group.key} className="flex items-start gap-3">
                    <SeverityBadge severity={group.severity} />
                    <div className="min-w-0 text-sm">
                      <p>{group.title}</p>
                      <p className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        <Link className="text-link underline underline-offset-2" to={viewLink("files", { file: group.items[0].filePath ?? "" })}>
                          {group.items[0].filePath}{group.items[0].line && `:${group.items[0].line}`}
                        </Link>
                        {group.items.length > 1 && ` and ${plural(group.items.length - 1, "more place")}`}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Findings by severity</CardTitle>
            <p className="text-sm text-muted-foreground">In all files, tests included.</p>
          </CardHeader>
          <CardContent>
            {bySeverity.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
              <ul className="space-y-1">
                {bySeverity.map(({ severity, count }) => (
                  <li key={severity}>
                    <Link
                      to={viewLink("findings", { severity })}
                      className="flex min-h-8 items-center justify-between rounded-md px-2 hover:bg-secondary/40"
                    >
                      <SeverityBadge severity={severity} />
                      <span className="font-mono text-sm">{count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <BadgeCard repoUrl={report.repoUrl} />
    </div>
  );
}

function BadgeCard({ repoUrl }: { repoUrl: string }) {
  const address = repoAddress(repoUrl);
  if (!address) return null;
  // A README needs whole addresses. The API's can be a path on this site.
  const image = new URL(`${API_BASE}/badge/${address}.svg`, window.location.origin).href;
  const markdown = `[![code health](${image})](${window.location.origin}/repo/${address})`;
  return (
    <Card className="print:hidden">
      <CardHeader><CardTitle className="text-lg">Badge for the README</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          It shows the score of the newest scan of the default branch and links to that report.
        </p>
        <div className="flex items-start gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-background p-2 text-xs">{markdown}</code>
          <CopyButton text={markdown} label="Copy the badge" />
        </div>
      </CardContent>
    </Card>
  );
}
