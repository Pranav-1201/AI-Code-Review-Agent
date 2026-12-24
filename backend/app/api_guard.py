# ==========================================================
# File: api_guard.py
# Purpose: HTTP-boundary security controls for the FastAPI surface
#          (Phase A — security & config hardening).
# ==========================================================
#
# The July audit scored the analysis engine 8/10 and the service around it 4/10:
# any caller who could reach the API could trigger unlimited `git clone` of
# arbitrary URLs, from any origin, at any rate. This module holds the four
# controls that close that gap, kept together so the whole trust boundary is
# readable in one file rather than scattered through route bodies.
#
# ENV (all read at CALL time, never at import time):
#   API_KEY               If set, protected routes require a matching X-API-Key
#                         header. If UNSET the API is open — local-dev mode.
#                         /health reports which state is live, so an operator can
#                         see at a glance that a deployment is unauthenticated.
#   PUBLIC_ORIGIN         The address people open, for example
#                         https://example.com. A request that changes something
#                         must come from it, GitHub sends people back to it, and
#                         with https the cookies are Secure. Default: this
#                         machine only (LOCAL_ORIGINS).
#   ALLOWED_ORIGINS       Comma-separated CORS origins. Default: local dev hosts.
#   ALLOWED_GIT_HOSTS     Comma-separated hostnames that may be cloned.
#                         Setting it REPLACES the defaults (an explicit
#                         allowlist means exactly what it says).
#   MAX_SCAN_FILES        Files reviewed in one repository. Default 2000.
#   RATE_LIMIT_PER_MINUTE Requests per minute per client per route. Default 60.
#   SCANS_PER_DAY         New scans per client in 24 hours. Default 50, 0 = no
#                         limit. Kept in the scan store, so it survives a
#                         restart and is shared by every API replica.
#   MAX_ACTIVE_SCANS      Unfinished scans per client. Default 3, so that one
#                         client cannot fill the queue.
#   MAX_QUEUED_SCANS      Scans that may wait. Default 20.
#   REDIS_URL             If set, the rate-limit window is kept in Redis and the
#                         budget is shared by every API replica. If UNSET the
#                         window is process-local, which is correct for a
#                         single container and N times too generous across N.
#                         /health reports which store is live. See
#                         rate_limit_store.py.
#
# Reading env at call time is a deliberate testability constraint: it lets the
# suite monkeypatch os.environ without reloading `main`. celery_app.py reads its
# config at import time and is correspondingly painful to test — don't copy it.

import ipaddress
import os
import re
from urllib.parse import urlparse

from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse

from backend.app import rate_limit_store
from backend.app.observability import get_logger
from backend.app.services import accounts

security_log = get_logger("etproject.security")

# Routes that must stay reachable without a key. Uptime monitors and container
# healthchecks cannot send a secret, and the OpenAPI docs are harmless.
PUBLIC_PATHS = frozenset({
    "/", "/health", "/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect",
})

DEFAULT_GIT_HOSTS = ("github.com", "gitlab.com", "bitbucket.org")

DEFAULT_ORIGINS = (
    "http://localhost:8080",    # Vite dev server (vite.config.ts)
    "http://localhost:5173",    # Vite default, in case the port is changed back
    "http://127.0.0.1:8080",
    "http://127.0.0.1:5173",
)

# git clone targets are short; anything longer is a probe or an accident.
MAX_REPO_URL_LENGTH = 512

DEFAULT_MAX_SCAN_FILES = 2000
DEFAULT_SCANS_PER_DAY = 50
DEFAULT_MAX_QUEUED_SCANS = 20
DEFAULT_MAX_ACTIVE_SCANS = 3

# One owner, group or repository name. No leading dash, which git would read
# as an option, and no percent sign, so an encoded "../" cannot pass.
_PATH_SEGMENT = re.compile(r"[A-Za-z0-9_.][A-Za-z0-9_.-]*")

# GitHub and Bitbucket addresses are owner/repository. GitLab nests groups.
_OWNER_REPO_HOSTS = frozenset({"github.com", "bitbucket.org"})
_MAX_PATH_SEGMENTS = 10

DEFAULT_RATE_LIMIT_PER_MINUTE = 60
_RATE_WINDOW_SECONDS = 60.0


# ----------------------------------------------------------
# S1 — API key authentication
# ----------------------------------------------------------

def configured_api_key() -> str:
    return os.getenv("API_KEY", "").strip()


def auth_enabled() -> bool:
    return bool(configured_api_key())


def is_public_path(path: str) -> bool:
    # A badge is an image in somebody's README, which cannot send a key.
    return path in PUBLIC_PATHS or path.startswith("/badge/")


