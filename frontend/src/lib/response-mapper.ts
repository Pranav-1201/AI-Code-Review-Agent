import { ScanReport, FileAnalysis, FileIssue, SecurityVulnerability, Dependency, Severity, Vulnerability, RefactorChange } from "./types";
import type { WireDependency, WireFile, WireReport } from "./wire-types";

/**
 * Maps the backend API response to our frontend ScanReport type.
 */
export function mapApiResponse(data: WireReport, repoUrl: string, scanId?: string): ScanReport {
  const repoName = repoUrl.split("/").pop() || "repository";

  const summary = data.repository_summary || data.summary || {};
  const fileReports: WireFile[] =
    (Array.isArray(data.file_reports) && data.file_reports.length > 0
      ? data.file_reports
      : data.reports) || data.files || [];

  const mappedFiles: FileAnalysis[] = fileReports.map((f) => mapFile(f));

  // Production files only (for frontend fallback calculations)
  const prodFiles = mappedFiles.filter((f) => f.fileType === "production");
  const codeFiles = mappedFiles.filter((f) => f.fileType !== "non_code");

  const totalIssues = mappedFiles.reduce((sum, f) => sum + f.issues.length, 0);
  const securityIssues = summary.total_security_issues
    ?? prodFiles.reduce((sum, f) => sum + f.security.length, 0);
  const totalLines = mappedFiles.reduce((sum, f) => sum + f.linesOfCode, 0);

  // Use backend production averages when available. Defect H: `??` alone would
  // accept a backend 0 as valid (0 is not nullish), so a degenerate 0 from the
  // backend would mask real production scores. Only trust a POSITIVE backend
  // value; otherwise recompute from production files (which itself yields 0 only
  // when there genuinely are none).
  const backendAvg = summary.average_quality_score ?? summary.avg_score;
  const avgScore =
    typeof backendAvg === "number" && backendAvg > 0
      ? backendAvg
      : prodFiles.length > 0
        ? prodFiles.reduce((sum, f) => sum + f.score, 0) / prodFiles.length
        : 0;

  // Extract languages from files
  const langMap = new Map<string, number>();
  mappedFiles.forEach((f) => {
    const lang = f.language || "Unknown";
    langMap.set(lang, (langMap.get(lang) || 0) + f.linesOfCode);
  });

  const langColors: Record<string, string> = {
    python: "hsl(210, 80%, 55%)",
    javascript: "hsl(50, 90%, 55%)",
    typescript: "hsl(210, 60%, 50%)",
    html: "hsl(15, 80%, 55%)",
    css: "hsl(262, 80%, 60%)",
    java: "hsl(30, 80%, 50%)",
    go: "hsl(195, 70%, 50%)",
    rust: "hsl(25, 80%, 55%)",
    "c++": "hsl(340, 70%, 55%)",
    c: "hsl(340, 60%, 50%)",
    json: "hsl(120, 40%, 50%)",
    yaml: "hsl(160, 50%, 50%)",
    markdown: "hsl(0, 0%, 60%)",
    shell: "hsl(100, 50%, 45%)",
    sql: "hsl(220, 60%, 55%)",
    toml: "hsl(40, 60%, 50%)",
    config: "hsl(0, 0%, 50%)",
    text: "hsl(0, 0%, 45%)",
    restructuredtext: "hsl(0, 0%, 55%)",
    scss: "hsl(330, 65%, 55%)",
    ruby: "hsl(0, 65%, 55%)",
    php: "hsl(240, 50%, 55%)",
    kotlin: "hsl(275, 60%, 55%)",
    swift: "hsl(10, 80%, 55%)",
    "c#": "hsl(280, 60%, 50%)",
    xml: "hsl(180, 40%, 50%)",
  };

  const languages = Array.from(langMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, lines]) => {
      const share = totalLines > 0 ? (lines / totalLines) * 100 : 0;
      const rounded = Math.round(share);
      return {
        name: name.charAt(0).toUpperCase() + name.slice(1),
        percentage: rounded,
        // A language that is present but rounds to zero must not render as
        // absent. `percentage` stays numeric so bar widths keep working;
        // `label` is what the UI prints.
        label: share > 0 && rounded === 0 ? "<1%" : `${rounded}%`,
        color: langColors[name.toLowerCase()] || "hsl(0, 0%, 60%)",
      };
    });

  const dependencies: Dependency[] = (data.dependencies || []).map((d: WireDependency) => ({
    name: d.name || d.package || "unknown",
    version: d.version || d.current_version || "unknown",
    // Never fall back to the installed version: that would make a package whose
    // latest release was not looked up compare as current.
    latestVersion: d.latest_version || d.latestVersion || "unknown",
    isOutdated: d.is_outdated ?? d.isOutdated ?? false,
    riskLevel: toSeverity(d.risk_level || d.riskLevel || "Low"),
    vulnerabilities: normalizeVulnerabilities(d.vulnerabilities),
    // Default to "skipped", never "checked": a response without the field is
    // one we know nothing about, and guessing "checked" would present an
    // unknown as an all-clear — the exact confusion S5 exists to remove.
    vulnLookup: d.vuln_lookup || d.vulnLookup || "skipped",
    scope: d.scope,
    constraint: d.constraint || "",
    versionSource: d.version_source || d.versionSource || "unspecified",
  }));

  const backendDuplicates = data.duplicates || [];

  // --- Use backend-computed health score (production files only) ---
  const avgDocCoverage = summary.avg_documentation_coverage ?? 0;
  const avgCyclomatic = summary.avg_cyclomatic_complexity ?? 0;

  // Prefer backend health_score; fallback to frontend computation from prod files
  const healthScore = summary.health_score ?? (() => {
    const qualityScore = avgScore;
    const secScore = securityIssues === 0 ? 100 : Math.max(0, Math.round(100 - Math.pow(securityIssues, 0.7) * 10));
    const simplicityScore = Math.max(0, Math.round(100 - Math.min(avgCyclomatic * 3, 80)));
    return Math.round(
      0.35 * qualityScore +
      0.25 * secScore +
      0.20 * avgDocCoverage +
      0.20 * simplicityScore
    );
  })();

  return {
    id: scanId ?? `scan-${Date.now()}`,
    repoUrl,
    repoName,
    timestamp: data.scanned_at ?? new Date().toISOString(),
    commitSha: data.commit_sha ?? undefined,
    filesOverLimit: data.files_over_limit || undefined,
    summary: {
      files: summary.files_analyzed || summary.files || mappedFiles.length,
      files_with_issues: summary.files_with_issues || mappedFiles.filter((f) => f.issues.length > 0).length,
      avg_score: Math.round(avgScore * 10) / 10,
      security_issues: securityIssues,
      totalLines: summary.total_lines || summary.lines_of_code || totalLines,
      languages,
      healthScore,
      avg_documentation_coverage: avgDocCoverage,
      avg_cyclomatic_complexity: avgCyclomatic,
      production_files: summary.production_files,
      test_files: summary.test_files || summary.non_production_files,
      maintainability_warnings: summary.maintainability_warnings || [],
    },
    insights: data.insights || undefined,
    files: mappedFiles,
    dependencies,
    duplicates: backendDuplicates,
    duplicateCount: data.duplicate_count ?? backendDuplicates.length,
    changes: data.changes ?? undefined,
    // Module import graph from the backend (build_dependency_graph). Forwarded
    // so the Visualizations page can render it; absent on older responses.
    dependency_graph: data.dependency_graph || data.dependencyGraph || undefined,
  };
}

