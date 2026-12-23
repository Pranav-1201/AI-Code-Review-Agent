# ==========================================================
# File: paths.py
# Purpose: the one place that decides where runtime files go.
# ==========================================================
#
# Two kinds of file, with different lifetimes:
#
#   data_dir()   Databases and settings. Losing them loses something. In the
#                container this is the /data volume.
#   cache_dir()  Rebuilt on demand. In the container this is the user's home,
#                NOT the volume: the per-file cache has no eviction, so on a
#                persistent disk it would grow forever, and there is no reason
#                to back any of it up. Per-user rather than the shared temp
#                directory, where another local user could create it first.
#
# Neither is ever inside the source tree. That is what lets the container run
# as a user who cannot write to its own code.

import os
import sys
from pathlib import Path

APP_DIR_NAME = "repograde"


def data_dir() -> Path:
    """Directory for persistent files. Read at call time; not created here.

    DATA_DIR wins. Otherwise the per-user data directory for the platform.
    """
    configured = os.getenv("DATA_DIR", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()

    if sys.platform == "win32":
        return _local_app_data() / APP_DIR_NAME
    base = os.getenv("XDG_DATA_HOME") or Path.home() / ".local" / "share"
    return Path(base) / APP_DIR_NAME


def cache_dir() -> Path:
    """Directory for disposable analysis caches."""
    if sys.platform == "win32":
        return _local_app_data() / APP_DIR_NAME / "cache"
    return Path(os.getenv("XDG_CACHE_HOME") or Path.home() / ".cache") / APP_DIR_NAME


def _local_app_data() -> Path:
    return Path(os.getenv("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