def is_stream_path(path: str) -> bool:
    """True for the SSE progress stream, the one route that may take a query key.

    The browser's EventSource API cannot set request headers at all, so an
    authenticated deployment would have no way to open the live-progress stream
    if X-API-Key were the only accepted channel. The fallback is scoped to this
    single route rather than allowed everywhere because query strings are logged
    by proxies and land in browser history — a key there is far less private
    than one in a header.
    """
    return path.startswith("/scan/") and path.endswith("/stream")


def api_key_ok(supplied) -> bool:
    """Constant-time comparison of the supplied key against the configured one.

    Returns True when no key is configured — that is local-dev mode, and the
    caller (the auth middleware) decides whether that is acceptable.
    """
    expected = configured_api_key()
    if not expected:
        return True
    if not supplied:
        return False
    # hmac.compare_digest is the stdlib constant-time comparison; a plain ==
    # leaks key length and prefix through timing.
    import hmac
    return hmac.compare_digest(str(supplied), expected)


# ----------------------------------------------------------
# Sessions, and requests that change something
# ----------------------------------------------------------

LOCAL_ORIGINS = (
    "http://localhost:8080",    # start.bat
    "http://127.0.0.1:8080",
    "http://localhost",         # docker compose without SITE_ADDRESS
)
_ORIGIN = re.compile(r"https?://[a-z0-9.-]+(:[0-9]+)?")

# A page of another site cannot send this header without a CORS preflight,
# and the preflight is refused.
REQUEST_HEADER = "X-Requested-With"

SESSION_COOKIE = "session"
SIGN_IN_COOKIE = "sign-in"

# Everything else needs a signed-in person, so a new route is closed until it
# is listed here. A report is open to whoever has its link.
_OPEN_PATHS = PUBLIC_PATHS | {"/scan", "/scans", "/feedback"}
_OPEN_PREFIXES = ("/scan/", "/repo/", "/badge/", "/feedback/", "/auth/")


def site_origins() -> tuple:
    """The addresses of this site. Raises ValueError for a malformed setting."""
    origin = os.getenv("PUBLIC_ORIGIN", "").strip().rstrip("/").lower()
    if not origin:
        return LOCAL_ORIGINS
    if not _ORIGIN.fullmatch(origin):
        raise ValueError(
            "PUBLIC_ORIGIN must be the address of the site, for example "
            f"https://example.com, not {origin!r}")
    return (origin,)


def _cookie_name(name: str) -> tuple:
    """(name, secure). A browser refuses a __Host- cookie that another host or
    an unencrypted page tries to set."""
    secure = site_origins()[0].startswith("https://")
    return (f"__Host-{name}" if secure else name), secure


def cookie(request, name: str):
    return request.cookies.get(_cookie_name(name)[0])


def set_cookie(response, name: str, value: str, max_age: int) -> None:
    full_name, secure = _cookie_name(name)
    response.set_cookie(full_name, value, max_age=max_age, path="/",
                        secure=secure, httponly=True, samesite="lax")


def clear_cookie(response, name: str) -> None:
    set_cookie(response, name, "", 0)


def session_token(request):
    return cookie(request, SESSION_COOKIE)


def log_event(event: str, request, **fields) -> None:
    """One line for a security event. Never pass a token, a code or a cookie."""
    details = "".join(f" {name}={value!r}" for name, value in fields.items())
    security_log.info("%s client=%r%s", event, client_identity(request), details)


