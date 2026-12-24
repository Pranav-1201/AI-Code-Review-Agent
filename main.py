# ==========================================================
# File: main.py
# Purpose: Entry point for AI repository code review
# Supports CLI + FastAPI + background scanning
# ==========================================================

import sys
import os

sys.path.append(os.path.dirname(os.path.abspath(__file__)))

import subprocess
import tempfile
import hashlib
import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from fastapi.middleware.cors import CORSMiddleware

from backend.app import api_guard
from backend.app import disk_guard
from backend.app import observability
from backend.app import scan_deadline
from backend.app.git_client import run_git
from backend.app.routes import accounts as account_routes
from backend.app.scan_errors import ScanError, classify

from backend.app.services import accounts
from backend.app.services.scan_manager import (
    DailyLimitReached,
    QueueFull,
    ScanNotFinished,
    TooManyActive,
    admit_scan,
    delete_scan,
    update_scan,
    complete_scan,
    get_file_code,
    get_scan,
    latest_scan,
    owned_scans,
    recover_interrupted_scans,
)

from backend.app.services.repository_review_engine import RepositoryReviewEngine
from backend.app.analysis.dependency_graph import build_dependency_graph
from backend.app.analysis.call_graph import build_call_graph
from backend.app.services.repo_analyzer import (
    analyze_repository,
    describe_unsupported,
    list_source_files,
    UnsupportedRepositoryError,
)
from backend.app.services import cache_manager, incremental
from backend.database.review_repository import record_feedback, get_precision_estimate

# scan_queue hands a scan to the Celery worker, or to a thread of this process
# when no CELERY_BROKER_URL is configured.
from backend.app.services import scan_queue
from backend.app.services.badge import badge_svg
from backend.app.services.celery_app import celery_app

# Structured logging is configured before anything else so startup records
# are formatted too.
observability.configure_logging()
# After configure_logging, never before: Sentry's logging integration
# attaches to handlers that already exist.
observability.init_sentry()
logger = observability.get_logger("etproject.api")


# ----------------------------------------------------------
# FastAPI App
# ----------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    api_guard.site_origins()    # a malformed PUBLIC_ORIGIN stops the start
    # Zombie-scan recovery (Phase 6 / Chunk 5). In EAGER mode there is no
    # separate worker — the API process runs scans itself — so any scan left
    # non-terminal by a previous process died with it and the API reconciles it
    # here, exactly as before the queue existed. In BROKER mode the worker is a
    # separate process that owns scan execution, so recovery moves to worker
    # startup (celery_app._recover_on_worker_ready); running it here too would
    # wrongly mark a scan a live worker is still processing as 'error' whenever
    # the API restarts. So this path is gated to eager mode only.
    if celery_app.conf.task_always_eager:
        try:
            recovered = recover_interrupted_scans()
            if recovered:
                logger.info("recovered %d interrupted scan(s) from a previous run", recovered)
        except Exception:  # never block startup on recovery
            logger.exception("scan recovery skipped")
    yield


app = FastAPI(
    title="AI Repository Code Review Agent",
    description="Security, code quality and dependency analysis of public Git repositories",
    version="1.0",
    lifespan=lifespan,
)

# ----------------------------------------------------------
# Middleware (Phase A — security hardening)
# ----------------------------------------------------------
#
# ORDER MATTERS. Starlette runs the LAST-added middleware outermost, so CORS is
# registered after auth and the size limit on purpose: a 401 or a 413 still
# comes back with CORS headers, which is what lets the browser surface the
# reason instead of an opaque network error. The security headers go on last,
# so that every response has them.


@app.middleware("http")
async def require_api_key(request: Request, call_next):
    """Reject unauthenticated calls when API_KEY is configured.

    Applied as middleware rather than a per-route dependency so a newly added
    route is protected by default — the failure mode of the dependency approach
    is a route that silently ships without one.

    CORS preflight (OPTIONS) is exempt: the browser sends it without custom
    headers by design, so requiring X-API-Key on it would break every
    cross-origin call before the real request was ever made.

    The SSE progress route additionally accepts ?api_key= because EventSource
    cannot send headers — see api_guard.is_stream_path for the tradeoff.
    """
    path = request.url.path
    supplied = request.headers.get("X-API-Key")
    if not supplied and api_guard.is_stream_path(path):
        supplied = request.query_params.get("api_key")

    if (request.method != "OPTIONS"
            and not api_guard.is_public_path(path)
            and not api_guard.api_key_ok(supplied)):
        return JSONResponse(
            status_code=401,
            content={"detail": "Missing or invalid API key."},
        )
    return await call_next(request)


