"""
Scans wait their turn, outside the request that asked for them.

Without a broker POST /scan used to run the whole scan before answering, so the
progress page never showed progress, and every caller could start one at once.
"""

import threading
import time

import pytest
from fastapi.testclient import TestClient

import backend.app.services.scan_manager as sm
import main
from backend.app import scan_deadline
from backend.app.scan_errors import classify
from backend.app.services import repo_analyzer, scan_queue
from backend.app.services.celery_app import _recover_on_worker_ready, celery_app
from backend.app.services.repo_analyzer import _resolve_worker_count
from backend.tests.test_scan_history import _fresh_db

URL = "https://github.com/acme/{}"


@pytest.fixture()
def service(monkeypatch):
    """The real app and queue, with a scan that runs until it is released."""
    from backend.app import api_guard

    _fresh_db(monkeypatch)
    monkeypatch.delenv("API_KEY", raising=False)
    api_guard.reset_rate_limiter()
    release, ran, running, most = threading.Event(), [], [], []

    def scan(scan_id, repo_url, explanation_depth="senior", commit=None):
        running.append(scan_id)
        most.append(len(running))
        sm.update_scan(scan_id, "analyzing", 40)
        release.wait(10)
        ran.append(repo_url)
        running.remove(scan_id)
        sm.complete_scan(scan_id, {"file_reports": []})

    monkeypatch.setattr(main, "run_scan_pipeline", scan)
    with TestClient(main.app) as client:
        def post(name, **headers):
            return client.post("/scan", json={"repo_path": URL.format(name)}, headers=headers)
        client.scan = post
        client.release, client.ran, client.most = release, ran, most
        yield client
        release.set()
        assert scan_queue.wait_idle(10)


def _until(check, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.01)
    return False


def test_the_request_does_not_wait_for_the_scan(service):
    started = time.monotonic()
    response = service.scan("a")
    assert response.status_code == 200
    assert time.monotonic() - started < 1
    assert service.ran == []

    scan_id = response.json()["scan_id"]
    assert _until(lambda: service.get(f"/scan/{scan_id}").json()["status"] == "analyzing")


def test_scans_run_one_at_a_time_in_order_and_say_their_place(service):
    ids = [service.scan(n).json()["scan_id"] for n in "abc"]
    assert _until(lambda: service.get(f"/scan/{ids[0]}").json()["status"] == "analyzing")

    second, third = (service.get(f"/scan/{i}").json() for i in ids[1:])
    assert (second["status"], second["queue_position"]) == ("queued", 1)
    assert (third["status"], third["queue_position"]) == ("queued", 2)

    service.release.set()
    assert scan_queue.wait_idle(10)
    assert service.ran == [URL.format(n) for n in "abc"]
    assert max(service.most) == 1
    assert "queue_position" not in service.get(f"/scan/{ids[2]}").json()


def test_the_same_scan_is_joined_not_repeated(service):
    first, again = service.scan("a"), service.scan("a")
    other_spelling = service.post("/scan", json={"repo_path": URL.format("a") + ".git/"})
    assert first.json() == again.json() == other_spelling.json()
    deeper = service.post("/scan", json={"repo_path": URL.format("a"),
                                         "explanation_depth": "junior"})
    assert deeper.json() != first.json()

    service.release.set()
    assert scan_queue.wait_idle(10)
    assert service.scan("a").json() != first.json(), "a finished scan was not repeated"


def test_the_queue_has_an_end(service, monkeypatch):
    monkeypatch.setenv("MAX_QUEUED_SCANS", "1")
    first = service.scan("a").json()["scan_id"]
    assert _until(lambda: service.get(f"/scan/{first}").json()["status"] == "analyzing")
    assert service.scan("b").status_code == 200
    full = service.scan("c")
    assert full.status_code == 503
    assert int(full.headers["Retry-After"]) > 0


