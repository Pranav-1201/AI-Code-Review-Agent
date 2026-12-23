"""
What a user is told when a scan fails.

The stored error used to be str(exception): a git command line with a server
path in it. Each failure now has a code and a sentence, and the detail goes to
the log only.
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import main
from backend.app import disk_guard, git_client, scan_errors
from backend.app.scan_errors import classify
from backend.app.services.repo_analyzer import RepoAnalyzer, UnsupportedRepositoryError
from backend.tests.test_scan_history import _fresh_db

import backend.app.services.scan_manager as sm

URL = "https://github.com/acme/api"


def _git_failure(stderr):
    return subprocess.CalledProcessError(
        128, ["git", "clone", "--", URL, "/srv/cache/0a1b"], stderr=stderr)


# The stderr texts below were captured from real clones on 2026-12-23.
@pytest.mark.parametrize("exc, code", [
    # GitHub, GitLab and Bitbucket all ask for a login whether the repository
    # is private or does not exist, so the two cannot be told apart.
    (_git_failure("fatal: could not read Username for 'https://github.com': "
                  "terminal prompts disabled"), "repo_not_found"),
    (_git_failure("remote: Repository not found.\nfatal: repository "
                  "'https://github.com/acme/api/' not found"), "repo_not_found"),
    (_git_failure("fatal: unable to access 'https://github.invalid/a/b/': "
                  "Could not resolve host: github.invalid"), "host_unreachable"),
    (_git_failure("fatal: remote error: upload-pack: not our ref 1111"), "commit_not_found"),
    (_git_failure("something new"), "download_failed"),
    (_git_failure(None), "download_failed"),
    (subprocess.TimeoutExpired(["git", "fetch"], 300), "timeout"),
    (disk_guard.RepoTooLargeError(2048, 1024), "repo_too_large"),
    (UnsupportedRepositoryError("No analysable source files found."), "unsupported"),
    (KeyError("C:\\srv\\secret"), "internal"),
])
def test_every_failure_has_a_code_and_a_clean_sentence(exc, code):
    error = classify(exc)
    assert error.code == code
    assert error.message.endswith(".")
    for leak in ("git", "/srv", "C:\\", "128", "Traceback", "Errno"):
        assert leak not in error.message.replace("github", "")


def test_the_size_limit_is_named():
    assert "1024 MB" in classify(disk_guard.RepoTooLargeError(2048, 1024)).message


def test_a_failed_scan_stores_the_sentence_and_logs_the_detail(monkeypatch, caplog, tmp_path):
    _fresh_db(monkeypatch)
    monkeypatch.setattr(main, "CLONE_CACHE", str(tmp_path))

    def refuse(url, dest, **_):
        raise _git_failure("fatal: could not read Username")

    monkeypatch.setattr(disk_guard, "clone_with_limit", refuse)
    scan_id = sm.create_scan(URL)
    main.run_scan_pipeline(scan_id, URL)

    scan = sm.get_scan(scan_id)
    assert scan["status"] == "error"
    assert scan["error_code"] == "repo_not_found"
    assert "private" in scan["error"]
    assert str(tmp_path) not in str(scan)
    assert "could not read Username" in caplog.text


def test_an_unknown_scan_is_a_404(monkeypatch):
    _fresh_db(monkeypatch)
    with TestClient(main.app) as client:
        response = client.get("/scan/does-not-exist")
    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()


def test_a_file_that_cannot_be_reviewed_does_not_quote_the_exception(monkeypatch):
    from backend.app.services import repository_review_engine as engine

    def boom(*_, **__):
        raise RuntimeError("/srv/app/internal.py exploded")

    monkeypatch.setattr(engine, "analyze_code", boom)
    monkeypatch.setattr(engine._cache_manager, "get", lambda *a, **k: None)
    monkeypatch.setattr(engine._cache_manager, "set", lambda *a, **k: None)
    report = engine.analyze_single_file(
        {"content": "x = 1\n", "file_name": "a.py", "file_path": "a.py"},
        engine.HeuristicRefactorEngine())
    assert "exploded" not in str(report)
    assert any(i["type"] == "analysis_error" for i in report["issues"])


# ----------------------------------------------------------
# git itself
# ----------------------------------------------------------

def test_git_never_prompts_and_never_uses_stored_credentials():
    env = git_client.git_env()
    assert env["GIT_TERMINAL_PROMPT"] == "0"
    assert env["GCM_INTERACTIVE"] == "never"
    assert env["GIT_ALLOW_PROTOCOL"] == "https"
    shown = subprocess.run([*git_client.GIT, "config", "--get-all", "credential.helper"],
                           capture_output=True, text=True, env=env)
    # An empty value resets every helper configured before it.
    assert shown.stdout.endswith("\n") and shown.stdout.splitlines()[-1] == ""


def test_a_failing_clone_keeps_what_git_said(tmp_path):
    with pytest.raises(subprocess.CalledProcessError) as failure:
        disk_guard.clone_with_limit(
            URL, str(tmp_path / "x"), poll_seconds=0.05,
            command=[sys.executable, "-c",
                     "import sys; sys.stderr.write('y' * 200000 + ' not found'); sys.exit(128)"])
    assert failure.value.stderr.endswith("not found")
    assert len(failure.value.stderr) <= git_client.MAX_STDERR


def test_a_link_in_a_repository_is_not_followed(tmp_path):
    outside = tmp_path / "outside.py"
    outside.write_text("SECRET = 'do not read me'\n", encoding="utf-8")
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / "real.py").write_text("x = 1\n", encoding="utf-8")
    try:
        os.symlink(outside, repo / "linked.py")
    except OSError:
        pytest.skip("this account may not create symbolic links")
    files = RepoAnalyzer().analyze_repository(str(repo))
    assert [f["file_path"] for f in files] == ["real.py"]