app.add_middleware(api_guard.SessionGuard)
app.add_middleware(api_guard.BodySizeLimit)

# Unlike the auth check above, this reads ALLOWED_ORIGINS exactly ONCE, at
# import: CORSMiddleware wants a fixed origin list at construction time. Changing
# the variable therefore needs a process restart, and monkeypatching it inside a
# test has no effect on the live middleware (test api_guard.allowed_origins
# directly instead).
app.add_middleware(
    CORSMiddleware,
    allow_origins=api_guard.allowed_origins(),
    # No cookie/session auth exists — the API key travels in a header — so
    # credentials are off. The previous "*" + allow_credentials=True pairing is
    # rejected by browsers anyway.
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key"],
)
app.add_middleware(api_guard.SecurityHeaders)
app.include_router(account_routes.router)


# ----------------------------------------------------------
# Request Models
# ----------------------------------------------------------

class RepoRequest(BaseModel):
    repo_path: str
    explanation_depth: Literal["junior", "senior"] = "senior"
    # A full commit SHA. Short ones and branch names are refused, because they
    # can mean something else tomorrow.
    commit: Optional[str] = Field(default=None, pattern=r"^[0-9a-fA-F]{40}$")


class FeedbackRequest(BaseModel):
    review_id: int = Field(ge=0, lt=2 ** 63)
    # Identifies the finding, e.g. "file.py:42:eval".
    finding_key: str = Field(min_length=1, max_length=500)
    vote: Literal["up", "down"]     # true positive | false positive


# ----------------------------------------------------------
# Core Pipeline
# ----------------------------------------------------------

def run_pipeline(repo_path: str, scan_id: str = None, explanation_depth: str = "senior",
                 since_sha: str = None, prior_files=None):

    if scan_id:
        update_scan(scan_id, "analyzing", 20,
                    stage="discovery", stage_detail="Scanning repository files...")

    # PHASE 6 (Chunk 5): when since_sha + prior_files are supplied, the engine
    # re-analyzes only git-diff-changed files and reuses the rest.
    # The file limit applies before the work, not after it.
    paths = list_source_files(repo_path)
    max_files = api_guard.max_scan_files()
    files = analyze_repository(repo_path, since_sha=since_sha, prior_files=prior_files,
                               file_paths=paths[:max_files],
                               partial=len(paths) > max_files)

    scan_deadline.check()
    logger.info("read %d files, %d over the limit", len(files),
                max(0, len(paths) - max_files))

    # B6: a repository we cannot read must say so, not score itself.
    # Without this the pipeline ran to completion on zero files and reported
    # health_score 45 — the composite defaults security and simplicity to 100
    # when there is nothing to measure, so an unanalysable repository came
    # back looking like a mediocre one. A confident wrong number is worse
    # than the generic error B6 asked to replace.
    if not files:
        raise UnsupportedRepositoryError(describe_unsupported(repo_path))

    if scan_id:
        update_scan(scan_id, "analyzing", 30,
                    stage="discovery", stage_detail=f"Found {len(files)} files",
                    total_files=len(files))

    if scan_id:
        update_scan(scan_id, "analyzing", 35,
                    stage="dependencies", stage_detail="Building dependency graph...")

    dependency_graph = build_dependency_graph(files)
    scan_deadline.check()
    call_graph = build_call_graph(files)
    scan_deadline.check()

    if scan_id:
        update_scan(scan_id, "analyzing", 40,
                    stage="analysis", stage_detail="Analysing the files...")

    engine = RepositoryReviewEngine()
    result = engine.review_repository(repo_path, files, explanation_depth=explanation_depth)

    return {
        "repository_summary": result["repository_summary"],
        "file_reports": result["file_reports"],
        "issues": result["issues"],
        "dependencies": result["dependencies"],
        "duplicates": result["duplicates"],
        "visualizations": result["visualizations"],
        "insights": result.get("insights", {}),
        "dependency_graph": dependency_graph,
        "call_graph": dict(call_graph),
        # Above MAX_SCAN_FILES. The report must say that it is partial.
        "files_over_limit": max(0, len(paths) - max_files),
        # Internal: raw per-file analysis for the incremental prior-store.
        # run_scan_pipeline pops this before persisting the scan result.
        "_files_data": files,
    }


