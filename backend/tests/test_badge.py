"""The newest report of a repository, and its score as a README badge."""

import xml.etree.ElementTree as ET

import pytest
from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.app.services.badge import badge_svg
from backend.tests.test_scan_history import _fresh_db

CLICK = "https://github.com/pallets/click"


def _finish(repo=CLICK, score=80, commit=None, error=None):
    scan_id = sm.create_scan(repo, commit=commit)
    sm.complete_scan(scan_id, {"error": error} if error else {
        "repository_summary": {"health_score": score, "files_analyzed": 1},
        "file_reports": [], "commit_sha": commit or "a" * 40})
    return scan_id


@pytest.fixture
def client(monkeypatch):
    _fresh_db(monkeypatch)
    monkeypatch.setenv("API_KEY", "k")
    with TestClient(main.app) as c:
        yield c


KEY = {"X-API-Key": "k"}


def test_the_newest_scan_of_the_default_branch(client):
    _finish(score=10)
    newest = _finish(score=70)
    _finish(score=20, commit="b" * 40)      # a chosen commit
    _finish(error="clone failed")
    sm.create_scan(CLICK)                   # still waiting

    body = client.get("/repo/github.com/pallets/click", headers=KEY).json()
    assert body == {"scan_id": newest, "repo": CLICK}
    assert ">70/100<" in client.get("/badge/github.com/pallets/click.svg").text


def test_names_are_matched_without_regard_to_case(client):
    newest = _finish()
    body = client.get("/repo/github.com/Pallets/Click", headers=KEY).json()
    assert body["scan_id"] == newest


def test_a_nested_gitlab_group_has_both(client):
    scan_id = _finish("https://gitlab.com/group/sub/project", score=91)
    path = "gitlab.com/group/sub/project"
    assert client.get(f"/repo/{path}", headers=KEY).json()["scan_id"] == scan_id
    assert ">91/100<" in client.get(f"/badge/{path}.svg").text


def test_an_expired_report_still_has_its_badge(client):
    _finish(score=66)
    sm._get_connection().execute("UPDATE scan_states SET result = NULL")
    assert ">66/100<" in client.get("/badge/github.com/pallets/click.svg").text


def test_the_badge_needs_no_key_and_may_be_cached(client):
    response = client.get("/badge/github.com/pallets/click.svg")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/svg+xml")
    assert response.headers["Cache-Control"] == "public, max-age=3600"
    assert "not scanned" in response.text
    # The rest stays behind the key.
    assert client.get("/repo/github.com/pallets/click").status_code == 401
    assert client.get("/badge").status_code == 401


@pytest.mark.parametrize("path", [
    "example.com/a/b", "github.com/a", "github.com/a/b/c", "127.0.0.1/a/b",
    "github.com/a/%2e%2e", "github.com/a/<script>"])
def test_only_a_repository_address_is_answered(client, path):
    assert client.get(f"/badge/{path}.svg").status_code in (404, 422)
    assert client.get(f"/repo/{path}", headers=KEY).status_code in (404, 422)


def test_an_unknown_repository_has_no_report(client):
    assert client.get("/repo/github.com/pallets/flask", headers=KEY).status_code == 404


def test_the_badge_is_an_image_that_reads_as_text():
    colours = set()
    for score in (None, 40, 70, 90):
        root = ET.fromstring(badge_svg(score))
        text = "not scanned" if score is None else f"{score}/100"
        assert root.get("aria-label") == f"code health: {text}"
        colours.add(root.findall("{http://www.w3.org/2000/svg}rect")[1].get("fill"))
        # The API's content policy blocks inline styles.
        assert "style" not in badge_svg(score)
    assert len(colours) == 4
