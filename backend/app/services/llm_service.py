# ==========================================================
# File: llm_service.py
# Purpose: Turn one file's measurements into its review: issues,
#          score, explanation and suggestions. Deterministic.
# ==========================================================

from typing import Dict, List, Any

from backend.app.services.security_analyzer import detect_security_issues
from backend.app.services.quality_scorer import compute_quality_score
from backend.app.analysis.cohesion_analyzer import size_verdict
from backend.app.services.explanation_engine import generate_explanation as _llm_explain


# ----------------------------------------------------------
# Deterministic Issue Probability
# ----------------------------------------------------------
# Derived entirely from static analysis signals already
# computed by ComplexityAnalyzer and SecurityAnalyzer —
# making the score 100% reproducible and meaningful.
#
# Score interpretation:
#   0.0  — clean file, no signals
#   0.3  — moderate complexity or minor issues
#   0.7+ — high complexity + critical security issues
# ----------------------------------------------------------

def _compute_deterministic_probability(
    cc: int,
    depth: int,
    sec_issues: list,
    line_count: int
) -> float:
    """
    Compute a deterministic issue probability (0.0–1.0) from
    static analysis signals.

    Parameters
    ----------
    cc : int
        Cyclomatic complexity of the file.
    depth : int
        Maximum loop nesting depth.
    sec_issues : list
        List of detected security issues (dicts with 'severity').
    line_count : int
        Total lines in the file.

    Returns
    -------
    float
        Probability in [0.0, 1.0]. Higher = more likely the
        file has quality/security issues.
    """

    score = 0.0

    # --------------------------------------------------
    # Complexity contribution
    # --------------------------------------------------
    if cc > 10:
        score += 0.30
    elif cc > 5:
        score += 0.10

    # --------------------------------------------------
    # Loop depth contribution
    # --------------------------------------------------
    if depth >= 3:
        score += 0.30
    elif depth == 2:
        score += 0.15

    # --------------------------------------------------
    # Critical security issue contribution
    # Only Critical-severity issues drive a strong signal
    # --------------------------------------------------
    crit_count = sum(
        1 for s in sec_issues
        if isinstance(s, dict) and s.get("severity", "").lower() == "critical"
    )
    score += min(crit_count * 0.20, 0.40)

    # --------------------------------------------------
    # Long file contribution (minor signal)
    # --------------------------------------------------
    if line_count > 500:
        score += 0.10

    return min(score, 1.0)


# ----------------------------------------------------------
# Heuristic Analysis
# ----------------------------------------------------------

_NESTED_LOOPS = {
    "why_it_matters": (
        "The work grows with the product of the loop lengths, so it can be "
        "fast on small input and slow on large input."),
    "how_to_fix": (
        "If the inner loop searches for a match, build a set or a dictionary "
        "once and look it up. If both loops are short, leave it."),
}