# ----------------------------------------------------------
# Background Scan Pipeline
# ----------------------------------------------------------

# Persistent per-repo clone cache. Unlike a throwaway shallow clone, a cached
# full clone lets a re-scan diff the previous commit against the new HEAD so
# only changed files are re-analyzed (PHASE 6 / Chunk 5). Tradeoff: disk grows
# with one clone per distinct repo_url (bounded by the number of repos scanned).
CLONE_CACHE = os.path.join(tempfile.gettempdir(), "etproject_clones")


def _usable_cached_clone(repo_dir: str) -> bool:
    """True only if git itself will accept repo_dir as a repository.

    `os.path.isdir(repo_dir/".git")` is a question about the filesystem, not
    about git, and the two disagree in exactly the case that bites: an eviction
    (disk_guard.force_rmtree) that deletes part of the tree and then stops
    leaves a .git holding objects/, refs/, logs/ and index but no HEAD and no
    config. That passes an isdir check; `git fetch` on it exits 128.

    The failure was permanent rather than transient — nothing cleared the
    broken directory, so every later scan of that repo took the same branch
    and died the same way, surfacing a raw CalledProcessError repr to the user.
    Asking git instead sends a broken cache down the full-clone branch, which
    already clears a stale directory before cloning.
    """
    if not os.path.isdir(os.path.join(repo_dir, ".git")):
        return False
    try:
        probe = subprocess.run(
            ["git", "-C", repo_dir, "rev-parse", "--git-dir"],
            capture_output=True,
            timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        # An unreadable or locked directory is not a cache worth trusting.
        return False
    return probe.returncode == 0


def _checkout_commit(repo_dir: str, commit: str) -> None:
    """Check out a commit that is on a branch or a tag of this repository.

    Fetching the SHA by name would be cheaper, but a host also serves the
    commits of every fork through the parent's URL. A report would then blame
    the parent for code that was never in it.
    """
    disk_guard.fetch_with_limit(
        repo_dir, "--prune", "--tags", "--force", "+refs/heads/*:refs/remotes/origin/*")
    try:
        holders = run_git(repo_dir, "for-each-ref", "--count=1", "--contains", commit,
                          "refs/remotes", "refs/tags", timeout=60)
    except subprocess.CalledProcessError:   # git does not know the commit
        holders = ""
    if not holders:
        raise ScanError("commit_not_found",
                        "No branch or tag of this repository has that commit.")
    disk_guard.reset_with_limit(repo_dir, commit)


def run_scan_pipeline(scan_id: str, repo_url: str, explanation_depth: str = "senior",
                      commit: str = None):

    with observability.scan_context(scan_id), scan_deadline.time_limit():
        _run_scan_pipeline(scan_id, repo_url, explanation_depth, commit)


def _run_scan_pipeline(scan_id: str, repo_url: str, explanation_depth: str,
                       commit: str = None):

    os.makedirs(CLONE_CACHE, exist_ok=True)
    repo_dir = os.path.join(CLONE_CACHE, hashlib.md5(repo_url.encode("utf-8")).hexdigest())

    # Bound the disk before adding to it. `keep` is this scan's own key so a
    # sweep can never delete the cached clone this run is about to reuse.
    #
    # Best-effort on purpose. This call sits OUTSIDE the main try block below,
    # so an exception here would escape before complete_scan() ever runs and
    # strand the scan in a non-terminal state with no error surfaced to the
    # user -- unlike every other failure path in this function. Eviction is
    # housekeeping, not part of the scan's contract: if a directory is locked
    # for longer than force_rmtree's retry budget, log it and scan anyway.
    try:
        disk_guard.evict_caches(
            CLONE_CACHE,
            incremental.CACHE_DIR,
            keep=os.path.basename(repo_dir),
        )
        disk_guard.evict_files(cache_manager.CACHE_DIR)
    except Exception as e:
        logger.warning("cache eviction failed, continuing with the scan: %s", e)

    since_sha = None
    prior_files = None

    try:

        prior = incremental.load_prior(repo_url)

        if prior and _usable_cached_clone(repo_dir):
            # Re-scan: refresh the cached clone and diff against the last scan.
            update_scan(scan_id, "cloning", 5, stage="cloning",
                        stage_detail="Refreshing repository (incremental)...")
            # Defect G: per-invocation config via `git -c`, never global.
            disk_guard.fetch_with_limit(repo_dir)
            disk_guard.reset_with_limit(repo_dir, "FETCH_HEAD")
            since_sha = prior.get("sha")
            prior_files = prior.get("files")
        else:
            # First scan (or cache miss): a clone WITH history so future
            # re-scans can diff. Not shallow (no --depth 1) for that reason.
            update_scan(scan_id, "cloning", 5, stage="cloning",
                        stage_detail="Cloning repository...")
            # clone_with_limit clears any stale/partial dir itself, using the
            # rmtree that copes with git's read-only packfiles — the plain
            # ignore_errors=True call this replaces could leave the directory
            # behind and make the clone fail with exit 128.
            disk_guard.clone_with_limit(repo_url, repo_dir, timeout=300)

        if commit:
            _checkout_commit(repo_dir, commit)

        update_scan(scan_id, "analyzing", 15,
                    stage="cloning", stage_detail="Repository ready")

        result = run_pipeline(repo_dir, scan_id=scan_id,
                              explanation_depth=explanation_depth,
                              since_sha=since_sha, prior_files=prior_files)

        # Pop the internal per-file payload before persisting the scan result.
        files_data = result.pop("_files_data", None)

        update_scan(scan_id, "finalizing", 90,
                    stage="finalizing", stage_detail="Computing health score...")

        # Persist this scan's HEAD + per-file results for the next incremental run.
        new_sha = incremental.head_sha(repo_dir)
        incremental.save_prior(repo_url, new_sha, files_data)

        result["commit_sha"] = new_sha
        result["analyzer_version"] = incremental.ANALYZER_VERSION
        result["scanned_at"] = datetime.now(timezone.utc).isoformat()

        complete_scan(scan_id, result)

    except Exception as e:

        error = classify(e)
        logger.exception("scan failed (%s): %s", error.code,
                         getattr(e, "stderr", None) or e)
        complete_scan(scan_id, error.as_result())


# ----------------------------------------------------------
# API Routes
# ----------------------------------------------------------

@app.get("/")
def root():
    return {"message": "AI Code Review Agent Running"}


@app.get("/health")
def health():
    """Component-level liveness for load balancers, compose and uptime monitors.

    Reports what is actually true rather than a bare 200: `queue` distinguishes
    a real broker from the in-process eager fallback, and `auth` makes an
    accidentally-unauthenticated deployment visible instead of silent.
    """
    database = "ok"
    try:
        from backend.database.connection import get_connection
        conn = get_connection()
        conn.execute("SELECT 1").fetchone()
    except Exception as e:
        database = f"error: {e.__class__.__name__}"

    return {
        "status": "ok" if database == "ok" else "degraded",
        "version": app.version,
        "database": database,
        "queue": "eager" if celery_app.conf.task_always_eager else "broker",
        "auth": "enabled" if api_guard.auth_enabled() else "disabled",
        # "in-process" on a multi-replica deployment means the limit is being
        # applied N times over. That is invisible without this field.
        "rate_limit": api_guard.rate_limit_backend(),
    }


# Start Scan

@app.post("/scan")
def start_scan(payload: RepoRequest, request: Request, response: Response):

    # Rate limit BEFORE validation so a flood of malformed URLs is shed just as
    # cheaply as a flood of valid ones.
    api_guard.limit_rate("scan", request)

    # A scan clones whatever it is given, so the URL is the trust boundary.
    try:
        repo_url = api_guard.validate_repo_url(payload.repo_path)
    except api_guard.RepoUrlError as e:
        raise HTTPException(status_code=422, detail=str(e))

    commit = payload.commit.lower() if payload.commit else None
    session = request.state.session
    owner = session.owner if session else accounts.new_anonymous_owner()
    try:
        scan_id, created = admit_scan(
            repo_url, payload.explanation_depth, commit,
            client=api_guard.client_identity(request),
            daily_limit=api_guard.scans_per_day(),
            max_active=api_guard.max_active_scans(),
            max_queued=api_guard.max_queued_scans(),
            owner=owner,
        )
        if created:
            scan_queue.submit(scan_id, repo_url, payload.explanation_depth, commit)
    except DailyLimitReached as e:
        api_guard.log_event("quota_denied", request, quota="day")
        raise HTTPException(
            status_code=429,
            detail=f"You have started {api_guard.scans_per_day()} scans in the "
                   "last 24 hours, which is the limit. Try again later.",
            headers={"Retry-After": str(e.retry_after)},
        )
    except TooManyActive:
        api_guard.log_event("quota_denied", request, quota="active")
        raise HTTPException(
            status_code=429,
            detail=f"You already have {api_guard.max_active_scans()} scans waiting or "
                   "running. Start another when one has finished.",
            headers={"Retry-After": "60"},
        )
    except (QueueFull, scan_queue.QueueUnavailable):
        api_guard.log_event("quota_denied", request, quota="queue")
        raise HTTPException(
            status_code=503,
            detail="The server is busy. Try again in a few minutes.",
            headers={"Retry-After": "120"},
        )

    # The first scan starts the history of somebody who has not signed in.
    # Looking at a page sets no cookie.
    if session is None:
        api_guard.set_cookie(response, api_guard.SESSION_COOKIE,
                             accounts.create_session(owner), accounts.ANONYMOUS_SECONDS)
    return {"scan_id": scan_id}


# Get Scan Progress

@app.get("/scan/{scan_id}")
def scan_status(scan_id: str):

    scan = get_scan(scan_id)

    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found.")

    return scan


@app.delete("/scan/{scan_id}")
def remove_scan(scan_id: str, request: Request):
    """Only for somebody who has the scan in their history. A link is not enough."""
    session = request.state.session
    try:
        if session is None or not delete_scan(scan_id, session.owner):
            raise HTTPException(status_code=404, detail="This scan is not in your history.")
    except ScanNotFinished:
        raise HTTPException(
            status_code=409, detail="This scan has not finished. Delete it when it has.")
    return {"status": "deleted"}


# One file's code. The report leaves it out, because it is most of the size and
# the page shows one file at a time. The path is looked up in the scan's stored
# rows; it is never opened on disk.

@app.get("/scan/{scan_id}/file")
def scan_file(scan_id: str, path: str = Query(min_length=1, max_length=4096)):
    code = get_file_code(scan_id, path)
    if code is None:
        raise HTTPException(status_code=404, detail="File not found in this scan.")
    return code


# Live Scan Progress via Server-Sent Events (Chunk 6 / Item E)
#
# Streams progress over a single long-lived connection instead of the frontend
# polling GET /scan/{id} every 2s. This endpoint is ADDITIVE — the polling
# endpoint above is unchanged and remains the fallback for clients without
# EventSource or behind a proxy that strips streaming responses.
#
# The scan store is SQLite (written by update_scan, possibly from a separate
# Celery worker), so there is no in-process event bus to subscribe to. The
# generator reads the store server-side on a tight interval and emits an SSE
# frame only when the observable state changes — far cheaper than a client HTTP
# round-trip per tick, with instant terminal delivery. Each frame's payload is
# the same dict shape GET /scan/{id} returns, so the client handles both paths
# identically.

_MAX_HISTORY = 100

_SSE_POLL_INTERVAL = 0.5       # seconds between server-side store reads
_SSE_HEARTBEAT_EVERY = 15.0    # seconds; comment ping keeps intermediaries open
_SSE_MAX_DURATION = 15 * 60    # hard cap so a hung scan can't hold a socket open


def _sse_frame(payload: dict) -> str:
    # One compact JSON line. json.dumps escapes embedded newlines, so the SSE
    # framing (data: <line>\n\n) is never broken by result content.
    return f"data: {json.dumps(payload, default=str)}\n\n"


def _progress_signature(scan: dict) -> tuple:
    # The observable fields a client renders; used to emit only on real change.
    return (
        scan.get("status"),
        scan.get("progress"),
        scan.get("stage"),
        scan.get("stage_detail"),
        scan.get("files_processed"),
        scan.get("total_files"),
        scan.get("queue_position"),
    )


async def _scan_event_stream(scan_id: str, request: Request):
    loop = asyncio.get_event_loop()
    started = loop.time()
    last_beat = started
    last_sig = None

    while True:
        # Stop promptly if the browser closed the tab / navigated away.
        if await request.is_disconnected():
            return

        # Offload the blocking SQLite read to a thread (same shared connection
        # the sync polling route already uses from Starlette's threadpool), so
        # the event loop is never blocked.
        scan = await asyncio.to_thread(get_scan, scan_id)

        if scan is None:
            yield _sse_frame({"status": "error", "error": "Scan not found"})
            return

        sig = _progress_signature(scan)
        if sig != last_sig:
            yield _sse_frame(scan)
            last_sig = sig
            last_beat = loop.time()

        # Terminal state was just emitted above — close the stream.
        if scan.get("status") in ("complete", "error"):
            return

        now = loop.time()
        if now - started > _SSE_MAX_DURATION:
            # The scan may still be waiting or running, so this is not an error.
            # The client falls back to polling when the stream closes.
            return

        # Heartbeat comment during long silent stages so proxies keep the
        # connection open. EventSource ignores comment lines (leading ':').
        if now - last_beat > _SSE_HEARTBEAT_EVERY:
            yield ": keep-alive\n\n"
            last_beat = now

        await asyncio.sleep(_SSE_POLL_INTERVAL)


@app.get("/scan/{scan_id}/stream")
async def scan_status_stream(scan_id: str, request: Request):
    return StreamingResponse(
        _scan_event_stream(scan_id, request),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",   # disable proxy (nginx) response buffering
        },
    )


