# ==========================================================
# File: conftest.py
# Purpose: point the whole suite at a throwaway data directory.
# ==========================================================
#
# Some modules resolve their database path when they are imported, so this has
# to happen at import time here, before pytest collects any test module. A
# fixture would be too late.

import contextlib
import os
import shutil
import tempfile
from pathlib import Path

from backend.app import paths

_DATA_DIR = tempfile.mkdtemp(prefix="repograde-tests-")
os.environ["DATA_DIR"] = _DATA_DIR
# An exported SCAN_DB_PATH would take precedence and point at a real store.
os.environ.pop("SCAN_DB_PATH", None)
# The suite is one client. Tests of the daily limit set their own.
os.environ["SCANS_PER_DAY"] = "0"
# The cache has no environment variable of its own, so replace the function
# before the modules that call it are imported.
paths.cache_dir = lambda: Path(_DATA_DIR) / "cache"


def pytest_unconfigure(config):
    # Best effort: on Windows an open SQLite handle keeps its file locked.
    shutil.rmtree(_DATA_DIR, ignore_errors=True)


# Every test client behaves like a page of the site: the API refuses a change
# that comes from anywhere else. test_accounts.py takes the headers away.
def _like_the_site():
    from starlette.testclient import TestClient
    make = TestClient.__init__

    def init(self, *args, **kwargs):
        make(self, *args, **kwargs)
        self.headers.update({"Origin": "http://localhost:8080", "X-Requested-With": "fetch"})

    TestClient.__init__ = init


# main.py is imported by tests that have no web client installed.
with contextlib.suppress(ImportError, RuntimeError):
    _like_the_site()