def _heuristic_analysis(code: str, complexity: dict = None, filename: str = "", file_role: str = 'utility', cohesion: dict = None): # PHASE 1: file_role; PHASE 2: cohesion
    """
    Perform heuristic code analysis for structural issues.
    Complexity is provided by the caller (from ComplexityAnalyzer),
    NOT re-calculated here — single source of truth.
    The same applies to `cohesion` (from cohesion_analyzer.size_verdict).
    """
    if complexity is None:
        complexity = {}

    # Use TOTAL line count (matching wc -l), not stripped
    line_count = len(code.splitlines())
    lines = [l.strip() for l in code.split("\n") if l.strip()]

    issues = []

    # --------------------------------------------------
    # Generate performance issue from complexity param
    # --------------------------------------------------

    depth = complexity.get("max_loop_depth", 0)

    if depth >= 3:
        issues.append({
            "type": "performance",
            "severity": "high",
            "line": complexity.get("loop_line", 0),
            "message": f"Deeply nested loops detected (depth {depth}) — high time complexity.",
            **_NESTED_LOOPS,
        })
    elif depth == 2:
        issues.append({
            "type": "performance",
            "severity": "medium",
            "line": complexity.get("loop_line", 0),
            "message": "Nested loop detected (depth 2) — possible performance bottleneck.",
            **_NESTED_LOOPS,
        })

    # --------------------------------------------------
    # Cyclomatic branching check (only when nesting exists)
    # --------------------------------------------------

    condition_count = sum(1 for l in lines if l.lstrip().startswith(("if ", "elif ")))
    cc = complexity.get("cyclomatic_complexity", 1)

    if condition_count > 10 and cc > 5:
        issues.append({
            "type": "maintainability",
            "severity": "medium",
            "line": complexity.get("complexity_line", 0),
            "message": (
                f"High cyclomatic complexity ({cc}): one function has many "
                f"separate paths."
            ),
            "why_it_matters": (
                "Each path needs its own test, and a change to one can break "
                "another unnoticed."),
            "how_to_fix": (
                "Move separate steps into their own functions, and return early "
                "instead of nesting conditions."),
        })

    # PHASE 2: cohesion-gated size check.
    # Replaces the old flat `line_count > 300` (and the > 150 "approaching
    # the limit" nag). Size alone is not a defect: a long, highly cohesive
    # module (Flask's sessions.py) is fine. Only long AND incoherent is a
    # smell. `cohesion` is computed once in repo_analyzer; it is recomputed
    # here only when a caller invokes this function directly.
    if cohesion is None:
        cohesion = size_verdict(code, filename)

    if cohesion.get("should_flag_size"):
        issues.append({
            "type": "maintainability",
            "severity": "medium",
            "message": cohesion.get("flag_reason")
                       or f"File is {line_count} lines long with low cohesion — consider splitting",
            "why_it_matters": (
                "Functions that share nothing are easier to find, test and "
                "change in files of their own."),
            "how_to_fix": "Group the functions that use each other, and move each group to its own module.",
        })

    # --------------------------------------------------
    # Detect missing if __name__ guard
    # Skip for __main__.py — it IS the entry point by
    # definition, the guard is meaningless there.
    # Skip for library modules (no script execution patterns)
    # --------------------------------------------------

    basename = filename.replace("\\", "/").split("/")[-1].lower() if filename else ""
    is_main_module = basename == "__main__.py"

    if not is_main_module:
        has_main_guard = any("__name__" in l and "__main__" in l for l in lines)

        script_execution_patterns = (
            ".run(", "main(", "sys.exit(", "app.run(",
            "cli(", "click.command", "argparse"
        )
        script_line = next(
            (number for number, l in enumerate(map(str.strip, code.split("\n")), 1)
             if l and not l.startswith(("def ", "class ", "#", "@"))
             and any(pat in l for pat in script_execution_patterns)), 0)

        if script_line and not has_main_guard:
            # PHASE 1: suppress top-level call heuristic for library contexts
            _LIBRARY_PATH_SEGMENTS = {'src', 'lib', 'library', 'libraries', 'vendor', 'pkg'}
            is_library_path = bool(
                _LIBRARY_PATH_SEGMENTS & set(filename.replace('\\', '/').split('/'))
            )
            is_library_role = file_role in ('utility', 'data_model', 'orchestrator')

            if is_library_path or is_library_role:
                pass  # skip top-level call heuristic entirely
            else:
                issues.append({
                    "type": "style",
                    "severity": "low",
                    "line": script_line,
                    "message": "Top-level function calls detected without if __name__ == '__main__' guard",
                    "why_it_matters": "Importing this file, as a test does, also runs the program.",
                    "how_to_fix": "Put the call under `if __name__ == '__main__':`.",
                })

    return issues


# ----------------------------------------------------------
# Generate File-Specific Explanation
# ----------------------------------------------------------