def test_one_client_cannot_fill_the_queue(service):
    mine = {"X-Forwarded-For": "203.0.113.1"}
    assert [service.scan(n, **mine).status_code for n in "abcd"] == [200, 200, 200, 429]
    assert service.scan("a", **mine).status_code == 200     # joined, not new
    assert service.scan("d", **{"X-Forwarded-For": "203.0.113.2"}).status_code == 200
    service.release.set()
    assert scan_queue.wait_idle(10)
    assert service.scan("e", **mine).status_code == 200


def test_the_broker_gets_a_hard_time_limit(service, monkeypatch):
    sent = {}
    monkeypatch.setenv("SCAN_TIMEOUT_SECONDS", "100")
    monkeypatch.setattr(celery_app.conf, "task_always_eager", False)
    monkeypatch.setattr(scan_queue.run_scan_task, "apply_async", lambda **kw: sent.update(kw))
    scan_id = service.scan("a").json()["scan_id"]
    assert sent == {"args": (scan_id, URL.format("a"), "senior", None),
                    "soft_time_limit": 130, "time_limit": 160}


def test_each_client_has_a_daily_limit(service, monkeypatch):
    monkeypatch.setenv("SCANS_PER_DAY", "2")
    one, two = {"X-Forwarded-For": "203.0.113.1"}, {"X-Forwarded-For": "203.0.113.2"}
    assert service.scan("a", **one).status_code == 200
    assert service.scan("a", **one).status_code == 200      # joined, so free
    assert service.scan("b", **one).status_code == 200
    refused = service.scan("c", **one)
    assert refused.status_code == 429
    assert 86000 < int(refused.headers["Retry-After"]) <= 86401
    assert service.scan("c", **two).status_code == 200

    sm._get_connection().execute(
        "UPDATE scan_requests SET requested_at = requested_at - 86401")
    sm._get_connection().commit()
    assert service.scan("d", **one).status_code == 200
    # Addresses are not kept past the day they are needed for.
    kept = sm._get_connection().execute("SELECT client FROM scan_requests").fetchall()
    assert [row[0] for row in kept] == ["203.0.113.1"]


def test_a_stream_that_reaches_its_limit_does_not_call_the_scan_failed(service, monkeypatch):
    """The scan is still going. The page falls back to polling."""
    monkeypatch.setattr(main, "_SSE_MAX_DURATION", 0)
    scan_id = service.scan("a").json()["scan_id"]
    with service.stream("GET", f"/scan/{scan_id}/stream") as response:
        assert '"error"' not in "".join(response.iter_text())


@pytest.mark.parametrize("ending", ["raises", "returns early"])
def test_a_scan_that_leaves_the_queue_is_never_left_running(service, monkeypatch, ending):
    def scan(scan_id, *_):
        if ending == "raises":
            raise RuntimeError("C:\\secret")

    monkeypatch.setattr(main, "run_scan_pipeline", scan)
    scan_id = service.scan("a").json()["scan_id"]
    assert scan_queue.wait_idle(10)
    scan = service.get(f"/scan/{scan_id}").json()
    assert (scan["status"], scan["error_code"]) == ("error", "internal")
    assert "secret" not in str(scan)
    # And the queue still works.
    monkeypatch.setattr(main, "run_scan_pipeline",
                        lambda scan_id, *_: sm.complete_scan(scan_id, {}))
    scan_id = service.scan("b").json()["scan_id"]
    assert scan_queue.wait_idle(10)
    assert service.get(f"/scan/{scan_id}").json()["status"] == "complete"


def test_a_broker_that_refuses_is_a_503_and_not_a_waiting_scan(service, monkeypatch):
    def refuse(**_):
        raise ConnectionError("redis://user:secret@host")

    monkeypatch.setattr(celery_app.conf, "task_always_eager", False)
    monkeypatch.setattr(scan_queue.run_scan_task, "apply_async", refuse)
    response = service.scan("a")
    assert response.status_code == 503
    assert "redis" not in response.text
    row = sm._get_connection().execute("SELECT status FROM scan_states").fetchone()
    assert row["status"] == "error"


