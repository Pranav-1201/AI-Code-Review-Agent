/**
 * The JSON the backend sends, before response-mapper.ts turns it into the
 * types in types.ts.
 *
 * Every field is optional on purpose. Stored scans are replayed verbatim, so
 * one response can predate fields added later, and several fields have had
 * more than one name. The aliases listed here are the ones the mapper reads.
 * These types describe what may arrive; they do not promise that it did.
 */
import type {
  Dependency,
  DependencyGraph,
  FileAnalysis,
  ScanReport,
} from "./types";

export interface WireIssue {
  message?: string;
  description?: string;
  severity?: string;
  type?: string;
  category?: string;
  line?: number;
  line_number?: number;
  why_it_matters?: string;
  how_to_fix?: string;
  snippet?: string;
  confidence?: number;
  trust_boundary?: string;
}

export interface WireSecurityFinding extends WireIssue {
  name?: string;
  file?: string;
  recommendation?: string;
  fix?: string;
}

export interface WireDuplicate {
  file?: string;
  file2?: string;
  path?: string;
  similarity?: number;
  score?: number;
}

export interface WireFile {
  name?: string;
  file_name?: string;
  path?: string;
  file_path?: string;

  score?: number;
  quality_score?: number;
  code_quality_score?: number;

  issues?: WireIssue[];
  security?: (WireSecurityFinding | string)[];
  security_risks?: (WireSecurityFinding | string)[];
  security_vulnerabilities?: (WireSecurityFinding | string)[];
  vulnerabilities?: (WireSecurityFinding | string)[];

  cyclomatic_complexity?: number;
  cyclomaticComplexity?: number;
  max_cyclomatic_complexity?: number;
  maxCyclomaticComplexity?: number;
  max_loop_depth?: number;
  maxNestingDepth?: number;
  branches?: number;
  complexity?: string;
  time_complexity?: string;
  breakdown?: Record<string, number>;

  lines_of_code?: number;
  linesOfCode?: number;
  lines?: number;
  loc?: number;

  explanation?: string;
  refactor_summary?: string;
  ai_explanation?: string;
  summary?: string;
  explanation_source?: string;
  explanationSource?: string;

  suggestions?: string[];
  improvements?: string[];
  ai_suggestions?: string[];

  improved_code?: string;
  refactor_suggestion?: string;
  refactored_code?: string;
  original_code?: string;
  content?: string;
  source_code?: string;
  patch?: string | null;
  diff?: string | null;
  /** Validated field by field in normalizeRefactorChanges. */
  refactor_changes?: unknown;

  language?: string;
  lang?: string;
  duplicates?: WireDuplicate[];

  documentation_coverage?: number;
  documentationCoverage?: number;
  doc_coverage?: number;

  file_type?: string;
  is_test?: boolean;
  is_code?: boolean;
  file_role?: FileAnalysis["fileRole"];
  fileRole?: FileAnalysis["fileRole"];
}

export interface WireDependency {
  name?: string;
  package?: string;
  version?: string;
  current_version?: string;
  latest_version?: string;
  latestVersion?: string;
  is_outdated?: boolean;
  isOutdated?: boolean;
  risk_level?: string;
  riskLevel?: string;
  /** Objects today, bare id strings in old scans. See normalizeVulnerabilities. */
  vulnerabilities?: unknown;
  vuln_lookup?: Dependency["vulnLookup"];
  vulnLookup?: Dependency["vulnLookup"];
  scope?: Dependency["scope"];
  constraint?: string;
  version_source?: Dependency["versionSource"];
  versionSource?: Dependency["versionSource"];
}

export interface WireSummary {
  files?: number;
  files_analyzed?: number;
  files_with_issues?: number;
  average_quality_score?: number;
  avg_score?: number;
  total_security_issues?: number;
  total_lines?: number;
  lines_of_code?: number;
  health_score?: number;
  avg_documentation_coverage?: number;
  avg_cyclomatic_complexity?: number;
  production_files?: number;
  test_files?: number;
  non_production_files?: number;
  maintainability_warnings?: ScanReport["summary"]["maintainability_warnings"];
}

export interface WireReport {
  error?: string;
  repository_summary?: WireSummary;
  summary?: WireSummary;
  file_reports?: WireFile[];
  reports?: WireFile[];
  files?: WireFile[];
  dependencies?: WireDependency[];
  duplicates?: ScanReport["duplicates"];
  insights?: ScanReport["insights"];
  dependency_graph?: DependencyGraph;
  dependencyGraph?: DependencyGraph;
}

/** One frame of GET /scan/{id}, and of the /stream endpoint. */
export interface WireScanStatus {
  status: string;
  progress: number;
  stage?: string;
  stage_detail?: string;
  files_processed?: number;
  total_files?: number;
  /** Very old scans stored the bare list of file reports. */
  result?: WireReport | WireFile[];
  error?: string;
}

/** One row of GET /scans. */
export interface WireScanRow {
  id: string;
  repo?: string;
  timestamp?: string;
  health_score?: number;
  files_analyzed?: number;
  issues_found?: number;
}

/** GET /settings. */
export interface WireSettings {
  analysis?: {
    scan_depth?: string;
    analysis_level?: string;
    max_files?: number;
    min_file_lines?: number;
    ignored_patterns?: string[];
  };
  security?: Record<string, boolean>;
  ai?: {
    model?: string;
    generate_suggestions?: boolean;
    generate_explanations?: boolean;
    generate_improved_code?: boolean;
    max_suggestions_per_file?: number;
  };
  performance?: {
    parallel_analysis?: boolean;
    cache_results?: boolean;
    timeout_seconds?: number;
  };
  ui?: {
    chart_animations?: boolean;
    show_line_numbers?: boolean;
    default_code_tab?: string;
  };
  export?: {
    default_format?: string;
    include_source_code?: boolean;
    include_patches?: boolean;
  };
}
