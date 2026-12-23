"""What changed since the previous scan of the same repository."""

import json

import backend.app.services.scan_manager as sm
from backend.app.services import scan_changes
from backend.app.services.scan_changes import compare
from backend.tests.test_scan_history import _fresh_db

REPO = "https://github.com/acme/a"


def _issue(message, type="security", line=1, severity="High"):
    return {"type": type, "message": message, "line": line, "severity": severity}


def _report(sha, files, score=80, analyzer="v1", **extra):
    return {
        "repository_summary": {"health_score": score, "files_analyzed": len(files)},
        "file_reports": [{"file_path": p, "issues": i} for p, i in files.items()],
        "commit_sha": sha * 40, "scanned_at": f"2026-01-0{ord(sha) - 96}T00:00:00+00:00",
        "analyzer_version": analyzer, "files_over_limit": 0, **extra}


def _finish(report, commit=None, repo=REPO):
    scan_id = sm.create_scan(repo, commit=commit)
    sm.complete_scan(scan_id, report)
    return scan_id, sm.get_scan(scan_id)["result"].get("changes")


def test_new_and_gone_findings():
    old = _report("a", {"a.py": [_issue("eval"), _issue("pickle")]}, score=70)
    new = _report("b", {"a.py": [_issue("eval", line=90)], "b.py": [_issue("exec", line=4)]}, score=75)
    changes = compare(old, new)
    assert changes["new"] == [{"file": "b.py", "line": 4, "type": "security",
                               "severity": "High", "message": "exec"}]
    assert [c["message"] for c in changes["gone"]] == ["pickle"]
    assert (changes["new_count"], changes["gone_count"]) == (1, 1)
    assert changes["previous"] == {"commit_sha": "a" * 40, "health_score": 70,
                                   "scanned_at": "2026-01-01T00:00:00+00:00"}
    assert changes["unreliable"] == []


def test_a_moved_line_or_a_changed_measurement_is_the_same_finding():
    old = _report("a", {"a.py": [_issue("High cyclomatic complexity (35)")]})
    new = _report("b", {"a.py": [_issue("High cyclomatic complexity (36)", line=50)]})
    changes = compare(old, new)
    assert (changes["new_count"], changes["gone_count"]) == (0, 0)


def test_digits_inside_a_name_still_tell_findings_apart():
    old = _report("a", {"a.py": [_issue("Unused import: h11")]})
    new = _report("b", {"a.py": [_issue("Unused import: h2")]})
    assert compare(old, new)["new_count"] == 1


def test_the_same_finding_twice_in_a_file_is_counted():
    old = _report("a", {"a.py": [_issue("eval", line=1)]})
    new = _report("b", {"a.py": [_issue("eval", line=1), _issue("eval", line=9)]})
    changes = compare(old, new)
    assert (changes["new_count"], changes["gone_count"]) == (1, 0)


def test_the_list_is_short_and_the_worst_come_first():
    old = _report("a", {})
    issues = [_issue(f"name_{n}x", severity="Low") for n in range(80)]
    new = _report("b", {"a.py": [*issues, _issue("bad", severity="Critical")]})
    changes = compare(old, new)
    assert changes["new_count"] == 81
    assert len(changes["new"]) == scan_changes.MAX_LISTED
    assert changes["new"][0]["message"] == "bad"


def test_it_says_when_the_comparison_is_unreliable():
    base = _report("a", {})
    assert compare(base, _report("b", {}, analyzer="v2"))["unreliable"] == ["analyzer"]
    assert compare(base, _report("b", {}, files_over_limit=3))["unreliable"] == ["files"]
    # Reports from before the version was recorded.
    del base["analyzer_version"]
    assert compare(base, _report("b", {}))["unreliable"] == ["analyzer"]


def test_a_scan_is_compared_with_the_previous_commit(monkeypatch):
    _fresh_db(monkeypatch)
    one = {"a.py": [_issue("eval")]}
    assert _finish(_report("a", one))[1] is None
    assert _finish(_report("a", one))[1] is None, "the same commit has no changes"
    _, changes = _finish(_report("b", {}))
    assert changes["gone_count"] == 1
    # A second scan of b still compares with a.
    assert _finish(_report("b", {}))[1]["previous"]["commit_sha"] == "a" * 40


def test_a_chosen_commit_takes_no_part(monkeypatch):
    _fresh_db(monkeypatch)
    _finish(_report("a", {}))
    assert _finish(_report("b", {}), commit="b" * 40)[1] is None
    assert _finish(_report("c", {}))[1]["previous"]["commit_sha"] == "a" * 40


def test_the_comparison_outlives_the_older_report(monkeypatch):
    _fresh_db(monkeypatch)
    monkeypatch.setenv("MAX_SCANS_PER_REPO", "1")
    _finish(_report("a", {"a.py": [_issue("eval")]}))
    scan_id, _ = _finish(_report("b", {}))
    assert sm.get_scan(scan_id)["result"]["changes"]["gone_count"] == 1


def test_a_damaged_older_report_does_not_fail_the_scan(monkeypatch):
    _fresh_db(monkeypatch)
    _finish(_report("a", {}))
    for broken in ("{broken", json.dumps({"file_reports": "text"}), json.dumps([1])):
        sm._get_connection().execute("UPDATE scan_states SET result = ?", (broken,))
        scan_id, changes = _finish(_report("b", {}))
        assert changes is None
        assert sm.get_scan(scan_id)["status"] == "complete"
        sm._get_connection().execute("DELETE FROM scan_states WHERE scan_id = ?", (scan_id,))


def test_a_failed_scan_has_no_comparison(monkeypatch):
    _fresh_db(monkeypatch)
    _finish(_report("a", {}))
    assert _finish({"error": "clone failed"})[1] is None