def _generate_explanation(
    code: str,
    issues: List[Dict],
    security_issues: List[Dict],
    complexity: Dict[str, Any],
    quality_score: int,
    functions: List[str],
    imports: List[str],
    language: str,
    doc_coverage: float = 0.0,
    undocumented_count: int = 0,
    file_name: str = "",
    cohesion: Dict[str, Any] = None,
    depth: str = "senior",
    framework: str = ""
):
    """
    Build the deterministic explanation, then hand it to the Anthropic
    explanation layer as GROUNDED FALLBACK. Returns (text, source) where
    source is "llm" (real Anthropic output) or "deterministic" (the
    markdown below, verbatim). The findings are always deterministic; the
    LLM only paraphrases them. `depth` is the junior/senior toggle.
    """

    total_lines = len(code.splitlines())
    cc = complexity.get("cyclomatic_complexity", 1)
    depth = complexity.get("max_loop_depth", 0)
    branches = complexity.get("branches", 0)

    # 1. Contents. What the parser counted, never a guess at the purpose: the
    # old text called any file over 200 lines "a core module, managing
    # significant system logic".
    responsibilities = []
    if functions:
        fn_list = ", ".join(f"`{f}`" for f in functions[:5])
        suffix = f", plus {len(functions) - 5} more." if len(functions) > 5 else "."
        responsibilities.append(f"Defines {len(functions)} function(s): {fn_list}{suffix}")
    if imports:
        responsibilities.append(
            f"Imports {len(imports)} module(s), including: {', '.join(f'`{i}`' for i in imports[:3])}."
        )

    # 2. Design Observations
    design = []
    if doc_coverage < 100.0 and undocumented_count > 0:
        design.append(
            f"**Documentation:** Coverage is at {doc_coverage:.1f}% "
            f"({undocumented_count} functions/classes lack docstrings)."
        )

    if cc > 10:
        design.append(f"**Complexity:** High cyclomatic complexity ({cc}) indicates dense branching logic.")
    elif cc > 5:
        design.append(f"**Complexity:** Moderate complexity ({cc}) with {branches} branches.")

    # PHASE 2: same cohesion gate as the issue list — the prose must not
    # claim a size problem the issue list does not report.
    if cohesion and cohesion.get("should_flag_size"):
        design.append(
            f"**Size:** File length ({total_lines} lines) combined with low cohesion "
            f"({cohesion.get('module_cohesion', 0):.2f}) may impact maintainability."
        )

    # 3. Risk Analysis
    risks = []
    if security_issues:
        sev_counts = {}
        for s in security_issues:
            sev = s.get("severity", "Medium") if isinstance(s, dict) else "High"
            sev_counts[sev] = sev_counts.get(sev, 0) + 1
        sev_str = ", ".join(f"{v} {k}" for k, v in sorted(sev_counts.items()))
        risks.append(f"⚠️ **Security Risks:** Detected {len(security_issues)} issue(s) ({sev_str}).")

    real_issues = [i for i in issues if isinstance(i, dict)]
    if real_issues:
        risks.append(
            f"🛠 **Code Quality:** Static analysis found {len(real_issues)} "
            f"structural/style area(s) for improvement."
        )

    # Nothing observed and nothing found: say nothing.
    if not design and not risks:
        return "", "deterministic"

    # Assemble the deterministic Markdown (the grounding + the fallback)
    sections = (("Contents", responsibilities), ("Design Observations", design),
                ("Risk Analysis", risks))
    md = "\n\n".join(f"### {title}\n" + "\n".join(f"- {line}" for line in lines)
                     for title, lines in sections if lines)

    # PHASE 5: hand the deterministic findings to the Anthropic explanation
    # layer. When ENABLE_ANTHROPIC + a key are set it returns a real, grounded
    # LLM explanation; otherwise it returns `md` verbatim (source=deterministic).
    evidence = {
        "file_name": file_name,
        "language": language,
        "framework": framework,
        "complexity": complexity,
        "quality_score": quality_score,
        "cohesion": cohesion,
        "security_findings": [s for s in security_issues if isinstance(s, dict)],
        "issues": [i for i in issues if isinstance(i, dict)],
    }
    result = _llm_explain(evidence, deterministic_fallback=md, depth=depth)
    return result["text"], result["source"]


# ----------------------------------------------------------
# Generate File-Specific Suggestions
# ----------------------------------------------------------