/**
 * Map backend issue type to frontend category.
 */
function mapCategory(type: string): "security" | "performance" | "style" | "logic" | "maintainability" {
  const t = (type || "").toLowerCase();

  if (t === "security" || t.includes("credential") || t.includes("injection") || t.includes("vulnerability")) return "security";
  if (t === "performance" || t.includes("loop") || t.includes("complex")) return "performance";
  if (t === "style" || t.includes("format") || t.includes("naming") || t.includes("convention")) return "style";
  if (t === "logic" || t.includes("error") || t.includes("bug") || t.includes("dead_code")) return "logic";
  return "maintainability";
}


function mapFile(f: WireFile): FileAnalysis {

  const issues: FileIssue[] = (f.issues || []).map((i) => {
    const message = i.message || i.description || String(i);
    if (message.toLowerCase().includes("no obvious structural issues")) return null;

    return {
      message,
      severity: toSeverity(i.severity || "Medium"),
      category: mapCategory(i.type || i.category || ""),
      line: i.line || i.line_number,
      why_it_matters: i.why_it_matters,
      how_to_fix: i.how_to_fix,
      snippet: i.snippet,
      confidence: i.confidence,
      trust_boundary: i.trust_boundary,
    };
  }).filter(Boolean) as FileIssue[];

  const security: SecurityVulnerability[] = (
    f.security || f.security_risks || f.security_vulnerabilities || f.vulnerabilities || []
  ).map((s) => {
    if (typeof s === "string") {
      return {
        type: "Vulnerability",
        severity: "High" as const,
        description: s,
        file: f.path || f.file_path || f.name || "",
        line: undefined,
        recommendation: "",
      };
    }
    return {
      type: s.type || s.name || "Vulnerability",
      severity: toSeverity(s.severity || "High"),
      description: s.description || s.message || "",
      file: s.file || f.path || f.file_path || f.name || "",
      line: s.line || s.line_number,
      recommendation: s.recommendation || s.fix || "",
      why_it_matters: s.why_it_matters,
      how_to_fix: s.how_to_fix,
      snippet: s.snippet,
      confidence: s.confidence,
      trust_boundary: s.trust_boundary,
    };
  });

  // Normalize path: always forward slashes
  const rawPath = f.file_path || f.path || f.name || "";
  const filePath = rawPath.replace(/\\/g, "/");
  const fileName = f.file_name || (filePath ? filePath.split("/").pop() : "") || f.name || "unknown";

  // Determine coarse file type from backend classification.
  // Backend `file_type` is the coarse contract value (production/test/non_code);
  // the fine 5-tier role travels separately in `file_role` (surfaced below).
  let fileType: "production" | "test" | "non_code" = "production";
  if (f.file_type === "test" || f.is_test === true) {
    fileType = "test";
  } else if (f.file_type === "non_code" || f.is_code === false) {
    fileType = "non_code";
  }

  return {
    name: fileName,
    path: filePath,
    score: f.score || f.quality_score || f.code_quality_score || 50,
    issues,
    security,
    cyclomaticComplexity: f.cyclomatic_complexity || f.cyclomaticComplexity || 0,
    maxCyclomaticComplexity: f.max_cyclomatic_complexity || f.maxCyclomaticComplexity || 0,
    maxNestingDepth: f.max_loop_depth || f.maxNestingDepth || 0,
    branches: f.branches || 0,
    complexity: f.complexity || f.time_complexity || "O(1)",
    breakdown: f.breakdown,
    linesOfCode: f.lines_of_code || f.linesOfCode || f.lines || f.loc || 0,
    explanation: f.explanation || f.refactor_summary || f.ai_explanation || f.summary || "",
    explanationSource: f.explanation_source || f.explanationSource || undefined,
    suggestions: f.suggestions || f.improvements || f.ai_suggestions || [],
    ...mapFileCode(f),
    codeOnDemand: f.code_on_demand === true,
    suggestedEditCount: f.suggested_edit_count,
    language: f.language || f.lang || "unknown",
    duplicates: (f.duplicates || []).map((d) => ({
      file: d.file || d.file2 || d.path || "",
      similarity: d.similarity || d.score || 0,
    })),
    documentationCoverage: f.documentation_coverage || f.documentationCoverage || f.doc_coverage || 0,
    fileType,
    fileRole: f.file_role || f.fileRole || undefined,
  };
}

