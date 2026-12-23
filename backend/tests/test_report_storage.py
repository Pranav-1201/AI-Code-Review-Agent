"""
The stored report: small, with each file's code beside it, and bounded.

click's report was 4.3 MB, sent whole on every load. 95% of it was source code
the page shows one file at a time.
"""

import json
import os
import threading

from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.app import disk_guard
from backend.database import connection, review_repository
from backend.tests.test_scan_history import _complete, _fresh_db

CODE = "def f():\n    return 1\n" * 400


def _result():
    return {
        "repository_summary": {"health_score": 80, "files_analyzed": 1},
        "file_reports": [{
            "file_path": "src/a b.py", "score": 90, "issues": [{"message": "x"}],
            "content": CODE, "original_code": CODE, "improved_code": CODE + "#",
            "patch": "--- a\n+++ b\n", "refactor_changes": [{"kind": "docstring"}],
        }],
    }


def test_the_report_leaves_the_code_out_and_says_so(monkeypatch):
    _fresh_db(monkeypatch)
    result = _result()
    scan_id = sm.create_scan("repo")
    sm.complete_scan(scan_id, result)

    stored = sm.get_scan(scan_id)["result"]["file_reports"][0]
    assert "return 1" not in json.dumps(stored)
    assert stored == {"file_path": "src/a b.py", "score": 90,
                      "issues": [{"message": "x"}],
                      "code_on_demand": True, "suggested_edit_count": 1}
    # The caller still needs the whole result for the prior-scan store.
    assert result == _result()


def test_one_file_is_served_from_the_store(monkeypatch):
    _fresh_db(monkeypatch)
    scan_id = sm.create_scan("repo")
    sm.complete_scan(scan_id, _result())
    with TestClient(main.app) as client:
        ok = client.get(f"/scan/{scan_id}/file", params={"path": "src/a b.py"})
        assert ok.status_code == 200
        assert ok.json() == {"original_code": CODE, "improved_code": CODE + "#",
                             "patch": "--- a\n+++ b\n",
                             "refactor_changes": [{"kind": "docstring"}]}
        for scan, path in ((scan_id, "../../main.py"), (scan_id, "main.py"),
                           ("other", "src/a b.py")):
            assert client.get(f"/scan/{scan}/file", params={"path": path}).status_code == 404
        assert client.get(f"/scan/{scan_id}/file").status_code == 422


def test_a_file_needs_the_api_key_like_every_other_route(monkeypatch):
    monkeypatch.setenv("API_KEY", "k")
    with TestClient(main.app) as client:
        assert client.get("/scan/x/file", params={"path": "a/stream"}).status_code == 401
        assert client.get("/scan/x/file", params={"path": "a", "api_key": "k"}).status_code == 401


def test_history_does_not_read_the_reports(monkeypatch):
    _fresh_db(monkeypatch)
    scan_id = _complete("https://github.com/acme/a", 73, 12, [3, 4])
    db = sm._get_connection()
    db.execute("UPDATE scan_states SET result = 'not json'")
    assert sm.list_scans([scan_id])[0]["issues_found"] == 7


def test_history_of_an_older_database_is_filled_in_once(monkeypatch):
    _fresh_db(monkeypatch)
    scan_id = _complete("https://github.com/acme/a", 73, 12, [3, 4])
    db = sm._get_connection()
    db.execute("UPDATE scan_states SET summary = NULL")
    assert sm.list_scans([scan_id])[0]["issues_found"] == 7
    assert db.execute("SELECT summary FROM scan_states").fetchone()[0]


def test_only_the_newest_reports_are_kept(monkeypatch):
    _fresh_db(monkeypatch)
    monkeypatch.setenv("MAX_SCANS_PER_REPO", "2")
    monkeypatch.setenv("MAX_STORED_SCANS", "3")
    running = sm.create_scan("a")

    def finish(repo):
        scan_id = sm.create_scan(repo)
        sm.complete_scan(scan_id, _result())
        return scan_id

    def has_report(scan_id):
        return sm.get_scan(scan_id)["result"] is not None

    a = [finish("a") for _ in range(3)]
    assert [has_report(i) for i in a] == [False, True, True]
    b = [finish("b") for _ in range(2)]
    assert [has_report(i) for i in a + b] == [False, False, True, True, True]
    assert sm.get_scan(running) is not None, "a scan still running was deleted"

    files = {r[0] for r in sm._get_connection().execute("SELECT scan_id FROM scan_files")}
    assert files == {a[2], *b}


def test_deleting_scans_gives_the_space_back(monkeypatch):
    path = _fresh_db(monkeypatch)
    monkeypatch.setenv("MAX_SCANS_PER_REPO", "1")
    big = _result()
    big["file_reports"][0]["issues"] = [{"message": os.urandom(500).hex()} for _ in range(2000)]
    for result in (big, _result()):
        sm.complete_scan(sm.create_scan("a"), result)
    db = sm._get_connection()
    assert db.execute("PRAGMA freelist_count").fetchone()[0] == 0
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchall()
    assert os.path.getsize(path) < 200_000


def test_the_store_survives_many_threads(monkeypatch):
    """Request threads and the scan thread share one connection."""
    _fresh_db(monkeypatch)
    errors = []

    def work(n):
        try:
            for i in range(15):
                scan_id = sm.create_scan(f"repo-{n}")
                sm.update_scan(scan_id, "analyzing", i)
                assert sm.get_scan(scan_id)["progress"] == i
                sm.complete_scan(scan_id, _result())
                sm.list_scans([scan_id])
        except Exception as exc:  # noqa: BLE001 - reported below
            errors.append(repr(exc))

    threads = [threading.Thread(target=work, args=(n,)) for n in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []


def test_the_file_cache_has_a_ceiling(tmp_path):
    nested = tmp_path / "incremental"
    nested.mkdir()
    (nested / "prior.json").write_bytes(b"x" * 900_000)
    for n in range(4):
        path = tmp_path / f"{n}.json"
        path.write_bytes(b"x" * 400_000)
        os.utime(path, (1000 + n, 1000 + n))
    assert disk_guard.evict_files(str(tmp_path), max_mb=1) == 2
    assert sorted(p.name for p in tmp_path.iterdir()) == ["2.json", "3.json", "incremental"]
    assert (nested / "prior.json").exists()
    assert disk_guard.evict_files(str(tmp_path / "missing")) == 0


def test_votes_have_a_ceiling(monkeypatch, tmp_path):
    monkeypatch.setattr(connection, "DB_PATH", tmp_path / "v.db")
    monkeypatch.setattr(review_repository, "MAX_FEEDBACK_ROWS", 3)
    connection.init_db()
    for _ in range(5):
        review_repository.record_feedback(1, "k", "up")
    assert review_repository.get_precision_estimate()["total"] == 3
