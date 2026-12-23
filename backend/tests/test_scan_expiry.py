"""
A report link outlives its report.

Retention deletes the report and the code, which are nearly all of the size.
The row stays, so that an old link says what it was and offers a new scan.
"""

import json
import uuid

from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.tests.test_scan_history import _fresh_db

SHA = "a" * 40


def _finish(repo="https://github.com/acme/a", score=80, **extra):
    scan_id = sm.create_scan(repo)
    sm.complete_scan(scan_id, {
        "repository_summary": {"health_score": score, "files_analyzed": 2},
        "file_reports": [{"file_path": "a.py", "issues": [{}], "content": "x = 1"}],
        "commit_sha": SHA, **extra})
    return scan_id


def _keep_one(monkeypatch):
    monkeypatch.setenv("MAX_SCANS_PER_REPO", "1")


def test_an_expired_scan_keeps_its_row_and_loses_its_report(monkeypatch):
    _fresh_db(monkeypatch)
    _keep_one(monkeypatch)
    old, new = _finish(score=61), _finish()

    scan = sm.get_scan(old)
    assert scan["status"] == "complete" and scan["expired"] is True
    assert scan["result"] is None
    assert scan["commit_sha"] == SHA
    assert scan["summary"] == {"health_score": 61, "files_analyzed": 2, "issues_found": 1}
    assert sm.get_file_code(old, "a.py") is None
    assert sm.get_scan(new)["expired"] is False


def test_a_failed_scan_is_deleted_whole(monkeypatch):
    _fresh_db(monkeypatch)
    _keep_one(monkeypatch)
    failed = sm.create_scan("r")
    sm.complete_scan(failed, {"error": "clone failed"})
    _finish("r")
    assert sm.get_scan(failed) is None


def test_an_expired_scan_is_finished_for_the_queue(monkeypatch):
    """Not joined by a new request, and not counted as one still running."""
    _fresh_db(monkeypatch)
    _keep_one(monkeypatch)
    repo = "https://github.com/acme/a"

    def admit():
        return sm.admit_scan(repo, "senior", None, "client", daily_limit=0,
                             max_active=1, max_queued=5)

    first, _ = admit()
    sm.complete_scan(first, {"file_reports": []})
    _finish(repo)
    assert sm.get_scan(first)["expired"]
    second, created = admit()
    assert created and second != first


def test_numbers_are_saved_before_an_older_report_is_dropped(monkeypatch):
    """Rows from before the summary and commit columns existed."""
    _fresh_db(monkeypatch)
    old = _finish(score=42)
    sm._get_connection().execute("UPDATE scan_states SET summary = NULL, scanned_sha = NULL")
    _keep_one(monkeypatch)
    _finish()
    scan = sm.get_scan(old)
    assert scan["expired"]
    assert scan["summary"]["health_score"] == 42 and scan["commit_sha"] == SHA


def test_a_damaged_old_report_does_not_stop_the_cleanup(monkeypatch):
    _fresh_db(monkeypatch)
    old = _finish()
    sm._get_connection().execute(
        "UPDATE scan_states SET summary = NULL, scanned_sha = NULL, result = '{broken'")
    _keep_one(monkeypatch)
    _finish()
    assert sm.get_scan(old)["expired"]


def test_expired_rows_have_a_ceiling(monkeypatch):
    _fresh_db(monkeypatch)
    _keep_one(monkeypatch)
    monkeypatch.setattr(sm, "MAX_SCAN_ROWS", 3)
    ids = [_finish() for _ in range(5)]
    assert [sm.get_scan(i) is not None for i in ids] == [False, False, True, True, True]


def test_history_is_the_scans_asked_for_and_no_others(monkeypatch):
    _fresh_db(monkeypatch)
    mine, theirs = _finish(), _finish("https://github.com/other/not-mine")
    with TestClient(main.app) as client:
        waiting = sm.create_scan("https://github.com/acme/b")
        assert client.get("/scans").json() == {"scans": []}
        body = client.get("/scans", params={"ids": f"{mine},{waiting},{uuid.uuid4()}"}).json()
        assert [row["id"] for row in body["scans"]] == [waiting, mine]
        assert "not-mine" not in json.dumps(body) and theirs not in json.dumps(body)

        running, done = body["scans"]
        assert done["status"] == "complete" and done["commit_sha"] == SHA
        assert done["expired"] is False and running["status"] == "queued"

        for bad in ("not-an-id", mine + "'", ",".join(str(uuid.uuid4()) for _ in range(101))):
            assert client.get("/scans", params={"ids": bad}).status_code == 422