def _generate_suggestions(
    complexity: Dict[str, Any],
    security_issues: List[Dict],
    functions: List[str],
    imports: List[str],
    code: str,
    issues: List[Dict] = None,
    cohesion: Dict[str, Any] = None
) -> List[str]:
    """
    Generate actionable, file-specific suggestions
    based on actual analysis signals.
    """

    suggestions = []

    # Complexity suggestions
    depth = complexity.get("max_loop_depth", 0)
    if depth >= 2:
        suggestions.append(
            "Consider reducing nested loops using sets, hash maps, or "
            "vectorized operations for better performance."
        )

    # Security suggestions
    if security_issues:
        sec_types = set()
        for s in security_issues:
            if isinstance(s, dict):
                sec_types.add(s.get("type", "security"))
        if "Hardcoded Credential" in sec_types:
            suggestions.append(
                "Move hardcoded credentials to environment variables or a secrets manager."
            )
        if "SQL Injection" in sec_types:
            suggestions.append(
                "Use parameterized queries or an ORM instead of string concatenation for SQL."
            )
        uses_shell = any(
            marker in str(s.get("description", ""))
            for s in security_issues if isinstance(s, dict)
            for marker in ("shell=True", "os.system"))
        if "Command Injection" in sec_types and uses_shell:
            suggestions.append(
                "Use subprocess with list arguments instead of shell commands."
            )

    # PHASE 2: cohesion-gated. The old rule fired on NON-BLANK lines > 200,
    # a different metric from the issue list's total-lines > 300, so a file
    # could be told to split with no corresponding issue. One gate now.
    if cohesion and cohesion.get("should_flag_size"):
        suggestions.append(
            f"This file has {cohesion.get('line_count', 0)} lines and low cohesion "
            f"({cohesion.get('module_cohesion', 0):.2f}). Consider splitting it into "
            "smaller, focused modules."
        )

    # Many functions suggestion
    if len(functions) > 15:
        suggestions.append(
            f"This file defines {len(functions)} functions. Consider grouping "
            "related functions into separate modules or classes."
        )

    # Many imports suggestion
    if len(imports) > 10:
        suggestions.append(
            f"This file has {len(imports)} imports — review for unused imports "
            "and consider lazy loading."
        )

    # No fallback. An empty list is the answer for a file with nothing wrong;
    # filler on two files in three teaches the reader to skip the section.
    return suggestions


# ----------------------------------------------------------
# Main Code Analysis Function
# ----------------------------------------------------------

