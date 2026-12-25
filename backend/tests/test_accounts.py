"""Accounts: sign-in, sessions, whose history a scan is in, and deleting it all.

The routes are the real ones, and GitHub is the stand-in of fake_github.py.
"""

import logging
import re
import threading
from urllib.parse import parse_qs, urlsplit

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.app import api_guard, observability
from backend.app.services import accounts, scan_queue
from backend.tests import fake_github
from backend.tests.test_scan_history import _fresh_db

REPO = "https://github.com/acme/widget"
SITE = "http://localhost:8080"


@pytest.fixture()
def github(monkeypatch):
    server = fake_github.make_server()
    # shutdown() waits for one poll, which is half a second by default.
    threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setenv("GITHUB_WEB_URL", address)
    monkeypatch.setenv("GITHUB_API_URL", address)
    monkeypatch.setenv("GITHUB_CLIENT_ID", fake_github.CLIENT_ID)
    monkeypatch.setenv("GITHUB_CLIENT_SECRET", fake_github.CLIENT_SECRET)
    yield server
    server.shutdown()
    server.server_close()


@pytest.fixture()
def browser(monkeypatch, github):
    """Makes browsers, each with its own cookies. A scan finishes at once."""
    _fresh_db(monkeypatch)
    for name in ("PUBLIC_ORIGIN", "REDIS_URL"):
        monkeypatch.delenv(name, raising=False)
    api_guard.reset_rate_limiter()
    monkeypatch.setattr(
        main, "run_scan_pipeline",
        lambda scan_id, *_: sm.complete_scan(scan_id, {"file_reports": []}))
    opened = []

    def make():
        client = TestClient(main.app, follow_redirects=False)
        client.__enter__()
        opened.append(client)
        return client

    yield make
    for client in opened:
        client.__exit__(None, None, None)
    api_guard.reset_rate_limiter()


def _scan(client, repo=REPO):
    response = client.post("/scan", json={"repo_path": repo})
    assert response.status_code == 200, response.text
    assert scan_queue.wait_idle(10)
    return response.json()["scan_id"]


def _history(client):
    return [row["id"] for row in client.get("/scans").json()["scans"]]


def _callback(client, github, login, return_to="/scans"):
    """The address GitHub sends this browser to, without going there."""
    url = client.post("/auth/sign-in", json={"return_to": return_to}).json()["url"]
    query = {name: values[0] for name, values in parse_qs(urlsplit(url).query).items()}
    assert query["code_challenge_method"] == "S256" and "scope" not in query
    back = fake_github.Handler._grant(_Asked(github), login, query)
    assert back.startswith(SITE + "/api/auth/callback?")
    return back.removeprefix(SITE + "/api")


class _Asked:
    def __init__(self, server):
        self.server = server


def test_a_scan_deleted_while_its_report_is_written_leaves_no_code(browser):
    """The worker is another process. It can miss a deletion that lands between
    its look at the scan and its first write."""
    from backend.app.services import scan_manager
    scan_id = scan_manager.create_scan("https://github.com/acme/late")
    db = scan_manager._get_connection()
    db.execute("UPDATE scan_states SET status = 'complete', unwanted = 1 WHERE scan_id = ?", (scan_id,))
    db.execute("INSERT INTO scan_files (scan_id, file_path, code) VALUES (?, 'a.py', x'00')", (scan_id,))
    scan_manager._prune(db)
    db.commit()
    for table in ("scan_states", "scan_files"):
        assert db.execute(f"SELECT COUNT(*) FROM {table} WHERE scan_id = ?", (scan_id,)).fetchone()[0] == 0


def _later(client, monkeypatch, name, seconds):
    """Move the clock, and keep the cookie: a real browser would drop it, and
    then the server would not be the one that refuses it."""
    value, later = client.cookies[name], accounts.time.time() + seconds
    monkeypatch.setattr(accounts.time, "time", lambda: later)
    client.cookies.clear()
    client.cookies.set(name, value)


def _sign_in(client, github, login="alice"):
    response = client.get(_callback(client, github, login))
    assert response.status_code == 303 and response.headers["location"] == "/scans"
    return response


# ----------------------------------------------------------
# Sign in and out
# ----------------------------------------------------------

def test_sign_in_scan_sign_out_and_replay_the_old_cookie(browser, github):
    alice = browser()
    _sign_in(alice, github)
    assert alice.get("/auth/session").json() == {"sign_in": True, "user": {"login": "alice"}}
    scan_id = _scan(alice)
    assert _history(alice) == [scan_id]

    old = alice.cookies["session"]
    assert alice.post("/auth/sign-out").status_code == 200
    assert "session" not in alice.cookies
    assert alice.get("/auth/session").json()["user"] is None

    thief = browser()
    thief.cookies.set("session", old)
    assert thief.get("/scans").status_code == 401
    assert thief.delete("/account").status_code == 401
    assert thief.get("/auth/session").json()["user"] is None