class SessionGuard:
    """Finds the session of every request, and refuses what it may not do.

    A middleware and not a dependency of each route, so that a new route is
    protected without anybody remembering to.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        request = Request(scope)
        token = session_token(request)
        # The lookup can wait for the store's lock, so it leaves the event loop.
        session = await run_in_threadpool(accounts.find_session, token) if token else None
        request.state.session = session

        refusal = self._refusal(request, token, session)
        if refusal:
            status, detail = refusal
            return await JSONResponse(
                status_code=status, content={"detail": detail})(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    def _refusal(request, token, session):
        if request.method == "OPTIONS":
            return None
        if request.method not in ("GET", "HEAD") and not (
                request.headers.get("Origin", "").lower() in site_origins()
                and request.headers.get(REQUEST_HEADER)):
            log_event("cross_site_request", request, path=request.url.path)
            return 403, "This request did not come from the site."

        path = request.url.path
        # A session that has ended is an error here. No session is a new visitor.
        if path == "/scans" and token and session is None:
            return 401, "Your session has ended."
        if (path not in _OPEN_PATHS and not path.startswith(_OPEN_PREFIXES)
                and (session is None or session.user_id is None)):
            return 401, "Sign in first."
        return None


# ----------------------------------------------------------
# S2 — Repository URL validation (SSRF / local-file / DoS surface)
# ----------------------------------------------------------

class RepoUrlError(ValueError):
    """Raised when a submitted repository URL is not safe to clone."""


def allowed_git_hosts(raw=None):
    if raw is None:
        raw = os.getenv("ALLOWED_GIT_HOSTS", "")
    hosts = [h.strip().lower() for h in raw.split(",") if h.strip()]
    return hosts or list(DEFAULT_GIT_HOSTS)


def _is_private_host(hostname: str) -> bool:
    """True if the hostname is a literal IP in a range we must never fetch.

    The host allowlist already blocks these, but an operator who widens
    ALLOWED_GIT_HOSTS should not thereby expose the cloud metadata service
    (169.254.169.254) or the internal network. Defense in depth.
    """
    candidate = hostname.strip("[]")
    try:
        ip = ipaddress.ip_address(candidate)
    except ValueError:
        return False
    return (ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_reserved or ip.is_multicast or ip.is_unspecified)


def validate_repo_url(url) -> str:
    """Return the repository's one canonical address, or raise.

    Canonical, because the address keys the clone cache, the history and the
    queue: a trailing slash or ".git" must not make a second repository.

    Only https:// on an allowlisted host is accepted. That single rule kills the
    whole class the audit flagged: file:// reads local disk, ssh:// and the
    git@host:path scp form reach for on-disk keys, and http:// to a private
    address turns the scanner into an internal port scanner.
    """
    if not isinstance(url, str):
        raise RepoUrlError("Repository URL must be a string.")

    candidate = url.strip()

    if not candidate:
        raise RepoUrlError("Repository URL must not be empty.")

    if len(candidate) > MAX_REPO_URL_LENGTH:
        raise RepoUrlError(
            f"Repository URL exceeds {MAX_REPO_URL_LENGTH} characters."
        )

    # urlparse drops newlines and tabs instead of refusing them.
    if any(ch.isspace() or not ch.isprintable() for ch in candidate):
        raise RepoUrlError("Repository URL must not contain spaces.")

    try:
        parsed = urlparse(candidate)
        port = parsed.port
    except ValueError:
        raise RepoUrlError("Repository URL is not a valid address.") from None

    if parsed.scheme.lower() != "https":
        raise RepoUrlError(
            "Repository URL must use https:// "
            "(ssh, git, http and file URLs are not accepted)."
        )

    if parsed.username or parsed.password:
        raise RepoUrlError("Credentials embedded in the URL are not accepted.")

    hostname = (parsed.hostname or "").lower()
    if not hostname:
        raise RepoUrlError("Repository URL has no host.")

    if _is_private_host(hostname):
        raise RepoUrlError("Repository URL points at a private or loopback address.")

    if hostname not in allowed_git_hosts():
        raise RepoUrlError(
            f"Host '{hostname}' is not an allowed git host. "
            f"Allowed: {', '.join(allowed_git_hosts())}."
        )

    if port not in (None, 443):
        raise RepoUrlError("Repository URL must not name a port.")

    if parsed.query or parsed.fragment or parsed.params:
        raise RepoUrlError("Repository URL must end at the repository name.")

    return f"https://{hostname}/{_repository_path(hostname, parsed.path)}"


def _repository_path(hostname: str, path: str) -> str:
    """'owner/repository' from a URL path, or raise."""
    trimmed = path.strip("/")
    if trimmed.endswith(".git"):
        trimmed = trimmed[: -len(".git")]
    segments = trimmed.split("/")

    if len(segments) < 2 or not segments[-1]:
        raise RepoUrlError("Repository URL must include an owner/repository path.")
    for segment in segments:
        if segment in (".", "..") or not _PATH_SEGMENT.fullmatch(segment):
            raise RepoUrlError("Repository URL contains an invalid name.")
    if (len(segments) > _MAX_PATH_SEGMENTS
            or (hostname in _OWNER_REPO_HOSTS and len(segments) != 2)):
        raise RepoUrlError(
            "Repository URL must be the repository's main page, "
            "for example https://github.com/owner/repository.")
    return trimmed


def max_scan_files() -> int:
    """The most files one scan reviews. Set by the operator, not by callers."""
    return _positive_int_env("MAX_SCAN_FILES", DEFAULT_MAX_SCAN_FILES)


# ----------------------------------------------------------
# S3 — Rate limiting
# ----------------------------------------------------------
#
# A sliding window per (route bucket, caller). THE POLICY LIVES HERE — which
# bucket a route spends from, how big the budget is, and what a exhausted
# budget means — while the storage behind it lives in rate_limit_store.py.
#
# That split is S10. The window used to be a process-local dict, which is
# exactly as accurate as a shared store on a single container and N times too
# generous across N replicas. Setting REDIS_URL now moves the window into the
# Redis the stack already runs for Celery, making the limit global; leaving it
# unset keeps the original in-process behaviour. A Redis outage degrades back
# to in-process rather than failing open or closed — see DECISIONS.md D34 and
# DEPLOYMENT.md.


def _positive_int_env(name: str, default: int) -> int:
    """A positive integer from the environment, or the default."""
    try:
        value = int(os.getenv(name, "").strip())
    except ValueError:
        return default
    return value if value > 0 else default


def rate_limit_per_minute() -> int:
    return _positive_int_env("RATE_LIMIT_PER_MINUTE", DEFAULT_RATE_LIMIT_PER_MINUTE)


def scans_per_day() -> int:
    if os.getenv("SCANS_PER_DAY", "").strip() == "0":
        return 0
    return _positive_int_env("SCANS_PER_DAY", DEFAULT_SCANS_PER_DAY)


def max_active_scans() -> int:
    return _positive_int_env("MAX_ACTIVE_SCANS", DEFAULT_MAX_ACTIVE_SCANS)


def max_queued_scans() -> int:
    return _positive_int_env("MAX_QUEUED_SCANS", DEFAULT_MAX_QUEUED_SCANS)


def reset_rate_limiter():
    """Clear all buckets. Used by tests; harmless in production."""
    rate_limit_store.reset()


def rate_limit_backend() -> str:
    """'redis' or 'in-process' — which store is actually serving the limit.

    Reported by /health so a deployment that has silently degraded to a
    per-replica limit is visible rather than merely documented.
    """
    return rate_limit_store.active_backend()


def check_rate_limit(bucket: str, client: str):
    """Consume one unit from (bucket, client). Returns retry-after seconds if
    the budget is exhausted, or None if the request may proceed.

    Buckets are per-route so exhausting the expensive /scan budget does not lock
    an operator out of unrelated endpoints.
    """
    return rate_limit_store.consume(
        bucket, client, rate_limit_per_minute(), _RATE_WINDOW_SECONDS
    )


def limit_rate(bucket: str, request) -> None:
    """Answer 429 when this client has used up the bucket."""
    retry_after = check_rate_limit(bucket, client_identity(request))
    if retry_after is not None:
        log_event("rate_limited", request, bucket=bucket)
        raise HTTPException(
            status_code=429, detail="Too many requests. Try again shortly.",
            headers={"Retry-After": str(retry_after)})


def client_identity(request) -> str:
    """Best-effort caller identity for rate limiting.

    Behind Caddy/nginx the socket peer is the proxy, so X-Forwarded-For is
    honoured — but ONLY the first hop, and only because the documented
    deployment puts a trusted reverse proxy in front. Exposing this app
    directly to the internet would make the header spoofable.
    """
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return getattr(getattr(request, "client", None), "host", "") or "unknown"


# ----------------------------------------------------------
# S4 — CORS origins from environment
# ----------------------------------------------------------

def allowed_origins(raw=None):
    """Parse ALLOWED_ORIGINS into an explicit origin list.

    Never returns "*". The previous config paired a wildcard with
    allow_credentials=True, which browsers reject outright and which would be a
    genuine hole the moment any cookie-based auth were added.
    """
    if raw is None:
        raw = os.getenv("ALLOWED_ORIGINS", "")
    origins = [o.strip() for o in raw.split(",") if o.strip() and o.strip() != "*"]
    return origins or list(DEFAULT_ORIGINS)


# ----------------------------------------------------------
# Every request and response
# ----------------------------------------------------------

# The largest real request is a vote with a 500-character key.
MAX_BODY_BYTES = 64 * 1024


class BodySizeLimit:
    """Answer 413 to a request body over MAX_BODY_BYTES.

    The body is read here, before the application, and counted as it arrives:
    Content-Length is only what the client claims, and a chunked request has
    none.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        claimed = dict(scope["headers"]).get(b"content-length", b"0")
        size = int(claimed) if claimed.isdigit() else 0
        messages = []
        more = size <= MAX_BODY_BYTES
        size = 0 if more else size
        while more:
            message = await receive()
            messages.append(message)
            size += len(message.get("body", b""))
            more = message.get("more_body", False) and size <= MAX_BODY_BYTES

        if size > MAX_BODY_BYTES:
            response = JSONResponse(
                status_code=413, content={"detail": "The request is too large."})
            return await response(scope, receive, send)

        async def replay():
            return messages.pop(0) if messages else await receive()

        await self.app(scope, replay, send)


class SecurityHeaders:
    """Headers for every API response, also when no proxy adds them.

    A header the route has set itself is kept. The content policy is left off
    HTML, because the only HTML here is the /docs page, which loads scripts.
    """

    HEADERS = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        # Reports can describe private code.
        "Cache-Control": "no-store",
    }
    POLICY = "default-src 'none'; frame-ancestors 'none'"

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in self.HEADERS.items():
                    headers.setdefault(name, value)
                if not headers.get("content-type", "").startswith("text/html"):
                    headers.setdefault("Content-Security-Policy", self.POLICY)
            await send(message)

        await self.app(scope, receive, send_with_headers)
