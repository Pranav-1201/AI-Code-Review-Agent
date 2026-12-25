# ==========================================================
# File: scan_manager.py
# Purpose: Track repository scan progress with stage details
# Persistence: SQLite (survives process restarts)
# ==========================================================

import contextlib
import functools
import json
import logging
import os
import sqlite3
import threading
import time
import uuid
import zlib
from datetime import datetime, timezone
from typing import Dict, List, Optional

from backend.app.paths import data_dir
from backend.app.scan_deadline import scan_timeout_seconds
from backend.app.services import scan_changes

logger = logging.getLogger(__name__)


# ----------------------------------------------------------
# Database Configuration
# ----------------------------------------------------------
# scan_states.db in the data directory (backend/app/paths.py) unless
# SCAN_DB_PATH names a file. The API and the worker must resolve to the same
# file, or every scan looks stuck.
# ----------------------------------------------------------

_DB_PATH = os.getenv("SCAN_DB_PATH") or str(data_dir() / "scan_states.db")
_conn: Optional[sqlite3.Connection] = None

# One connection serves every request thread and the scan thread. SQLite would
# interleave their statements inside one transaction, so each public function
# holds this lock from its first statement to its commit.
_lock = threading.RLock()


def _locked(fn):
    @functools.wraps(fn)
    def held(*args, **kwargs):
        with _lock:
            return fn(*args, **kwargs)
    return held


# ----------------------------------------------------------
# Retention
# ----------------------------------------------------------
# ENV (read at call time):
#   MAX_SCANS_PER_REPO   Finished scans kept for one repository. Default 10.
#   MAX_STORED_SCANS     Finished scans kept in total. Default 200.

DEFAULT_MAX_SCANS_PER_REPO = 10
DEFAULT_MAX_STORED_SCANS = 200

# A scan over those limits loses its report and keeps its row, about 500 bytes,
# so that its link still works. This many rows are kept.
MAX_SCAN_ROWS = 10_000

# Kept out of the report and served one file at a time by GET /scan/{id}/file.
# They were 95% of a report's size: 3.8 MB of click's 4.0 MB.
FILE_CODE_FIELDS = ("original_code", "improved_code", "patch", "refactor_changes")

# ----------------------------------------------------------
# Admission
# ----------------------------------------------------------

class QueueFull(RuntimeError):
    """Too many scans are waiting already."""


class TooManyActive(RuntimeError):
    """This client has too many scans that have not finished."""


class DailyLimitReached(RuntimeError):
    """This client has started its scans for the day."""

    def __init__(self, retry_after: int):
        super().__init__("daily scan limit reached")
        self.retry_after = retry_after


_DAY_SECONDS = 24 * 60 * 60

# Longer than a full queue takes at the default limits. A scan still waiting
# after this was lost, for example with the broker's data, and must not be
# joined for ever.
_LOST_AFTER_SECONDS = 6 * 60 * 60

# The same for a running scan, past its own time limit: its worker was killed.
_KILLED_AFTER_SECONDS = 15 * 60

# A scan is "done" only in one of these states. Everything else
# (queued / cloning / analyzing / finalizing) is in-flight and, if seen
# at process startup, is a zombie left by a killed previous process.
_TERMINAL_STATUSES = ("complete", "error")

_INTERRUPTED = json.dumps({
    "error": "The scan was interrupted, by a restart or a crash, before it finished. "
             "Please try again.",
    "error_code": "interrupted",
})


# ----------------------------------------------------------
# Connection & Schema Initializer
# ----------------------------------------------------------