/** The code fields of a file, from a whole report or from the per-file route. */
export function mapFileCode(f: WireFile): FileCode {
  return {
    improved_code: f.improved_code || f.refactor_suggestion || f.refactored_code || "",
    original_code: f.original_code || f.content || f.source_code || "",
    patch: f.patch || f.diff || null,
    refactorChanges: normalizeRefactorChanges(f.refactor_changes),
  };
}

export type FileCode = Pick<
  FileAnalysis, "improved_code" | "original_code" | "patch" | "refactorChanges"
>;

/**
 * Coerce a dependency's advisory list into `Vulnerability` objects.
 *
 * The backend sends `{id, summary, severity}`, but scans persisted before OSV
 * enrichment existed stored bare CVE id strings, and the history page replays
 * those verbatim. A string reaching the renderer is thrown by React as an
 * invalid child, so normalize at the boundary rather than guarding downstream.
 */
function normalizeVulnerabilities(raw: unknown): Vulnerability[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v: Partial<Vulnerability> | string) =>
    typeof v === "string"
      ? { id: v, summary: "", severity: "Unknown" }
      : { id: v?.id || "", summary: v?.summary || "", severity: v?.severity || "Unknown" }
  );
}

// `line` is 1-based and identifies a real position in a file no editor opens
// past; anything beyond this is not a plausible line number, so the record
// carrying it is unusable and gets dropped whole.
const MAX_LINE = 1_000_000;
// `lineCount` is a span, not an identity — a bogus span degrades to the safe
// minimum instead of invalidating the record. Bounded so a corrupt or hostile
// value (e.g. 1e9) can't blow up the Set of line numbers Task 5 builds from it.
const MAX_LINE_COUNT = 10_000;

