# ==========================================================
# File: conftest.py
# Purpose: point the whole suite at a throwaway data directory.
# ==========================================================
#
# Some modules resolve their database path when they are imported, so this has
# to happen at import time here, before pytest collects any test module. A
# fixture would be too late.

import os
import shutil
import tempfile

_DATA_DIR = tempfile.mkdtemp(prefix="repograde-tests-")
os.environ["DATA_DIR"] = _DATA_DIR
# An exported SCAN_DB_PATH would take precedence and point at a real store.
os.environ.pop("SCAN_DB_PATH", None)


def pytest_unconfigure(config):
    # Best effort: on Windows an open SQLite handle keeps its file locked.
    shutil.rmtree(_DATA_DIR, ignore_errors=True)