def _get_connection() -> sqlite3.Connection:
    """
    Return (or lazily create) the shared SQLite connection.

    check_same_thread=False allows the connection to be used
    across FastAPI worker threads without raising ProgrammingError.

    WAL (Write-Ahead Logging) mode is enabled so concurrent
    reads do not block the single writer — important when
    the frontend polls /scan/{id}/status while a scan is running.
    """
    global _conn

    if _conn is None:
        os.makedirs(os.path.dirname(os.path.abspath(_DB_PATH)), exist_ok=True)
        # The API and the worker write to one file, so wait for the other
        # process instead of failing with "database is locked".
        _conn = sqlite3.connect(_DB_PATH, check_same_thread=False, timeout=30)
        _conn.row_factory = sqlite3.Row

        # Only takes effect on a new file. In an older one the pages of deleted
        # scans are reused, but the file does not shrink.
        _conn.execute("PRAGMA auto_vacuum=INCREMENTAL")

        # WAL mode: readers never block writers, writers never block readers
        _conn.execute("PRAGMA journal_mode=WAL")

        # Create table on first run — no-op on subsequent starts
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS scan_states (
                scan_id         TEXT PRIMARY KEY,
                status          TEXT    NOT NULL DEFAULT 'starting',
                progress        INTEGER NOT NULL DEFAULT 0,
                stage           TEXT             DEFAULT 'initializing',
                stage_detail    TEXT             DEFAULT 'Preparing scan...',
                files_processed INTEGER          DEFAULT 0,
                total_files     INTEGER          DEFAULT 0,
                repo            TEXT,
                result          TEXT,
                created_at      TEXT
            )
        """)

        # Migrations: add what an older database lacks. A duplicate-column
        # error means it is there already. Additive and idempotent.
        for column in ("created_at TEXT", "summary TEXT", "depth TEXT",
                       "commit_sha TEXT", "updated_at REAL", "scanned_sha TEXT",
                       # Everybody who asked for it has gone: delete it when it ends.
                       "unwanted INTEGER NOT NULL DEFAULT 0"):
            with contextlib.suppress(sqlite3.OperationalError):
                _conn.execute(f"ALTER TABLE scan_states ADD COLUMN {column}")

        _conn.execute("""
            CREATE TABLE IF NOT EXISTS scan_files (
                scan_id   TEXT NOT NULL,
                file_path TEXT NOT NULL,
                code      BLOB NOT NULL,
                PRIMARY KEY (scan_id, file_path)
            )
        """)

        # Who started a scan, kept for one day to apply the daily limit.
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS scan_requests (
                client       TEXT NOT NULL,
                requested_at REAL NOT NULL,
                scan_id      TEXT NOT NULL
            )
        """)

        # Whose history a scan is in. A table and not a column, because two
        # people who ask for the same scan at once share it.
        # owner is "user:<GitHub id>" or "anon:<random>".
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS scan_owners (
                owner   TEXT NOT NULL,
                scan_id TEXT NOT NULL,
                PRIMARY KEY (owner, scan_id)
            ) WITHOUT ROWID
        """)
        _conn.execute("CREATE INDEX IF NOT EXISTS scan_owners_by_scan ON scan_owners (scan_id)")

        # accounts.py reads and writes the next three.
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                github_id  INTEGER PRIMARY KEY,
                login      TEXT NOT NULL,
                created_at REAL NOT NULL
            )
        """)
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                owner      TEXT NOT NULL,
                expires_at REAL NOT NULL
            )
        """)
        _conn.execute("""
            CREATE TABLE IF NOT EXISTS sign_ins (
                browser_hash TEXT PRIMARY KEY,
                state        TEXT NOT NULL,
                verifier     TEXT NOT NULL,
                origin       TEXT NOT NULL,
                return_to    TEXT NOT NULL,
                expires_at   REAL NOT NULL
            )
        """)

        # Hosts ignore case in a repository's address.
        _conn.execute("""
            CREATE INDEX IF NOT EXISTS scan_states_by_repo
            ON scan_states (repo COLLATE NOCASE, created_at)
        """)

        _conn.commit()

    return _conn


# ----------------------------------------------------------
# Public API
# ----------------------------------------------------------

@_locked
def admit_scan(repo_url: str, depth: str, commit: Optional[str], client: str,
               daily_limit: int, max_active: int, max_queued: int,
               owner: Optional[str] = None) -> tuple:
    """Record a new scan, or join the same one if it has not finished.

    `client` is an address and carries the limits. `owner` gets the scan in its
    history. A new owner costs nothing to make, so it must not carry a limit.

    Returns (scan_id, created). Joining costs nothing from the daily limit.
    Raises TooManyActive, DailyLimitReached or QueueFull. A daily_limit of 0 means none.
    """
    db = _get_connection()
    now = time.time()
    # Taken before the first read, so two API processes cannot both see room
    # for the last scan.
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute(
            """
            UPDATE scan_states SET status = 'error', stage = 'interrupted', result = ?
            WHERE status NOT IN ('complete', 'error')
              AND COALESCE(updated_at, 0) < CASE status WHEN 'queued' THEN ? ELSE ? END
            """,
            (_INTERRUPTED, now - _LOST_AFTER_SECONDS,
             now - scan_timeout_seconds() - _KILLED_AFTER_SECONDS))

        same = db.execute(
            """
            SELECT scan_id FROM scan_states
            WHERE repo = ? AND depth = ? AND commit_sha IS ? AND status NOT IN ('complete', 'error')
            LIMIT 1
            """,
            (repo_url, depth, commit),
        ).fetchone()
        if same:
            _give(db, same["scan_id"], owner)
            return same["scan_id"], False

        active = db.execute(
            """
            SELECT COUNT(*) FROM scan_requests JOIN scan_states USING (scan_id)
            WHERE client = ? AND status NOT IN ('complete', 'error')
            """,
            (client,)).fetchone()[0]
        if active >= max_active:
            raise TooManyActive(f"{active} scans have not finished")

        waiting = db.execute(
            "SELECT COUNT(*) FROM scan_states WHERE status = 'queued'").fetchone()[0]
        if waiting >= max_queued:
            raise QueueFull(f"{waiting} scans are waiting")

        db.execute("DELETE FROM scan_requests WHERE requested_at <= ?",
                   (now - _DAY_SECONDS,))
        used, oldest = db.execute(
            "SELECT COUNT(*), MIN(requested_at) FROM scan_requests WHERE client = ?",
            (client,)).fetchone()
        if daily_limit and used >= daily_limit:
            raise DailyLimitReached(int(oldest + _DAY_SECONDS - now) + 1)

        scan_id = create_scan(repo_url, depth, commit)
        db.execute("INSERT INTO scan_requests (client, requested_at, scan_id) "
                   "VALUES (?, ?, ?)", (client, now, scan_id))
        _give(db, scan_id, owner)
        return scan_id, True
    finally:
        # Ends the transaction on every path. A refusal keeps the cleanup.
        db.commit()


def _give(db: sqlite3.Connection, scan_id: str, owner: Optional[str]) -> None:
    if owner:
        db.execute("INSERT OR IGNORE INTO scan_owners (owner, scan_id) VALUES (?, ?)",
                   (owner, scan_id))
        db.execute("UPDATE scan_states SET unwanted = 0 WHERE scan_id = ?", (scan_id,))


@_locked
def create_scan(repo_url: str, depth: str = "senior", commit: Optional[str] = None) -> str:
    """Record a waiting scan and return its scan_id.

    `commit` is the one asked for, or None for the default branch. The commit
    that was scanned is stored in scanned_sha when the scan finishes.
    """

    scan_id = str(uuid.uuid4())
    created_at = datetime.now(timezone.utc).isoformat()
    db = _get_connection()

    db.execute(
        """
        INSERT INTO scan_states
            (scan_id, status, progress, stage, stage_detail,
             files_processed, total_files, repo, result, created_at, depth, commit_sha,
             updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (scan_id, "queued", 0, "queued", "Waiting to start...",
         0, 0, repo_url, None, created_at, depth, commit, time.time())
    )
    db.commit()

    return scan_id


