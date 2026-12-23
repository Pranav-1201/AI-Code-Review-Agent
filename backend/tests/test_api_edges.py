"""
What every request and response goes through, whichever route it is for.
"""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import main
from backend.app.api_guard import MAX_BODY_BYTES

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture()
def client():
    with TestClient(main.app) as c:
        yield c


def _chunks(total):
    """A body with no Content-Length, that counts what was taken from it."""
    sent = []

    def body():
        for _ in range(total // 1024):
            sent.append(1024)
            yield b"x" * 1024
    return body(), sent


def test_a_large_body_is_refused_and_the_browser_can_read_why(client):
    response = client.post("/scan", content=b"x" * (MAX_BODY_BYTES + 1),
                           headers={"Origin": "http://localhost:8080"})
    assert response.status_code == 413
    assert response.json() == {"detail": "The request is too large."}
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:8080"


def test_a_body_that_does_not_say_its_size_is_counted(client):
    body, _sent = _chunks(MAX_BODY_BYTES * 2)
    assert client.post("/feedback", content=body).status_code == 413


def test_a_body_at_the_limit_still_reaches_the_route(client):
    padding = " " * (MAX_BODY_BYTES - 2)
    response = client.post("/scan", content="{}" + padding,
                           headers={"Content-Type": "application/json"})
    assert response.status_code == 422      # read, and found to have no repo_path
    body, _sent = _chunks(MAX_BODY_BYTES)
    assert client.post("/scan", content=body).status_code == 422


@pytest.mark.parametrize("path, status", [("/health", 200), ("/scan/none", 404),
                                          ("/scan/none/stream", 200)])
def test_every_response_has_the_security_headers(client, path, status):
    response = client.get(path)
    assert response.status_code == status
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Content-Security-Policy"].startswith("default-src 'none'")
    assert response.headers["Cache-Control"] in ("no-store", "no-cache")


def test_a_refused_request_has_them_too(client, monkeypatch):
    monkeypatch.setenv("API_KEY", "k")
    response = client.get("/scans")
    assert response.status_code == 401
    assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_the_docs_page_keeps_its_scripts(client):
    assert "Content-Security-Policy" not in client.get("/docs").headers


def test_the_edge_and_the_api_agree_on_the_limit():
    caddy = (ROOT / "Caddyfile").read_text(encoding="utf-8")
    assert re.search(r"max_size (\d+)KiB", caddy).group(1) == str(MAX_BODY_BYTES // 1024)