def test_recovery_leaves_the_brokers_waiting_scans(monkeypatch):
    _fresh_db(monkeypatch)
    waiting, running = sm.create_scan("a"), sm.create_scan("b")
    sm.update_scan(running, "analyzing", 40)
    _recover_on_worker_ready()
    assert sm.get_scan(waiting)["status"] == "queued"
    assert sm.get_scan(running)["error_code"] == "interrupted"
    # A queue kept in this process is gone after a restart.
    sm.recover_interrupted_scans()
    assert sm.get_scan(waiting)["status"] == "error"


def test_a_lost_scan_is_not_joined_for_ever(monkeypatch):
    _fresh_db(monkeypatch)
    args = dict(depth="senior", commit=None, client="c", daily_limit=0, max_active=2, max_queued=5)
    for status, seconds in (("queued", 7 * 3600), ("analyzing", 600 + 16 * 60)):
        lost, _ = sm.admit_scan("a", **args)
        sm.update_scan(lost, status, 10)
        assert sm.admit_scan("a", **args) == (lost, False)
        sm._get_connection().execute(
            "UPDATE scan_states SET updated_at = updated_at - ?", (seconds,))
        sm._get_connection().commit()
        fresh, created = sm.admit_scan("a", **args)
        assert created and fresh != lost
        assert sm.get_scan(lost)["error_code"] == "interrupted"
        sm.complete_scan(fresh, {})


def test_a_scan_that_takes_too_long_stops(monkeypatch):
    monkeypatch.setenv("SCAN_TIMEOUT_SECONDS", "1")
    scan_deadline.check()       # outside a scan there is no limit
    with scan_deadline.time_limit():
        scan_deadline.check()
        real = time.monotonic
        monkeypatch.setattr(scan_deadline.time, "monotonic", lambda: real() + 5)
        with pytest.raises(scan_deadline.ScanTimeLimit) as stopped:
            scan_deadline.check()
    assert classify(stopped.value).code == "timeout"
    scan_deadline.check()


def _slow(args):
    time.sleep(30)


def test_a_stuck_file_does_not_outlive_the_limit(monkeypatch):
    monkeypatch.setenv("SCAN_TIMEOUT_SECONDS", "2")
    monkeypatch.setenv("ANALYSIS_PARALLEL", "always")
    monkeypatch.setattr(repo_analyzer, "_resolve_worker_count", lambda n: 2)
    monkeypatch.setattr(repo_analyzer, "_analyze_file_worker", _slow)
    started = time.monotonic()
    with scan_deadline.time_limit(), pytest.raises(scan_deadline.ScanTimeLimit):
        repo_analyzer._map_file_workers([("x", "y")] * 4)
    assert time.monotonic() - started < 15


def test_files_over_the_limit_are_not_read_and_are_counted(monkeypatch, tmp_path):
    for n in range(5):
        (tmp_path / f"m{n}.py").write_text(f"x = {n}\n", encoding="utf-8")
    monkeypatch.setenv("MAX_SCAN_FILES", "3")
    read = []
    real = repo_analyzer._analyze_file_worker
    monkeypatch.setattr(repo_analyzer, "_analyze_file_worker",
                        lambda args: read.append(args) or real(args))
    report = main.run_pipeline(str(tmp_path))
    assert (len(read), report["files_over_limit"]) == (3, 2)


def test_a_partial_scan_calls_no_function_unused(monkeypatch, tmp_path):
    """Its only caller may be in a file that was left out."""
    (tmp_path / "a.py").write_text(
        "from b import _b\n\ndef _a():\n    return 1\n\nprint(_b())\n", encoding="utf-8")
    (tmp_path / "b.py").write_text(
        "from a import _a\n\ndef _b():\n    return 2\n\nprint(_a())\n", encoding="utf-8")

    def unused():
        files = main.run_pipeline(str(tmp_path))["_files_data"]
        return [f["dead_code"]["unused_functions"] for f in files]

    assert unused() == [[], []]
    monkeypatch.setenv("MAX_SCAN_FILES", "1")
    assert unused() == [[]]


def test_one_scan_does_not_take_every_core(monkeypatch):
    monkeypatch.delenv("ANALYSIS_MAX_WORKERS", raising=False)
    monkeypatch.setattr("os.cpu_count", lambda: 20)
    assert _resolve_worker_count(500) == 4