@_locked
def update_scan(
    scan_id: str,
    status: str,
    progress: int,
    stage: Optional[str] = None,
    stage_detail: Optional[str] = None,
    files_processed: Optional[int] = None,
    total_files: Optional[int] = None
):
    """
    Update a scan's progress fields.
    Only non-None arguments are written — keeps the update
    semantics identical to the original dict version.
    """

    db = _get_connection()

    # Build SET clause dynamically from provided arguments
    # so we never accidentally overwrite fields with None
    fields = {"status": status, "progress": progress, "updated_at": time.time()}

    if stage is not None:
        fields["stage"] = stage
    if stage_detail is not None:
        fields["stage_detail"] = stage_detail
    if files_processed is not None:
        fields["files_processed"] = files_processed
    if total_files is not None:
        fields["total_files"] = total_files

    set_clause = ", ".join(f"{col} = ?" for col in fields)
    values = list(fields.values()) + [scan_id]

    db.execute(
        f"UPDATE scan_states SET {set_clause} WHERE scan_id = ?",
        values
    )
    db.commit()


def _split_code(result):
    """Separate a result into the report and each file's code.

    Returns (report, {path: code fields}). The caller's result is not changed:
    the prior-scan store and the caches still need it whole.
    """
    if not isinstance(result, dict) or not isinstance(result.get("file_reports"), list):
        return result, {}

    code_by_path = {}
    slim_files = []
    for report in result["file_reports"]:
        path = report.get("file_path")
        if not path:
            slim_files.append(report)
            continue
        code = {field: report.get(field) for field in FILE_CODE_FIELDS}
        code["original_code"] = code["original_code"] or report.get("content") or ""
        code_by_path[path] = code
        slim = {k: v for k, v in report.items()
                if k not in FILE_CODE_FIELDS and k != "content"}
        slim["code_on_demand"] = True
        slim["suggested_edit_count"] = len(code["refactor_changes"] or [])
        slim_files.append(slim)

    return {**result, "file_reports": slim_files}, code_by_path


