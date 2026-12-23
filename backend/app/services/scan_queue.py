# ==========================================================
# File: scan_queue.py
# Purpose: Hand an accepted scan to whatever runs scans.
# ==========================================================
#
# With CELERY_BROKER_URL set, a scan goes to the Celery worker. Without it, one
# background thread in this process runs scans in order. Either way POST /scan
# returns at once and one scan runs at a time: two scans of one repository
# would share a clone directory, and each scan already uses several processes.

import queue
import threading
import time

from backend.app.observability import get_logger
from backend.app.scan_deadline import scan_timeout_seconds
from backend.app.scan_errors import ScanError
from backend.app.services import scan_manager
from backend.app.services.celery_app import celery_app
from backend.app.services.tasks import run_scan_task

logger = get_logger("etproject.queue")

_jobs: "queue.Queue" = queue.Queue()
_thread = None
_start_lock = threading.Lock()


class QueueUnavailable(RuntimeError):
    """The broker did not accept the scan."""


def submit(scan_id: str, repo_url: str, explanation_depth: str, commit: str = None) -> None:
    """Queue a scan that is already recorded in the scan store."""
    job = (scan_id, repo_url, explanation_depth, commit)
    if celery_app.conf.task_always_eager:
        _ensure_thread()
        _jobs.put(job)
        return
    try:
        # The scan checks its own limit. These end one that does not get to
        # check: first an exception inside the task, then the process is killed.
        limit = scan_timeout_seconds()
        run_scan_task.apply_async(
            args=job, soft_time_limit=limit + 30, time_limit=limit + 60)
    except Exception as exc:
        logger.exception("the broker refused scan %s", scan_id)
        scan_manager.complete_scan(scan_id, ScanError(
            "queue_unavailable", "The scan could not be queued. Please try again.").as_result())
        raise QueueUnavailable from exc


def _ensure_thread() -> None:
    global _thread
    with _start_lock:
        if _thread is None or not _thread.is_alive():
            # A daemon, so closing the server does not wait for a scan. The
            # next start marks that scan as interrupted.
            _thread = threading.Thread(target=_run_jobs, name="scan-queue", daemon=True)
            _thread.start()


def _run_jobs() -> None:
    while True:
        job = _jobs.get()
        try:
            run_scan_task.run(*job)
        except Exception:
            logger.exception("scan %s stopped unexpectedly", job[0])
        finally:
            _finish(job[0])
            _jobs.task_done()


def _finish(scan_id: str) -> None:
    """Whatever happened, a scan that left the queue is not still running."""
    try:
        scan = scan_manager.get_scan(scan_id)
        if scan and scan["status"] not in ("complete", "error"):
            scan_manager.complete_scan(scan_id, ScanError(
                "internal", "The scan stopped because of an error on our side. "
                            "Please try again.").as_result())
    except Exception:
        logger.exception("could not record the end of scan %s", scan_id)


def wait_idle(timeout: float) -> bool:
    """Wait until every queued scan has run. For tests and scripts."""
    deadline = time.monotonic() + timeout
    with _jobs.all_tasks_done:
        while _jobs.unfinished_tasks:
            left = deadline - time.monotonic()
            if left <= 0:
                return False
            _jobs.all_tasks_done.wait(left)
    return True