def test_the_cookies_cannot_be_read_by_a_script_or_sent_by_another_site(browser, github):
    alice = browser()
    start = alice.post("/auth/sign-in", json={}).headers["set-cookie"]
    session = _sign_in(alice, github).headers.get_list("set-cookie")[-1]
    for name, line in (("sign-in", start), ("session", session)):
        assert line.startswith(f"{name}=")
        for part in ("HttpOnly", "SameSite=lax", "Path=/", "Max-Age="):
            assert part in line
        assert "Domain" not in line and "Secure" not in line    # plain http here


def test_on_https_the_cookies_are_secure(browser, github, monkeypatch):
    monkeypatch.setenv("PUBLIC_ORIGIN", "https://example.com")
    alice = browser()
    alice.headers["Origin"] = "https://example.com"
    response = alice.post("/auth/sign-in", json={})
    assert response.headers["set-cookie"].startswith("__Host-sign-in=")
    assert "Secure" in response.headers["set-cookie"]
    assert "redirect_uri=https%3A%2F%2Fexample.com%2Fapi%2Fauth%2Fcallback" in response.json()["url"]
    response = alice.post("/scan", json={"repo_path": REPO})
    assert scan_queue.wait_idle(10)
    assert response.headers["set-cookie"].startswith("__Host-session=")
    assert "Secure" in response.headers["set-cookie"]


def test_the_store_keeps_no_usable_token(browser, github):
    alice = browser()
    _sign_in(alice, github)
    token = alice.cookies["session"]
    assert token not in "\n".join(sm._get_connection().iterdump())


def test_a_sign_in_changes_the_token_and_ends_the_old_one(browser, github):
    alice = browser()
    _scan(alice)
    before = alice.cookies["session"]
    _sign_in(alice, github)
    assert alice.cookies["session"] != before
    assert accounts.find_session(before) is None


def test_a_session_ends_on_the_server_too(browser, github, monkeypatch):
    alice = browser()
    _sign_in(alice, github)
    _later(alice, monkeypatch, "session", accounts.USER_SECONDS - 60)
    assert alice.get("/scans").status_code == 200
    _later(alice, monkeypatch, "session", 61)
    assert alice.get("/scans").status_code == 401


def test_a_new_github_name_is_the_same_person(browser, github):
    alice = browser()
    _sign_in(alice, github)
    scan_id = _scan(alice)
    token = accounts.sign_in(fake_github.PEOPLE["alice"], "alice-renamed", None)
    assert accounts.find_session(token).login == "alice-renamed"
    assert [row["id"] for row in sm.owned_scans(accounts.find_session(token).owner, 9)] == [scan_id]


# ----------------------------------------------------------
# A sign-in that must not work
# ----------------------------------------------------------

def _refused(client, address):
    response = client.get(address)
    assert response.status_code == 303
    assert "session" not in client.cookies
    return response.headers["location"]


def test_a_wrong_state_is_refused(browser, github):
    alice = browser()
    address = _callback(alice, github, "alice")
    assert _refused(alice, re.sub(r"state=[^&]+", "state=other", address)) == "/?sign-in=expired"
    # The attempt used the sign-in up.
    assert _refused(alice, address) == "/?sign-in=expired"


def test_the_callback_works_once(browser, github):
    alice = browser()
    address = _callback(alice, github, "alice")
    started = alice.cookies["sign-in"]
    assert alice.get(address).status_code == 303
    alice.cookies.clear()
    alice.cookies.set("sign-in", started)
    assert _refused(alice, address) == "/?sign-in=expired"


def test_a_link_from_somebody_else_does_not_sign_you_in(browser, github):
    attacker, victim = browser(), browser()
    address = _callback(attacker, github, "bob")
    assert _refused(victim, address) == "/?sign-in=expired"


def test_a_code_from_another_sign_in_is_refused(browser, github):
    """PKCE: the state is right, and the code belongs to another browser."""
    alice, bob = browser(), browser()
    stolen = parse_qs(urlsplit(_callback(bob, github, "bob")).query)["code"][0]
    address = re.sub(r"code=[^&]+", f"code={stolen}", _callback(alice, github, "alice"))
    assert _refused(alice, address) == "/scans?sign-in=failed"


def test_an_old_sign_in_is_refused(browser, github, monkeypatch):
    alice = browser()
    address = _callback(alice, github, "alice")
    _later(alice, monkeypatch, "sign-in", accounts.SIGN_IN_SECONDS + 1)
    assert _refused(alice, address) == "/?sign-in=expired"


