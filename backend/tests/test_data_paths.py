# ==========================================================
# File: test_data_paths.py
# Purpose: nothing the app writes at runtime may land in the source tree.
# ==========================================================
#
# settings.json, two SQLite databases and two JSON caches all used to be
# written beside the code. In the container that meant the process had to own
# its own source, so it ran as root. On a laptop it meant the test suite wrote
# into the developer's real databases.

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from backend.app import paths

REPO_ROOT = Path(__file__).resolve().parents[2]


def _inside_repo(path):
    return Path(path).resolve().is_relative_to(REPO_ROOT)


def test_data_dir_env_var_wins(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "elsewhere"))
    assert paths.data_dir() == (tmp_path / "elsewhere").resolve()


def test_blank_data_dir_means_unset(monkeypatch):
    # Compose passes an unset host variable through as the empty string. Taken
    # literally that is the working directory, which is the source tree.
    monkeypatch.setenv("DATA_DIR", "  ")
    assert not _inside_repo(paths.data_dir())


def test_default_data_dir_is_outside_the_source_tree(monkeypatch):
    monkeypatch.delenv("DATA_DIR", raising=False)
    assert not _inside_repo(paths.data_dir())


def test_no_runtime_file_is_written_in_the_source_tree():
    from backend.app.services import (
        cache_manager, incremental, scan_manager, settings_manager,
    )
    from backend.database import connection

    written = {
        "settings": settings_manager.settings_file(),
        "scan store": scan_manager._DB_PATH,
        "reviews": connection.DB_PATH,
        "file cache": cache_manager.CACHE_DIR,
        "incremental cache": incremental.CACHE_DIR,
    }
    assert {k: str(v) for k, v in written.items() if _inside_repo(v)} == {}


def test_settings_round_trip_through_the_data_dir(monkeypatch, tmp_path):
    from backend.app.services import settings_manager

    monkeypatch.setenv("DATA_DIR", str(tmp_path / "new" / "dir"))
    settings_manager.save_settings({"analysis": {"max_files": 7}})

    assert (tmp_path / "new" / "dir" / "settings.json").is_file()
    assert settings_manager.load_settings()["analysis"]["max_files"] == 7


def _scan_store_path(**env):
    """Resolve the scan store in a fresh process; the path is set at import."""
    clean = {k: v for k, v in os.environ.items()
             if k not in ("DATA_DIR", "SCAN_DB_PATH")}
    out = subprocess.run(
        [sys.executable, "-c",
         "from backend.app.services import scan_manager as s; print(s._DB_PATH)"],
        cwd=REPO_ROOT, env={**clean, **env},
        capture_output=True, text=True, check=True,
    )
    return Path(out.stdout.strip())


def test_scan_db_path_still_overrides_the_data_dir(tmp_path):
    explicit = tmp_path / "mine.db"
    got = _scan_store_path(DATA_DIR=str(tmp_path), SCAN_DB_PATH=str(explicit))
    assert got == explicit


def test_blank_scan_db_path_falls_back_to_the_data_dir(tmp_path):
    got = _scan_store_path(DATA_DIR=str(tmp_path), SCAN_DB_PATH="")
    assert got == tmp_path.resolve() / "scan_states.db"


def test_default_cache_dir_is_per_user_and_not_shared_temp():
    # A fixed name in a shared temp directory can be created first by any other
    # local user, who then controls what the analyzer reads back.
    out = subprocess.run(
        [sys.executable, "-c",
         "from backend.app import paths; print(paths.cache_dir())"],
        cwd=REPO_ROOT, capture_output=True, text=True, check=True,
    )
    cache = Path(out.stdout.strip())
    assert not cache.is_relative_to(tempfile.gettempdir())
    assert cache.is_relative_to(Path.home())
    assert not _inside_repo(cache)


def test_the_suite_itself_runs_against_a_throwaway_data_dir():
    # conftest.py sets this before any app module is imported. Without it these
    # tests would open the developer's own databases.
    from backend.app.services import cache_manager, incremental

    assert "repograde-tests-" in str(paths.data_dir())
    assert "repograde-tests-" in cache_manager.CACHE_DIR
    assert "repograde-tests-" in incremental.CACHE_DIR


# ----------------------------------------------------------
# The image. Text checks only; CI boots the real container.
# ----------------------------------------------------------

def test_api_image_drops_root_after_creating_a_writable_data_dir():
    text = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")

    assert re.search(r"^ENV DATA_DIR=/data$", text, re.M)
    user = re.search(r"^USER (\S+)$", text, re.M)
    assert user and user.group(1) not in ("root", "0")
    # A fresh named volume copies the ownership of the directory it is mounted
    # over, so the chown has to happen, and has to happen while still root.
    chown = text.index("chown")
    assert "/data" in text[chown:text.index("\n", chown)]
    assert chown < user.start()


def test_local_env_files_never_enter_a_build_context():
    # Both Dockerfiles use the repo root as context and copy whole directories.
    ignored = (REPO_ROOT / ".dockerignore").read_text(encoding="utf-8").split()
    assert "**/.env" in ignored
    assert "**/.env.*" in ignored
