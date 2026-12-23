"""
Every report names the commit it describes, and a commit can be asked for.

A report without one cannot be checked, because the branch has moved on.
"""

import subprocess

import pytest
from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.app import disk_guard, git_client
from backend.app.services import cache_manager, incremental, scan_queue
from backend.tests.test_scan_history import _fresh_db

URL = "https://github.com/acme/api"


def _git(cwd, *args):
    return subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
        cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture()
def origin(tmp_path, monkeypatch):
    """A real repository with an old commit, a new one, and one on a branch."""
    _fresh_db(monkeypatch)
    monkeypatch.setattr(main, "CLONE_CACHE", str(tmp_path / "clones"))
    monkeypatch.setattr(incremental, "CACHE_DIR", str(tmp_path / "prior"))
    monkeypatch.setattr(cache_manager, "CACHE_DIR", str(tmp_path))
    # The remote is a local path here, which the https-only rule refuses.
    real_env = git_client.git_env
    env = lambda: {**real_env(), "GIT_ALLOW_PROTOCOL": "file"}  # noqa: E731
    monkeypatch.setattr(git_client, "git_env", env)
    monkeypatch.setattr(disk_guard, "git_env", env)

    repo = tmp_path / "origin"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "uploadpack.allowAnySHA1InWant", "true")

    def commit(name, body):
        (repo / name).write_text(body, encoding="utf-8")
        _git(repo, "add", name)
        _git(repo, "commit", "-q", "-m", name)
        return _git(repo, "rev-parse", "HEAD")

    old = commit("old.py", "def old():\n    return 1\n")
    new = commit("new.py", "def new():\n    return 2\n")
    _git(repo, "checkout", "-q", "-b", "side", old)
    side = commit("side.py", "def side():\n    return 3\n")
    _git(repo, "checkout", "-q", "main")

    real_clone = disk_guard.clone_with_limit
    monkeypatch.setattr(disk_guard, "clone_with_limit",
                        lambda _url, dest, **kw: real_clone(repo.as_uri(), dest, **kw))

    def scan(sha=None):
        scan_id = sm.create_scan(URL)
        main.run_scan_pipeline(scan_id, URL, commit=sha)
        done = sm.get_scan(scan_id)
        assert done["status"] == "complete", done
        report = done["result"]
        return report, sorted(f["file_path"] for f in report["file_reports"])

    return scan, old, new, side


def test_a_report_names_its_commit_and_time(origin):
    scan, _old, new, _side = origin
    report, files = scan()
    assert report["commit_sha"] == new
    assert report["scanned_at"].endswith("+00:00")
    assert files == ["new.py", "old.py"]


def test_any_commit_can_be_scanned_and_the_next_scan_is_the_branch_again(origin):
    scan, old, new, side = origin
    for sha, expected in ((side, ["old.py", "side.py"]), (old, ["old.py"]),
                          (None, ["new.py", "old.py"])):
        report, files = scan(sha)
        assert report["commit_sha"] == (sha or new)
        assert files == expected


def test_a_fetch_that_passes_the_size_limit_is_refused(origin, monkeypatch):
    monkeypatch.setattr(disk_guard, "dir_size_bytes", lambda _p: 2 * 1024 ** 3)
    monkeypatch.setattr(disk_guard, "clone_with_limit", lambda *a, **k: None)
    monkeypatch.setattr(main, "run_git", lambda *a, **k: "")
    monkeypatch.setattr(disk_guard, "force_rmtree", lambda _p: None)
    scan_id = sm.create_scan(URL)
    main.run_scan_pipeline(scan_id, URL, commit="a" * 40)
    assert sm.get_scan(scan_id)["error_code"] == "repo_too_large"


def test_only_a_full_sha_is_accepted_and_it_reaches_the_scan(monkeypatch):
    from backend.app import api_guard

    _fresh_db(monkeypatch)
    api_guard.reset_rate_limiter()
    monkeypatch.setenv("RATE_LIMIT_PER_MINUTE", "100")
    ran = []

    def scan(scan_id, _url, _depth, commit):
        ran.append(commit)
        sm.complete_scan(scan_id, {})

    monkeypatch.setattr(main, "run_scan_pipeline", scan)
    with TestClient(main.app) as client:
        def post(commit):
            return client.post("/scan", json={"repo_path": URL, "commit": commit})
        for bad in ("main", "abc1234", "--upload-pack=x", "g" * 40, "a" * 41, "a" * 40 + "\n", ""):
            assert post(bad).status_code == 422, bad
        assert post("AB" * 20).status_code == 200
        assert post(None).status_code == 200
        assert scan_queue.wait_idle(10)
    assert ran == ["ab" * 20, None]