@app.get("/scans")
def scan_history(request: Request):
    """The caller's own scans, newest first."""
    session = request.state.session
    return {"scans": owned_scans(session.owner, _MAX_HISTORY) if session else []}


def _latest(repository: str) -> Optional[dict]:
    """The newest scan of 'host/owner/name', by the rules POST /scan has."""
    try:
        return latest_scan(api_guard.validate_repo_url(f"https://{repository}"))
    except api_guard.RepoUrlError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@app.get("/repo/{repository:path}")
def newest_report(repository: str):
    scan = _latest(repository)
    if scan is None:
        raise HTTPException(status_code=404, detail="This repository has not been scanned.")
    return {"scan_id": scan["id"], "repo": scan["repo"]}


# Always an image for a valid address: a README must not show a broken one.

@app.get("/badge/{repository:path}.svg")
def badge(repository: str):
    scan = _latest(repository)
    return Response(
        badge_svg(scan["health_score"] if scan else None),
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=3600"},
    )


# ----------------------------------------------------------
# Feedback API (Phase 5)
# Thumbs up/down on a finding, persisted to the DB, plus a
# running precision estimate (up / (up + down)).
# ----------------------------------------------------------

@app.post("/feedback")
def submit_feedback(feedback: FeedbackRequest, request: Request):
    api_guard.limit_rate("feedback", request)

    feedback_id = record_feedback(
        feedback.review_id, feedback.finding_key, feedback.vote
    )
    return {"status": "recorded", "feedback_id": feedback_id,
            "precision": get_precision_estimate()}


