import { Link } from "react-router-dom";

import { CopyButton } from "@/components/CopyButton";
import { Disclosure } from "@/components/Disclosure";
import { ScoreRing } from "@/components/ScoreRing";
import { SeverityBadge } from "@/components/SeverityBadge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { API_BASE } from "@/lib/api";
import { allFindings, groupFindings, SEVERITIES } from "@/lib/finding-groups";
import { repoAddress } from "@/lib/source-links";
import type { ScanReport } from "@/lib/types";
import { Changes } from "./Changes";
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

/** The score, and what to do first. The rest opens on request. */
export function SummarySection({ report, printing = false }: { report: ScanReport; printing?: boolean }) {
  const { summary, files, changes } = report;
  const findings = allFindings(report);
  const inProduction = new Set(files.filter((f) => f.fileType === "production").map((f) => f.path));
  const first = groupFindings(findings.filter((f) => inProduction.has(f.filePath ?? ""))).slice(0, 3);
  const health = verdict(summary.healthScore);
  const critical = findings.filter((f) => f.severity === "Critical");
  const vulnerable = report.dependencies.filter((d) => d.vulnerabilities.length > 0).length;
  const bySeverity = SEVERITIES
    .map((severity) => ({ severity, count: findings.filter((f) => f.severity === severity).length }))
    .filter((row) => row.count > 0);

  return (
    <div className="space-y-12">
      <h2 className="sr-only">Summary</h2>
      <div className="flex flex-col items-center gap-6 text-center sm:flex-row sm:gap-10 sm:text-left">
        <ScoreRing score={summary.healthScore} size={160} label="Health score" className="shrink-0" />
        <div className="space-y-2">
          <p className={`font-display text-4xl font-bold ${health.className}`}>{health.word}</p>
          <p className="text-lg">
            {plural(findings.length, "finding")} in {plural(new Set(findings.map((f) => f.filePath)).size, "file")}.
            {critical.length > 0 && ` ${critical.length} ${critical.length === 1 ? "is" : "are"} critical${critical.every((f) => f.inTests) ? ", in test files only" : ""}.`}
          </p>
          {vulnerable > 0 && (
            <p>
              <Link to={viewLink("dependencies")} className="text-link underline underline-offset-2">
                {plural(vulnerable, "package")} with known vulnerabilities
              </Link>
            </p>
          )}
        </div>
      </div>

      <section aria-labelledby="first-title" className="space-y-4">
        <h3 id="first-title" className="text-xl font-semibold">Fix these first</h3>
        {first.length === 0 ? (
          <p className="text-muted-foreground">No findings in production files.</p>
        ) : (
          <ol className="divide-y divide-border border-y border-border">
            {first.map((group) => (
              <li key={group.key} className="flex flex-col gap-2 py-4 sm:flex-row sm:gap-4">
                <SeverityBadge severity={group.severity} className="self-start" />
                <div className="min-w-0">
                  <p className="font-medium">{group.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    <Link className="font-mono text-xs text-link underline underline-offset-2" to={viewLink("files", { file: group.items[0].filePath ?? "" })}>
                      {group.items[0].filePath}{group.items[0].line && `:${group.items[0].line}`}
                    </Link>
                    {group.items.length > 1 && ` and ${plural(group.items.length - 1, "more place")}`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        {findings.length > 0 && (
          <Button asChild className="print:hidden">
            <Link to={viewLink("findings")}>{findings.length === 1 ? "See the finding" : `See all ${findings.length.toLocaleString("en")} findings`}</Link>
          </Button>
        )}
      </section>

      <section aria-label="More about this scan" className="border-t border-border">
        <Disclosure title="How the score is made" forceOpen={printing}>
          <div className="space-y-6">
            <dl className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
              {scoreParts(report).map((part) => (
                <div key={part.name}>
                  <div className="flex justify-between text-sm">
                    <dt>{part.name} <span className="text-xs text-muted-foreground">{part.weight}% of the score</span></dt>
                    <dd className="font-mono">{part.score}</dd>
                  </div>
                  <Progress value={part.score} aria-label={part.name} className="mt-2 h-1.5" />
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">
              Scanned {plural(summary.files, "file")} with {plural(summary.totalLines, "line")}
              {summary.languages.length > 0 && `: ${summary.languages.slice(0, 6).map((l) => `${l.name} ${l.label}`).join(", ")}`}.
              {summary.production_files != null &&
                ` The score uses the ${plural(summary.production_files, "production file")} only.`}
            </p>
          </div>
        </Disclosure>
        {bySeverity.length > 0 && (
          <Disclosure title="Findings by severity" forceOpen={printing}>
            <ul className="max-w-sm">
              {bySeverity.map(({ severity, count }) => (
                <li key={severity}>
                  <Link
                    to={viewLink("findings", { severity })}
                    className="flex min-h-10 items-center justify-between rounded-md px-2 hover:bg-secondary/40"
                  >
                    <SeverityBadge severity={severity} />
                    <span className="font-mono text-sm">{count}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted-foreground">In all files, tests included.</p>
          </Disclosure>
        )}
        {changes && (
          <Disclosure title="Since the previous scan" hint={`${changes.new_count} new, ${changes.gone_count} gone`} forceOpen={printing}>
            <Changes changes={changes} />
          </Disclosure>
        )}
        <ReadmeBadge repoUrl={report.repoUrl} />
      </section>
    </div>
  );
}

function ReadmeBadge({ repoUrl }: { repoUrl: string }) {
  const address = repoAddress(repoUrl);
  if (!address) return null;
  // A README needs whole addresses. The API's can be a path on this site.
  const image = new URL(`${API_BASE}/badge/${address}.svg`, window.location.origin).href;
  const markdown = `[![code health](${image})](${window.location.origin}/repo/${address})`;
  return (
    <Disclosure title="Badge for the README" className="print:hidden">
      <p className="mb-3 text-sm text-muted-foreground">
        It shows the score of the newest scan of the default branch and links to that report.
      </p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-card p-3 text-xs">{markdown}</code>
        <CopyButton text={markdown} label="Copy the badge" />
      </div>
    </Disclosure>
  );
}