def _summarise(result) -> Dict:
    """The few numbers the history list shows for one scan."""
    summary: Dict = {}
    issues_found = 0
    if isinstance(result, dict):
        summary = result.get("repository_summary") or result.get("summary") or {}
        for report in (result.get("file_reports") or result.get("reports") or []):
            issues_found += len(report.get("issues") or [])
    return {
        "health_score": summary.get("health_score", 0),
        "files_analyzed": summary.get("files_analyzed", summary.get("files", 0)),
        "issues_found": issues_found,
    }


@_locked
def complete_scan(scan_id: str, result):
    """
    Mark a scan as finished and store its report.

    Each file's code goes to its own row, so the report stays small enough to
    send whole. Older scans beyond the retention limits are deleted here.
    """

    db = _get_connection()

    row = db.execute("SELECT unwanted FROM scan_states WHERE scan_id = ?", (scan_id,)).fetchone()
    if row is None or row["unwanted"]:
        _erase(db, scan_id)
        db.commit()
        return

    result, code_by_path = _split_code(result)
    result = _with_changes(db, scan_id, result)
    summary_json = json.dumps(_summarise(result))

    # Serialize result to JSON — handles dicts, lists, and None
    result_json = json.dumps(result, default=str) if result is not None else None

    # A scan that finished with an error is terminal too, but it must be
    # distinguishable from success. Emit status='error' (which the frontend
    # poller already treats as a terminal failure and reads `status.error`
    # from) instead of masquerading as 'complete'. Restart-interrupted scans
    # use the same terminal state via recover_interrupted_scans().
    is_error = isinstance(result, dict) and bool(result.get("error"))
    status = "error" if is_error else "complete"
    stage_detail = "Scan failed" if is_error else "Scan complete"

    db.execute(
        """
        UPDATE scan_states
        SET status       = ?,
            progress     = 100,
            stage        = ?,
            stage_detail = ?,
            result       = ?,
            summary      = ?,
            scanned_sha  = ?
        WHERE scan_id = ?
        """,
        (status, status, stage_detail, result_json, summary_json,
         result.get("commit_sha") if isinstance(result, dict) else None, scan_id)
    )
    db.executemany(
        "INSERT OR REPLACE INTO scan_files (scan_id, file_path, code) VALUES (?, ?, ?)",
        ((scan_id, path, zlib.compress(json.dumps(code, default=str).encode("utf-8")))
         for path, code in code_by_path.items()),
    )
    _prune(db)
    db.commit()
    # It frees one page per step, and execute() takes one step.
    db.executescript("PRAGMA incremental_vacuum")


