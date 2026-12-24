import { fromFileIssue, shortTitle, type FindingView } from "./findings";
import type { ScanReport, Severity } from "./types";

/** Worst first. */
export const SEVERITIES: Severity[] = ["Critical", "High", "Medium", "Low", "Info"];

export interface FindingFilter {
  severity?: string;
  category?: string;
  text?: string;
  /** "production" or "tests". */
  scope?: string;
}

export interface FindingGroup {
  key: string;
  title: string;
  severity: Severity;
  category?: string;
  items: FindingView[];
}

export function allFindings(report: ScanReport): FindingView[] {
  return report.files.flatMap((file) =>
    file.issues.map((issue) => fromFileIssue(issue, file, report)));
}

export function filterFindings(findings: FindingView[], filter: FindingFilter): FindingView[] {
  const text = filter.text?.trim().toLowerCase();
  return findings.filter((f) =>
    (!filter.severity || f.severity === filter.severity) &&
    (!filter.category || f.category === filter.category) &&
    (!filter.scope || (filter.scope === "tests") === Boolean(f.inTests)) &&
    (!text || `${f.title}\n${f.filePath}`.toLowerCase().includes(text)));
}

// A measurement, as in "complexity (35)", but not a digit in a name like h11.
const NUMBER = /(?<![\w.-])\d+(?:\.\d+)?(?![\w-])/g;

/** "Complexity (35): 91 branches" as "Complexity: … branches". */
const withoutMeasurements = (title: string) =>
  title.replace(/ \([^()]*\)/g, (part) => (part.search(NUMBER) < 0 ? part : "")).replace(NUMBER, "…");

/**
 * The same finding in many places is one entry with a list of places. Numbers
 * do not tell two apart: "complexity (35)" and "complexity (12)" are one kind.
 * Nor does what follows the first statement. Each place still has its whole text.
 */
export function groupFindings(findings: FindingView[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const title = shortTitle(finding.title);
    const general = title.replace(NUMBER, "N");
    const key = [finding.severity, finding.category, general].join("\n");
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        key, title, severity: finding.severity,
        category: finding.category, items: [finding],
      });
      continue;
    }
    if (group.title !== title) group.title = withoutMeasurements(title);
    group.items.push(finding);
  }
  return [...groups.values()].sort((a, b) =>
    SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
    b.items.length - a.items.length || a.title.localeCompare(b.title));
}
