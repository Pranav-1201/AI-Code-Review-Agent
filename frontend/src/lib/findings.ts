import { sourceUrl } from "./source-links";
import type { FileAnalysis, FileIssue, ScanReport, Severity } from "./types";

/**
 * One finding, normalized for display.
 *
 * The backend produces two differently-shaped finding objects — security
 * vulnerabilities and file issues — that a reader experiences as the same kind
 * of thing. This is the shape the UI renders, so `FindingCard` never has to
 * know which of the two it was handed.
 *
 * Every field beyond title and severity is optional and absent means absent:
 * consumers render nothing at all rather than an empty label.
 */
export interface FindingView {
  title: string;
  detail?: string;
  severity: Severity;
  category?: string;
  fileName?: string;
  filePath?: string;
  line?: number;
  /** In a test file. The health score does not count those. */
  inTests?: boolean;
  /** The line on the repository's host, at the scanned commit. */
  sourceUrl?: string;
  whyItMatters?: string;
  howToFix?: string;
  confidence?: number;
  trustBoundary?: string;
  /** Numbered source lines around the finding. Absent when unknown. */
  snippet?: string;
}

/**
 * The first statement of a message, for lists: "High cyclomatic complexity (19)".
 * It ends at a full stop, a colon or "which", outside brackets and quotes, when
 * a real clause follows. "Unused import: numpy as np" stays whole.
 */
export function shortTitle(message: string): string {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < message.length; i++) {
    const char = message[i];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "`") quote = char;
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    else if (depth === 0 && i >= 12) {
      const end = /^(?:\. (?=[A-Z])|: | which )(.*)/s.exec(message.slice(i));
      if (end && end[1].split(" ").length >= 4) return message.slice(0, i).replace(/,$/, "");
    }
  }
  return message.replace(/\.$/, "");
}

/**
 * The shape the backend emitted before J2: "Line 42" or
 * "Line 481 indicates: Command Injection". 523 cached scans still contain it
 * and the server still serves them, so it is filtered here rather than rendered.
 * A real snippet is line-numbered as "42: <code>" and never matches this.
 */
const LEGACY_SNIPPET = /^Line \d+( indicates: .+)?$/;

function cleanSnippet(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || LEGACY_SNIPPET.test(trimmed)) return undefined;
  return raw;
}

export function fromFileIssue(
  i: FileIssue, file: FileAnalysis, report?: Pick<ScanReport, "repoUrl" | "commitSha">,
): FindingView {
  return {
    title: i.message,
    severity: i.severity,
    category: i.category,
    fileName: file.name,
    filePath: file.path,
    line: i.line,
    inTests: file.fileType === "test",
    sourceUrl: report && sourceUrl(report.repoUrl, report.commitSha, file.path, i.line),
    whyItMatters: i.why_it_matters,
    howToFix: i.how_to_fix,
    confidence: i.confidence,
    trustBoundary: i.trust_boundary,
    snippet: cleanSnippet(i.snippet),
  };
}