def _with_changes(db: sqlite3.Connection, scan_id: str, result):
    """Add what changed since the last scan of the default branch.

    Stored with the report, so it outlives the older one. A chosen commit takes
    no part: it can be older than the scan before it.
    """
    commit = result.get("commit_sha") if isinstance(result, dict) else None
    if not commit or result.get("error"):
        return result
    previous = db.execute(
        """
        SELECT old.result FROM scan_states AS mine JOIN scan_states AS old
          ON old.repo = mine.repo COLLATE NOCASE
        WHERE mine.scan_id = ? AND mine.commit_sha IS NULL AND old.commit_sha IS NULL
          AND old.status = 'complete' AND old.result IS NOT NULL AND old.scanned_sha != ?
        ORDER BY old.created_at DESC, old.rowid DESC LIMIT 1
        """, (scan_id, commit)).fetchone()
    if previous is None:
        return result
    try:
        return {**result, "changes": scan_changes.compare(json.loads(previous["result"]), result)}
    except (ValueError, TypeError, KeyError, AttributeError):
        logger.warning("could not compare scan %s with the one before it", scan_id, exc_info=True)
        return result


def _limit(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, "").strip())
    except ValueError:
        return default
    return value if value > 0 else default


def _prune(db: sqlite3.Connection) -> None:
    """Apply the limits on stored scans, and drop client addresses over a day old.

    A scan over the limits loses its report and its code and stays 'complete',
    so its link still says what it was. A failed one has nothing to say and goes.
    """
    db.execute("DELETE FROM scan_requests WHERE requested_at <= ?",
               (time.time() - _DAY_SECONDS,))
    over = db.execute(
        """
        SELECT scan_id, status FROM (
            SELECT scan_id, status, result,
                   ROW_NUMBER() OVER (
                       PARTITION BY repo ORDER BY created_at DESC, rowid DESC) AS in_repo,
                   ROW_NUMBER() OVER (
                       ORDER BY created_at DESC, rowid DESC) AS overall
            FROM scan_states
            WHERE status IN ('complete', 'error')
        )
        WHERE (in_repo > ? OR overall > ?) AND (result IS NOT NULL OR status = 'error')
        """,
        (_limit("MAX_SCANS_PER_REPO", DEFAULT_MAX_SCANS_PER_REPO),
         _limit("MAX_STORED_SCANS", DEFAULT_MAX_STORED_SCANS)),
    ).fetchall()
    for scan_id, status in over:
        db.execute("DELETE FROM scan_files WHERE scan_id = ?", (scan_id,))
        if status == "error":
            db.execute("DELETE FROM scan_states WHERE scan_id = ?", (scan_id,))
            continue
        _backfill(db, scan_id)
        db.execute("UPDATE scan_states SET result = NULL WHERE scan_id = ?", (scan_id,))

    db.execute(
        """
        DELETE FROM scan_states WHERE status = 'complete' AND result IS NULL
          AND scan_id NOT IN (SELECT scan_id FROM scan_states
                              ORDER BY created_at DESC, rowid DESC LIMIT ?)
        """, (MAX_SCAN_ROWS,))
    # An unwanted scan that was interrupted never reached complete_scan, and one
    # deleted while complete_scan ran has its report and its code already.
    for row in db.execute("SELECT scan_id FROM scan_states "
                          "WHERE unwanted AND status IN ('complete', 'error')").fetchall():
        _erase(db, row["scan_id"])
    db.execute("DELETE FROM scan_owners WHERE scan_id NOT IN (SELECT scan_id FROM scan_states)")


@_locked
def get_file_code(scan_id: str, file_path: str) -> Optional[Dict]:
    """One file's source and suggested edits, or None if there is no such file."""
    row = _get_connection().execute(
        "SELECT code FROM scan_files WHERE scan_id = ? AND file_path = ?",
        (scan_id, file_path),
    ).fetchone()
    return json.loads(zlib.decompress(row["code"])) if row else None


