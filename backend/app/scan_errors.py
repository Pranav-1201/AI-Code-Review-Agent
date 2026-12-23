# ==========================================================
# File: scan_errors.py
# Purpose: The reasons a scan can fail, as the user is told them.
# ==========================================================
#
# A message here is shown in the browser. It never carries a path, a command
# or an exception text; those go to the log, next to the scan id.

import subprocess

from celery.exceptions import SoftTimeLimitExceeded

from backend.app.disk_guard import RepoTooLargeError
from backend.app.scan_deadline import ScanTimeLimit
from backend.app.services.repo_analyzer import UnsupportedRepositoryError

NOT_FOUND = (
    "This repository was not found. The address may be misspelled, or the "
    "repository may be private. Only public repositories can be scanned."
)


class ScanError(Exception):
    """A failure with a stable code and a sentence safe to show."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message

    def as_result(self) -> dict:
        return {"error": self.message, "error_code": self.code}


def classify(exc: BaseException) -> ScanError:
    """Map any exception from the scan pipeline to what the user is told."""
    if isinstance(exc, ScanError):
        return exc
    if isinstance(exc, UnsupportedRepositoryError):
        return ScanError("unsupported", str(exc))
    if isinstance(exc, RepoTooLargeError):
        return ScanError(
            "repo_too_large",
            f"This repository is larger than the {exc.limit_mb} MB limit.",
        )
    if isinstance(exc, (ScanTimeLimit, SoftTimeLimitExceeded)):
        return ScanError(
            "timeout", "This repository took too long to analyse, so the scan stopped.")
    if isinstance(exc, subprocess.TimeoutExpired):
        return ScanError(
            "timeout", "Downloading this repository took too long, so the scan stopped.")
    if isinstance(exc, subprocess.CalledProcessError):
        return _classify_git(exc.stderr or "")
    return ScanError(
        "internal", "The scan stopped because of an error on our side. Please try again.")


def _classify_git(stderr: str) -> ScanError:
    said = stderr.lower()
    if "not our ref" in said:
        return ScanError("commit_not_found", "This repository has no such commit.")
    if ("could not read username" in said or "authentication failed" in said
            or "not found" in said or "access denied" in said):
        return ScanError("repo_not_found", NOT_FOUND)
    if ("could not resolve host" in said or "failed to connect" in said
            or "connection timed out" in said or "connection refused" in said):
        return ScanError(
            "host_unreachable",
            "The site hosting this repository could not be reached. Please try again later.",
        )
    return ScanError("download_failed", "This repository could not be downloaded. Please try again.")
