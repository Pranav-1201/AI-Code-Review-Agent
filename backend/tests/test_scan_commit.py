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
    _git(repo, "config", "uploadpack.allowFilter", "true")

    def commit(name, body):
        (repo / name).write_text(body, encoding="utf-8")
        _git(repo, "add", name)
        _git(repo, "commit", "-q", "-m", name)
        return _git(repo, "rev-parse", "HEAD")

    old = commit("old.py", "def old():\n    return 1\n")
    new = commit("new.py", "def new():\n    return 2\n")
    _git(repo, "checkout", "-q", "-b", "side", old)
    side = commit("side.py", "def side():\n    return 3\n")
    # Like a commit of a fork: the server hands it out, no branch has it.
    _git(repo, "checkout", "-q", "-b", "fork", old)
    fork = commit("fork.py", "def fork():\n    return 4\n")
    _git(repo, "checkout", "-q", "main")
    _git(repo, "branch", "-q", "-D", "fork")

    real_clone = disk_guard.clone_with_limit
    monkeypatch.setattr(disk_guard, "clone_with_limit",
                        lambda _url, dest, **kw: real_clone(repo.as_uri(), dest, **kw))

    def scan(sha=None, fails=False):
        scan_id = sm.create_scan(URL)
        main.run_scan_pipeline(scan_id, URL, commit=sha)
        done = sm.get_scan(scan_id)
        if fails:
            return done["error_code"]
        assert done["status"] == "complete", done
        report = done["result"]
        return report, sorted(f["file_path"] for f in report["file_reports"])

    return scan, old, new, side, fork, repo


def test_a_report_names_its_commit_and_time(origin):
    scan, _old, new, *_ = origin
    report, files = scan()
    assert report["commit_sha"] == new
    assert report["scanned_at"].endswith("+00:00")
    assert files == ["new.py", "old.py"]


def test_any_commit_can_be_scanned_and_the_next_scan_is_the_branch_again(origin):
    scan, old, new, side, *_ = origin
    for sha, expected in ((side, ["old.py", "side.py"]), (old, ["old.py"]),
                          (None, ["new.py", "old.py"])):
        report, files = scan(sha)
        assert report["commit_sha"] == (sha or new)
        assert files == expected


def test_a_clone_has_the_whole_history_without_the_old_contents(origin, tmp_path):
    scan, old, _new, side, *_ = origin
    scan()
    clone = next((tmp_path / "clones").iterdir())
    assert _git(clone, "cat-file", "-t", old) == "commit"
    assert _git(clone, "config", "remote.origin.partialclonefilter") == "blob:none"
    # The commit of another branch brings a file the clone has never had.
    assert scan(side)[1] == ["old.py", "side.py"]


def test_a_commit_that_no_branch_or_tag_has_is_refused(origin, tmp_path):
    scan, _old, new, _side, fork, repo = origin
    assert _git(repo, "cat-file", "-t", fork) == "commit"
    assert scan(fork, fails=True) == "commit_not_found"
    assert scan("1" * 40, fails=True) == "commit_not_found"
    # Refused without being downloaded: that would be outside the size limit.
    clone = next((tmp_path / "clones").iterdir())
    with pytest.raises(subprocess.CalledProcessError):
        git_client.run_git(str(clone), "cat-file", "-e", fork, timeout=20)
    assert scan()[0]["commit_sha"] == new       # the clone still works
    _git(repo, "tag", "v1", fork)
    assert scan(fork)[1] == ["fork.py", "old.py"]


def test_a_growing_fetch_is_killed_and_the_clone_removed(origin, monkeypatch, tmp_path):
    scan, old, *_ = origin
    scan()
    clone = next((tmp_path / "clones").iterdir())
    monkeypatch.setattr(disk_guard, "dir_size_bytes", lambda _p: 2 * 1024 ** 3)
    assert scan(old, fails=True) == "repo_too_large"
    assert not clone.exists()


def test_a_checkout_that_unpacks_past_the_limit_is_refused(origin, monkeypatch, tmp_path):
    """Zeros: about 3 MB as a file, a few kB in the clone."""
    scan, _old, _new, _side, _fork, repo = origin
    scan()
    clone = next((tmp_path / "clones").iterdir())
    _git(repo, "checkout", "-q", "-b", "bomb")
    (repo / "big.bin").write_bytes(bytes(3 * 1024 ** 2))
    _git(repo, "add", "big.bin")
    _git(repo, "commit", "-q", "-m", "big")
    sha = _git(repo, "rev-parse", "HEAD")
    monkeypatch.setenv("MAX_REPO_MB", "2")
    assert scan(sha, fails=True) == "repo_too_large"
    assert not clone.exists()


def test_the_next_scan_says_what_is_new_and_does_not_guess_the_line(origin):
    """A second call above the first moves it. Neither line is known to be new."""
    scan, *_, repo = origin
    call = "def run_{0}(name):\n    os.system('ls ' + name)\n"

    def push(text):
        (repo / "tool.py").write_text("import os\n" + text, encoding="utf-8")
        _git(repo, "add", "tool.py")
        _git(repo, "commit", "-q", "-m", "tool")

    def new_security():
        changes = scan()[0]["changes"]
        assert (changes["gone_count"], changes["unreliable"]) == (0, [])
        return [(f["file"], f["line"]) for f in changes["new"] if f["type"] == "security"]

    assert "changes" not in scan()[0]
    push(call.format("a"))
    assert new_security() == [("tool.py", 3)]
    push(call.format("b") + call.format("a"))
    assert new_security() == [("tool.py", None)]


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
