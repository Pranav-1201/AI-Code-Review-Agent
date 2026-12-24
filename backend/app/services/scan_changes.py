"""What changed between two scans of one repository."""

import re
from collections import defaultdict
from typing import Dict, List

# The report states the full count and lists this many of each.
MAX_LISTED = 50

_SEVERITY = {"critical": 0, "high": 1, "medium": 2, "low": 3}

# A measurement, not a digit in a name: "(35)" but not "h11" or "SHA-1".
_NUMBER = re.compile(r"(?<![\w.-])\d+(?:\.\d+)?(?![\w-])")


def _findings(report: Dict) -> Dict[tuple, List[Dict]]:
    """Findings by what identifies them across commits.

    Lines move and measurements drift, so neither is part of the identity.
    """
    found = defaultdict(list)
    for file in report["file_reports"]:
        path = file.get("file_path") or ""
        for issue in file.get("issues") or []:
            message = issue.get("message") or ""
            kind = issue.get("type") or ""
            found[(path, kind, _NUMBER.sub("#", message))].append({
                "file": path, "line": issue.get("line"), "type": kind,
                "severity": issue.get("severity"), "message": message})
    return found


def _missing(these: Dict, those: Dict) -> List[Dict]:
    """The findings of `these` that `those` lacks, the worst first.

    If the other scan has some of the same kind in the file, nothing tells which
    of them is the extra one, so its line is left out.
    """
    extra = [{**finding, "line": None} if key in those else finding
             for key, findings in these.items()
             for finding in findings[len(those.get(key, ())):]]
    return sorted(extra, key=lambda f: (
        _SEVERITY.get(str(f["severity"]).lower(), 4), f["file"], f["line"] or 0))


def compare(old: Dict, new: Dict) -> Dict:
    """The new and the gone findings of `new` against the older report `old`."""
    before, after = _findings(old), _findings(new)
    added, gone = _missing(after, before), _missing(before, after)

    unreliable = []
    # Another analyzer version finds other things in the same code.
    version = new.get("analyzer_version")
    if not version or old.get("analyzer_version") != version:
        unreliable.append("analyzer")
    # A file left out of one scan looks like fixed or new findings.
    if old.get("files_over_limit") or new.get("files_over_limit"):
        unreliable.append("files")

    return {
        "previous": {
            "commit_sha": old.get("commit_sha"),
            "scanned_at": old.get("scanned_at"),
            "health_score": (old.get("repository_summary") or {}).get("health_score"),
        },
        "new": added[:MAX_LISTED], "new_count": len(added),
        "gone": gone[:MAX_LISTED], "gone_count": len(gone),
        "unreliable": unreliable,
    }