@app.get("/feedback/precision")
def feedback_precision():
    return get_precision_estimate()


# ----------------------------------------------------------
# GitHub Webhook — REMOVED in Phase A
# ----------------------------------------------------------
#
# `POST /github-webhook` used to accept any unsigned payload and hand it to
# pr_review_engine. It was removed rather than hardened because it was pure
# attack surface with zero function on both counts:
#
#   * no HMAC verification of X-Hub-Signature-256, so anyone could invoke it;
#   * raw payload["pull_request"] indexing, so a malformed body was a 500;
#   * the engine behind it is a known silent no-op (audit Defect E — it feeds
#     unified-diff text to ast.parse, which always raises, yielding zero
#     findings without reporting an error).
#
# Roadmap item G1 rebuilds PR review properly (GitHub App auth, full files at
# the head SHA, findings mapped to changed lines) and reintroduces the webhook
# WITH signature verification at that point. Until then there is nothing to
# protect, and an unauthenticated route into dead code is a liability.


# ----------------------------------------------------------
# CLI Entry Point
# ----------------------------------------------------------

if __name__ == "__main__":

    if len(sys.argv) != 2:
        sys.exit("usage: python main.py <path to a checked-out repository>")

    report = run_pipeline(sys.argv[1])
    report.pop("_files_data", None)
    print(json.dumps(report, default=str))
