# ==========================================================
# File: scan_deadline.py
# Purpose: Stop a scan that takes too long.
# ==========================================================
#
# Scans run one at a time, so one that never ends blocks everybody. The long
# loops call check(), and the pool that parses files is killed on time. Under
# Celery the whole task has a hard limit as well (scan_queue.py). A thread of
# the API process has none, so one endless step there blocks the queue until a
# restart; deployments use the worker.
#
# ENV (read at call time):
#   SCAN_TIMEOUT_SECONDS   Time one scan may run. Default 600.

import contextlib
import contextvars
import os
import time

DEFAULT_SCAN_TIMEOUT_SECONDS = 600

_deadline = contextvars.ContextVar("etproject_scan_deadline", default=None)


class ScanTimeLimit(RuntimeError):
    """The scan ran longer than SCAN_TIMEOUT_SECONDS."""


def scan_timeout_seconds() -> int:
    try:
        value = int(os.getenv("SCAN_TIMEOUT_SECONDS", "").strip())
    except ValueError:
        return DEFAULT_SCAN_TIMEOUT_SECONDS
    return value if value > 0 else DEFAULT_SCAN_TIMEOUT_SECONDS


@contextlib.contextmanager
def time_limit():
    """Start the clock for the scan run inside this block."""
    token = _deadline.set(time.monotonic() + scan_timeout_seconds())
    try:
        yield
    finally:
        _deadline.reset(token)


def remaining():
    """Seconds left, never below 0, or None outside a scan."""
    deadline = _deadline.get()
    return None if deadline is None else max(0.0, deadline - time.monotonic())


def check() -> None:
    """Raise ScanTimeLimit when the time is up. Free outside a scan."""
    if remaining() == 0:
        raise ScanTimeLimit("scan time limit reached")