def test_cancel_goes_back_quietly_and_a_dead_github_says_so(browser, github, monkeypatch):
    alice = browser()
    state = parse_qs(urlsplit(_callback(alice, github, "alice", "/r/x?view=files#top")).query)["state"][0]
    assert _refused(alice, f"/auth/callback?error=access_denied&state={state}") == "/r/x?view=files#top"

    address = _callback(alice, github, "alice", "/r/x?view=files#top")
    monkeypatch.setenv("GITHUB_WEB_URL", "http://127.0.0.1:9")
    assert _refused(alice, address) == "/r/x?view=files&sign-in=failed#top"


@pytest.mark.parametrize("target", [
    "//evil.example", "/\\evil.example", "https://evil.example", "/\t/evil.example",
    "javascript:alert(1)", "evil", ""])
def test_a_sign_in_never_leads_to_another_site(browser, github, target):
    alice = browser()
    response = alice.get(_callback(alice, github, "alice", target))
    assert response.headers["location"] == "/"


def test_sign_in_is_off_without_a_github_app(browser, monkeypatch):
    monkeypatch.delenv("GITHUB_CLIENT_SECRET")
    visitor = browser()
    assert visitor.get("/auth/session").json() == {"sign_in": False, "user": None}
    assert visitor.post("/auth/sign-in", json={}).status_code == 404


# ----------------------------------------------------------
# Requests from another site
# ----------------------------------------------------------

@pytest.mark.parametrize("origin, header", [
    ("https://evil.example", "fetch"), ("null", "fetch"), (None, "fetch"),
    ("http://localhost:8080.evil.example", "fetch"), (SITE, None)])
def test_a_change_must_come_from_the_site(browser, github, origin, header):
    alice = browser()
    _sign_in(alice, github)
    scan_id = _scan(alice)
    for name, value in (("Origin", origin), ("X-Requested-With", header)):
        del alice.headers[name]
        if value:
            alice.headers[name] = value

    for method, path in (("POST", "/scan"), ("POST", "/auth/sign-out"), ("POST", "/feedback"),
                         ("POST", "/auth/sign-in"), ("DELETE", "/account"),
                         ("DELETE", f"/scan/{scan_id}")):
        assert alice.request(method, path).status_code == 403, path
    assert _history(alice) == [scan_id]


def test_every_route_that_changes_something_is_guarded(browser):
    """A new route is covered without a change to this test."""
    visitor = browser()
    del visitor.headers["Origin"]
    checked = 0
    for route in main.app.routes:
        for method in (route.methods or set()) - {"GET", "HEAD", "OPTIONS"}:
            assert visitor.request(method, route.path).status_code == 403, route.path
            checked += 1
    assert checked >= 6


def test_a_malformed_public_address_stops_the_start(monkeypatch):
    for bad in ("example.com", "https://example.com/app", "https://:80", "*"):
        monkeypatch.setenv("PUBLIC_ORIGIN", bad)
        with pytest.raises(ValueError):
            with TestClient(main.app):
                pass


# ----------------------------------------------------------
# Whose scan it is
# ----------------------------------------------------------

def test_nobody_sees_or_deletes_the_scans_of_another(browser, github):
    alice, bob, visitor = browser(), browser(), browser()
    _sign_in(alice, github)
    _sign_in(bob, github, "bob")
    scan_id = _scan(alice)

    assert _history(bob) == _history(visitor) == []
    for other in (bob, visitor):
        assert other.delete(f"/scan/{scan_id}").status_code == 404
        # The link works for everybody who has it, and says nothing about alice.
        page = other.get(f"/scan/{scan_id}")
        assert page.status_code == 200 and "alice" not in page.text and "101" not in page.text
    assert _history(alice) == [scan_id]


def test_looking_sets_no_cookie_and_the_first_scan_does(browser):
    visitor = browser()
    for path in ("/scans", "/auth/session", "/health"):
        assert "set-cookie" not in visitor.get(path).headers
    first = _scan(visitor)
    token = visitor.cookies["session"]
    second = _scan(visitor, REPO + "-2")
    assert visitor.cookies["session"] == token
    assert _history(visitor) == [second, first]


def test_a_sign_in_takes_the_scans_of_this_browser_along(browser, github):
    here, elsewhere = browser(), browser()
    mine, theirs = _scan(here), _scan(elsewhere, REPO + "-2")
    _sign_in(here, github)
    assert _history(here) == [mine] and _history(elsewhere) == [theirs]

    # Signing in as somebody else takes nothing from the first person.
    _sign_in(here, github, "bob")
    assert _history(here) == []


def test_new_cookies_do_not_reset_the_limits(browser, monkeypatch):
    monkeypatch.setenv("SCANS_PER_DAY", "1")
    _scan(browser())
    assert browser().post("/scan", json={"repo_path": REPO + "-2"}).status_code == 429


def _admit(owner, repo=REPO):
    return sm.admit_scan(repo, "senior", None, "1.2.3.4", 0, 9, 9, owner)[0]