@_locked
def get_scan(scan_id: str) -> Optional[Dict]:
    """
    Retrieve a scan state by ID.
    Returns a plain dict (same shape as the original in-memory
    dict entries) or None if the scan_id does not exist.
    """

    db = _get_connection()

    row = db.execute(
        "SELECT * FROM scan_states WHERE scan_id = ?",
        (scan_id,)
    ).fetchone()

    if row is None:
        return None

    # Deserialize JSON result back to its original type
    result_raw = row["result"]
    result = json.loads(result_raw) if result_raw else None

    out = {
        "status":          row["status"],
        "progress":        row["progress"],
        "stage":           row["stage"],
        "stage_detail":    row["stage_detail"],
        "files_processed": row["files_processed"],
        "total_files":     row["total_files"],
        "repo":            row["repo"],
        "result":          result,
        "created_at":      row["created_at"],
        "commit_sha":      row["scanned_sha"],
        # The retention limits took the report. The page offers a new scan.
        "expired":         row["status"] == "complete" and result is None,
    }
    if out["expired"]:
        out["summary"] = json.loads(row["summary"]) if row["summary"] else {}

    if row["status"] == "queued":
        # 1 is next. rowid breaks a tie between two equal timestamps.
        out["queue_position"] = db.execute(
            """
            SELECT COUNT(*) FROM scan_states AS other, scan_states AS mine
            WHERE mine.scan_id = ? AND other.status = 'queued'
              AND (other.created_at, other.rowid) <= (mine.created_at, mine.rowid)
            """,
            (scan_id,),
        ).fetchone()[0]

    # Surface a top-level error message for terminal-failure scans so the
    # frontend poller (which reads `status.error`) shows the real reason
    # instead of "unknown reason". Additive — present only on failed scans.
    if isinstance(result, dict) and result.get("error"):
        out["error"] = result["error"]
        out["error_code"] = result.get("error_code", "internal")

    return out


@_locked
def list_scans(scan_ids: List[str]) -> List[Dict]:
    """History rows for the given scans, newest first. Unknown ids are left out.

    There is no list of all scans. A scan id cannot be guessed, so holding one
    is the permission to see it, and the browser that started a scan keeps it.

    The numbers are stored when the scan finishes. Reading them out of each
    report parsed every stored report on every page load.
    """
    db = _get_connection()
    query = f"""
        SELECT scan_id, repo, created_at, status, summary, scanned_sha,
               result IS NULL AS no_report
        FROM scan_states
        WHERE scan_id IN ({",".join("?" for _ in scan_ids)})
        ORDER BY created_at DESC, rowid DESC
        """
    rows = db.execute(query, scan_ids).fetchall()
    unfilled = [row["scan_id"] for row in rows
                if row["status"] == "complete" and not row["summary"]]
    if unfilled:
        for scan_id in unfilled:
            _backfill(db, scan_id)
        db.commit()
        rows = db.execute(query, scan_ids).fetchall()

    return [{
        "id": row["scan_id"],
        "repo": row["repo"],
        "timestamp": row["created_at"],
        "status": row["status"],
        "commit_sha": row["scanned_sha"],
        "expired": row["status"] == "complete" and bool(row["no_report"]),
        **(json.loads(row["summary"]) if row["summary"] else _summarise(None)),
    } for row in rows]


@_locked
def owned_scans(owner: str, limit: int) -> List[Dict]:
    """The history of one owner, newest first."""
    ids = [row["scan_id"] for row in _get_connection().execute(
        """
        SELECT scan_id FROM scan_owners JOIN scan_states USING (scan_id)
        WHERE owner = ? ORDER BY created_at DESC, scan_states.rowid DESC LIMIT ?
        """, (owner, limit))]
    return list_scans(ids)


class ScanNotFinished(RuntimeError):
    """A scan cannot be deleted while it waits or runs."""


@_locked
def delete_scan(scan_id: str, owner: str) -> bool:
    """Take a scan out of the owner's history. False if it is not there.

    The report goes too, unless somebody else has it in theirs. Raises
    ScanNotFinished: deleting an unfinished scan would free its place under the
    limits while it still runs.
    """
    db = _get_connection()
    row = db.execute(
        "SELECT status FROM scan_owners JOIN scan_states USING (scan_id) "
        "WHERE owner = ? AND scan_id = ?", (owner, scan_id)).fetchone()
    if row is None:
        return False
    if row["status"] not in _TERMINAL_STATUSES:
        raise ScanNotFinished(scan_id)
    _disown(db, scan_id, owner)
    db.commit()
    db.executescript("PRAGMA incremental_vacuum")
    return True


