"""Every value a caller can send is checked before anything acts on it."""

import pytest

from backend.app import api_guard
from backend.app.api_guard import RepoUrlError, validate_repo_url
from backend.tests.test_api_security import VALID_REPO, client, no_clone  # noqa: F401


@pytest.mark.parametrize("given, kept", [
    ("https://github.com/psf/requests", "https://github.com/psf/requests"),
    ("https://github.com/psf/requests/", "https://github.com/psf/requests"),
    ("https://github.com/psf/requests.git", "https://github.com/psf/requests"),
    ("  HTTPS://GitHub.com/psf/requests.git/ ", "https://github.com/psf/requests"),
    ("https://github.com:443/psf/requests", "https://github.com/psf/requests"),
    # GitLab nests groups, so its paths may be longer.
    ("https://gitlab.com/group/sub/project", "https://gitlab.com/group/sub/project"),
])
def test_one_repository_has_one_address(given, kept):
    """The address keys the clone cache, the history and the queue."""
    assert validate_repo_url(given) == kept


@pytest.mark.parametrize("bad", [
    "https://github.com/psf",
    "https://github.com/psf/../torvalds/linux",
    "https://github.com/../../etc",
    "https://github.com/psf/requests/../../x/y",
    "https://github.com/psf/requests/tree/main",
    "https://github.com/psf/%2e%2e/x",
    "https://github.com/psf//requests",
    "https://github.com/psf/requests?ref=x",
    "https://github.com/psf/requests#readme",
    "https://github.com/psf/-requests",
    "https://github.com/psf/re quests",
    "https://github.com/psf/requests\n--upload-pack=x",
    "https://github.com/psf/.git",
    "https://github.com:8443/psf/requests",
    "https://github.com:99999/psf/requests",
    "https://[github.com/psf/requests",
    "https://gitlab.com/" + "/".join("abcdefghijkl"),
])
def test_anything_else_is_refused(bad):
    with pytest.raises(RepoUrlError):
        validate_repo_url(bad)


@pytest.mark.parametrize("depth", ["expert", "", None, 3, "senior; rm"])
def test_explanation_depth_is_a_closed_list(client, no_clone, depth):  # noqa: F811
    c, _ = client
    r = c.post("/scan", json={"repo_path": VALID_REPO, "explanation_depth": depth})
    assert r.status_code == 422
    assert not no_clone


@pytest.mark.parametrize("limit, status", [
    ("-1", 422), ("0", 422), ("101", 422), ("many", 422), ("1", 200), ("100", 200)])
def test_history_length_is_bounded(client, limit, status):  # noqa: F811
    c, _ = client
    assert c.get("/scans", params={"limit": limit}).status_code == status


@pytest.mark.parametrize("change", [
    {"vote": "meh"}, {"finding_key": ""}, {"finding_key": "k" * 501},
    {"review_id": -1}, {"review_id": 2 ** 63}])
def test_feedback_is_checked(client, change):  # noqa: F811
    c, _ = client
    body = {"review_id": 1, "finding_key": "a.py:1:eval", "vote": "up", **change}
    assert c.post("/feedback", json=body).status_code == 422


@pytest.mark.parametrize("method, path", [
    ("get", "/settings"), ("post", "/settings"), ("post", "/settings/reset")])
def test_no_caller_can_change_the_server_for_the_others(client, method, path):  # noqa: F811
    c, _ = client
    assert getattr(c, method)(path).status_code == 404


def test_the_file_limit_is_the_operators(monkeypatch):
    monkeypatch.delenv("MAX_SCAN_FILES", raising=False)
    assert api_guard.max_scan_files() == 2000
    monkeypatch.setenv("MAX_SCAN_FILES", "7")
    assert api_guard.max_scan_files() == 7
    monkeypatch.setenv("MAX_SCAN_FILES", "-3")
    assert api_guard.max_scan_files() == 2000