def test_two_people_can_share_one_scan(monkeypatch):
    _fresh_db(monkeypatch)
    scan_id = _admit("user:101")
    assert _admit("user:202") == scan_id
    with pytest.raises(sm.ScanNotFinished):
        sm.delete_scan(scan_id, "user:101")

    accounts.delete_account(101)
    sm.complete_scan(scan_id, {"file_reports": [{"file_path": "a.py", "original_code": "x"}]})
    assert sm.get_scan(scan_id)["status"] == "complete"

    assert sm.delete_scan(scan_id, "user:202")
    assert sm.get_scan(scan_id) is None and sm.get_file_code(scan_id, "a.py") is None


def test_a_scan_that_outlives_its_owner_is_not_kept(monkeypatch):
    _fresh_db(monkeypatch)
    left, taken = _admit("user:101"), _admit("user:101", REPO + "-2")
    accounts.delete_account(101)
    assert _admit("user:202", REPO + "-2") == taken    # wanted again before it ended
    # It still counts while it runs, so deleting an account does not make room.
    with pytest.raises(sm.TooManyActive):
        sm.admit_scan(REPO + "-3", "senior", None, "1.2.3.4", 0, 2, 9, "user:202")
    for scan_id in (left, taken):
        sm.complete_scan(scan_id, {"file_reports": [{"file_path": "a.py", "original_code": "x"}]})
    assert sm.get_scan(left) is None and sm.get_file_code(left, "a.py") is None
    assert sm.get_scan(taken)["status"] == "complete"


def test_an_interrupted_scan_that_nobody_wants_is_deleted(monkeypatch):
    _fresh_db(monkeypatch)
    scan_id = _admit("user:101")
    accounts.delete_account(101)
    sm.recover_interrupted_scans()
    sm.recover_interrupted_scans()
    assert sm.get_scan(scan_id) is None


def test_deleting_an_account_leaves_nothing_behind(browser, github):
    alice, other_device = browser(), browser()
    _sign_in(alice, github)
    _sign_in(other_device, github)
    scan_id = _scan(alice)
    assert alice.delete("/account").status_code == 200
    assert "session" not in alice.cookies
    assert other_device.get("/scans").status_code == 401
    assert alice.get(f"/scan/{scan_id}").status_code == 404

    db = sm._get_connection()
    for table in ("users", "sessions", "scan_owners", "scan_states", "scan_files"):
        assert db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table


# ----------------------------------------------------------
# The log
# ----------------------------------------------------------

def test_the_log_has_the_events_and_no_secret(browser, github, caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger="etproject.security")
    monkeypatch.setenv("SCANS_PER_DAY", "1")
    alice = browser()
    address = _callback(alice, github, "alice")
    query = parse_qs(urlsplit(address).query)
    secrets = [query["code"][0], query["state"][0], alice.cookies["sign-in"]]
    alice.get(address)
    secrets.append(alice.cookies["session"])
    _scan(alice)
    alice.post("/scan", json={"repo_path": REPO + "-2"})
    alice.post("/auth/sign-out")
    alice.get("/auth/callback?state=x&code=y")
    alice.post("/auth/sign-out", headers={"Origin": "https://evil.example"})
    monkeypatch.setenv("RATE_LIMIT_PER_MINUTE", "1")
    alice.post("/auth/sign-in", json={})

    # httpx is the browser here, and logs the addresses it opens.
    ours = [r for r in caplog.records if r.name != "httpx"]
    lines = [r.getMessage() for r in ours if r.name == "etproject.security"]
    assert [line.split()[0] for line in lines] == [
        "sign_in", "quota_denied", "sign_out", "sign_in_failed", "cross_site_request",
        "rate_limited"]
    assert "user=101" in lines[0]
    for secret in (*secrets, *github.tokens, fake_github.CLIENT_SECRET):
        assert secret not in "\n".join(r.getMessage() for r in ours)


def test_the_access_log_leaves_out_the_query(caplog):
    observability.configure_logging()
    log = logging.getLogger("uvicorn.access")
    monkey, log.propagate = log.propagate, True
    try:
        with caplog.at_level(logging.INFO, logger="uvicorn.access"):
            log.info('%s - "%s %s HTTP/%s" %d', "1.2.3.4", "GET", "/auth/callback?code=c0de", "1.1", 303)
    finally:
        log.propagate = monkey
    assert "/auth/callback" in caplog.text and "c0de" not in caplog.text


def test_an_error_report_leaves_out_the_sign_in():
    event = observability._without_secrets({"request": {
        "url": "http://x/auth/callback?code=c0de", "query_string": "code=c0de",
        "cookies": {"session": "c0de"}, "data": "c0de",
        "headers": {"Cookie": "session=c0de", "Accept": "*/*"}}})
    assert "c0de" not in str(event) and event["request"]["headers"] == {"Accept": "*/*"}