def disown_all(db: sqlite3.Connection, owner: str) -> None:
    """Empty a history. The caller holds the lock and commits."""
    for row in db.execute(
            "SELECT scan_id FROM scan_owners WHERE owner = ?", (owner,)).fetchall():
        _disown(db, row["scan_id"], owner)


def _disown(db: sqlite3.Connection, scan_id: str, owner: str) -> None:
    db.execute("DELETE FROM scan_owners WHERE owner = ? AND scan_id = ?", (owner, scan_id))
    if db.execute("SELECT 1 FROM scan_owners WHERE scan_id = ?", (scan_id,)).fetchone():
        return
    finished = db.execute(
        "SELECT status IN ('complete', 'error') FROM scan_states WHERE scan_id = ?",
        (scan_id,)).fetchone()
    if finished and not finished[0]:
        db.execute("UPDATE scan_states SET unwanted = 1 WHERE scan_id = ?", (scan_id,))
    else:
        _erase(db, scan_id)


def _erase(db: sqlite3.Connection, scan_id: str) -> None:
    for table in ("scan_files", "scan_owners", "scan_states"):
        db.execute(f"DELETE FROM {table} WHERE scan_id = ?", (scan_id,))


@_locked
def latest_scan(repo_url: str) -> Optional[Dict]:
    """The newest finished scan of a repository's default branch, or None."""
    row = _get_connection().execute(
        """
        SELECT scan_id FROM scan_states
        WHERE repo = ? COLLATE NOCASE AND status = 'complete' AND commit_sha IS NULL
        ORDER BY created_at DESC, rowid DESC LIMIT 1
        """, (repo_url,)).fetchone()
    return list_scans([row["scan_id"]])[0] if row else None


def _backfill(db: sqlite3.Connection, scan_id: str) -> None:
    """Fill the columns of a scan stored before they existed, from its report."""
    row = db.execute(
        "SELECT result, summary, scanned_sha FROM scan_states WHERE scan_id = ?",
        (scan_id,)).fetchone()
    if row["summary"] and row["scanned_sha"]:
        return
    try:
        result = json.loads(row["result"]) if row["result"] else {}
        summary = _summarise(result)
    except (json.JSONDecodeError, TypeError, AttributeError):
        result, summary = {}, _summarise(None)
    commit = result.get("commit_sha") if isinstance(result, dict) else None
    db.execute(
        """
        UPDATE scan_states SET summary = COALESCE(summary, ?),
                               scanned_sha = COALESCE(scanned_sha, ?)
        WHERE scan_id = ?
        """, (json.dumps(summary), commit, scan_id))


# ----------------------------------------------------------
# Zombie-scan recovery (Phase 6 / Chunk 5)
# ----------------------------------------------------------

@_locked
def recover_interrupted_scans(include_queued: bool = True) -> int:
    """Reconcile scans left mid-flight by a previous process.

    Scan work runs in-process (FastAPI BackgroundTasks today), so any scan
    still in a running state at startup was killed together with the
    previous process — its task cannot resume. Without this, such a row
    stays 'analyzing' forever and the UI polls a dead scan until its
    client-side deadline.

    We mark every non-terminal row terminal as status='error' with a clear
    message (the frontend poller already treats 'error' as a terminal
    failure). Terminal rows ('complete'/'error') are left untouched, so
    calling this is idempotent. Returns the number of scans reconciled.

    A queue kept in this process is lost with it, so its waiting scans are
    interrupted too. A broker still holds its own: the worker passes
    include_queued=False.
    """
    db = _get_connection()
    _prune(db)
    db.commit()
    finished = _TERMINAL_STATUSES if include_queued else (*_TERMINAL_STATUSES, "queued")
    placeholders = ",".join("?" for _ in finished)

    rows = db.execute(
        f"SELECT scan_id FROM scan_states WHERE status NOT IN ({placeholders})",
        finished,
    ).fetchall()
    if not rows:
        return 0

    db.execute(
        f"""
        UPDATE scan_states
        SET status       = 'error',
            stage        = 'interrupted',
            stage_detail = 'Scan interrupted by a server restart',
            result       = ?
        WHERE status NOT IN ({placeholders})
        """,
        (_INTERRUPTED, *finished),
    )
    db.commit()
    return len(rows)