/**
 * Coerce the backend's change records into `RefactorChange` objects.
 *
 * Follows the precedent `normalizeVulnerabilities` set: a bad shape is
 * neutralised where it enters, so no consumer has to guard. Scans persisted
 * before J3 carry no `refactor_changes` at all and normalize to `[]`, which is
 * what the panes read as "this scan predates change tracking".
 */
function normalizeRefactorChanges(raw: unknown): RefactorChange[] {
  if (!Array.isArray(raw)) return [];

  const changes: RefactorChange[] = [];

  for (const c of raw) {
    if (!c || typeof c !== "object") continue;

    const { kind, target } = c;
    if (kind !== "docstring" && kind !== "return_hint") continue;
    if (target !== "function" && target !== "class") continue;

    const line = Number(c.line);
    if (!Number.isInteger(line) || line < 1 || line > MAX_LINE) continue;

    const rawCount = Number(c.line_count ?? c.lineCount ?? 1);
    const lineCount =
      Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= MAX_LINE_COUNT ? rawCount : 1;

    changes.push({
      kind,
      target,
      name: typeof c.name === "string" ? c.name : "",
      line,
      lineCount,
    });
  }

  return changes;
}

export function toSeverity(s: string): Severity {
  const normalized = (s || "").toLowerCase();
  if (normalized.includes("critical")) return "Critical";
  if (normalized.includes("high")) return "High";
  if (normalized.includes("medium") || normalized.includes("moderate")) return "Medium";
  // Preserve the backend's calmest tier (e.g. operator-input code-exec) instead
  // of collapsing it to Low, so the UI can show realistic exploitability.
  if (normalized.includes("info")) return "Info";
  return "Low";
}

/**
 * Get a disambiguated display name for a file.
 * If basename is unique, return basename. Otherwise return parent/basename.
 */
export function getDisplayName(file: FileAnalysis, allFiles: FileAnalysis[]): string {
  const basename = file.name;
  const duplicateNames = allFiles.filter((f) => f.name === basename);
  if (duplicateNames.length <= 1) return basename;

  // Show parent directory + basename
  const parts = file.path.split("/");
  if (parts.length >= 2) {
    return parts.slice(-2).join("/");
  }
  return file.path;
}