def analyze_code(
    code: str,
    functions: List[str] = None,
    imports: List[str] = None,
    complexity_metrics: List[Dict] = None,
    language: str = "unknown",
    security_issues: List[Dict] = None,
    is_test_file: bool = False,
    **kwargs # PHASE 1: Accept extra args from file_result dict
) -> Dict:
    """
    Main code analysis function combining AI inference,
    heuristic analysis, and security scanning.

    Parameters
    ----------
    security_issues : List[Dict], optional
        Pre-computed security issues from the caller.
        If provided, detect_security_issues() is NOT called
        (eliminates duplicate analysis).
    is_test_file : bool
        If True and security_issues is None, passes context
        to detect_security_issues for filtering.
    """

    functions = functions or []
    imports = imports or []

    # ------------------------------------------------------
    # STEP 1: Security analysis
    # Use pre-computed issues from caller when available
    # to avoid duplicate analysis (single source of truth)
    # ------------------------------------------------------

    if security_issues is None:
        security_issues = detect_security_issues(code, is_test_file=is_test_file)

    # ------------------------------------------------------
    # STEP 2: Complexity from AST analyzer
    # ------------------------------------------------------

    comp_data = {
        "cyclomatic_complexity": 1,
        "max_loop_depth": 0,
        "branches": sum(fn.get("branches", 0) for fn in complexity_metrics) if complexity_metrics else 0
    }

    if complexity_metrics:
        deepest = max(complexity_metrics, key=lambda fn: fn.get("max_loop_depth", 0))
        worst = max(complexity_metrics, key=lambda fn: fn.get("cyclomatic_complexity", 1))
        comp_data["max_loop_depth"] = deepest.get("max_loop_depth", 0)
        comp_data["loop_line"] = deepest.get("line", 0)
        comp_data["cyclomatic_complexity"] = worst.get("cyclomatic_complexity", 1)
        comp_data["complexity_line"] = worst.get("line", 0)

    # ------------------------------------------------------
    # STEP 3: Issue probability
    # Derived from static analysis signals, so the same code
    # always scores the same.
    # ------------------------------------------------------

    line_count = len(code.splitlines())

    issue_probability = _compute_deterministic_probability(
        cc=comp_data["cyclomatic_complexity"],
        depth=comp_data["max_loop_depth"],
        sec_issues=security_issues,
        line_count=line_count
    )
    probs = [round(1.0 - issue_probability, 3), round(issue_probability, 3)]

    # ------------------------------------------------------
    # STEP 4: Heuristic issue detection
    # Single source of truth: complexity comes from the
    # ComplexityAnalyzer (step 3 above). _heuristic_analysis
    # generates issue messages FROM that complexity, not its
    # own competing calculation.
    # ------------------------------------------------------

    # Extract filename for __main__.py guard suppression
    _filename = ""
    if complexity_metrics and len(complexity_metrics) > 0:
        _filename = complexity_metrics[0].get("_filename", "")

    # Defect C: role is now passed explicitly by repository_review_engine.
    # Keep the legacy _file_role key as a fallback for any other caller.
    file_role = kwargs.get("file_role", kwargs.get("_file_role", "utility"))

    # PHASE 2: cohesion verdict computed once in repo_analyzer and passed
    # through. Computed here only for direct callers that omit it, so all
    # four size-related outputs below agree on one decision.
    cohesion = kwargs.get("cohesion") or size_verdict(code, _filename)

    heuristic_issues = _heuristic_analysis(code, complexity=comp_data, filename=_filename,
                                           file_role=file_role, cohesion=cohesion)
    issues = list(heuristic_issues)

    score_result = compute_quality_score(
        issue_probability,
        comp_data,
        security_issues,
        is_test_file=is_test_file
    )
    quality_score = score_result if isinstance(score_result, int) else score_result[0]
    breakdown = score_result[1] if isinstance(score_result, tuple) else {}

    # ------------------------------------------------------
    # STEP 5: Generate file-specific explanation
    # ------------------------------------------------------

    # Extract doc coverage if passed via complexity_metrics metadata
    _doc_coverage = 0.0
    _undocumented = 0
    if complexity_metrics and len(complexity_metrics) > 0:
        _doc_coverage = complexity_metrics[0].get("_doc_coverage", 0.0)
        _undocumented = complexity_metrics[0].get("_undocumented_count", 0)

    # PHASE 5: junior/senior explanation-depth toggle (caller-controlled).
    explanation_depth = kwargs.get("explanation_depth", "senior")

    explanation, explanation_source = _generate_explanation(
        code=code,
        issues=issues,
        security_issues=security_issues,
        complexity=comp_data,
        quality_score=quality_score,
        functions=functions,
        imports=imports,
        language=language,
        doc_coverage=_doc_coverage,
        undocumented_count=_undocumented,
        file_name=_filename,
        cohesion=cohesion,
        depth=explanation_depth,
        framework=kwargs.get("framework", "")
    )

    suggestions = _generate_suggestions(
        complexity=comp_data,
        security_issues=security_issues,
        issues=issues,
        functions=functions,
        imports=imports,
        code=code,
        cohesion=cohesion
    )

    # ------------------------------------------------------
    # STEP 6: Structured result
    # ------------------------------------------------------

    return {
        "language": language,
        "confidence_scores": {
            "issue_likely":   round(probs[1], 3),
            "issue_unlikely": round(probs[0], 3)
        },
        "code_quality_score": quality_score,
        "breakdown": breakdown,
        "analysis": {
            "issues":          issues,
            "security_risks":  security_issues,
            "time_complexity": "O(1)",   # kept for backward-compatible parsing
            "complexity":      comp_data,
            "explanation":     explanation,
            "explanation_source": explanation_source,   # PHASE 5: "llm" | "deterministic"
            "suggestions":     suggestions
        }
    }