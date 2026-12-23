# ==========================================================
# File: git_client.py
# Purpose: How this service runs git against repositories it does not trust.
# ==========================================================

import os
import subprocess

# An empty credential.helper resets every helper configured before it. Without
# that, git offers the machine owner's saved login to a URL a stranger typed.
#
# core.symlinks=false checks a link out as a small text file holding its
# target, so nothing in a clone can point outside the clone.
GIT = ["git", "-c", "credential.helper=", "-c", "core.symlinks=false"]

# Kept from the end, where git puts the reason.
MAX_STDERR = 4000


def git_env() -> dict:
    """The environment for a git process: no prompt, English, https only."""
    env = dict(os.environ)
    env.update({
        "GIT_TERMINAL_PROMPT": "0",
        "GCM_INTERACTIVE": "never",
        "GIT_ASKPASS": "",
        "SSH_ASKPASS": "",
        "GIT_ALLOW_PROTOCOL": "https",
        "GIT_LFS_SKIP_SMUDGE": "1",
        # scan_errors.classify reads git's messages.
        "LC_ALL": "C",
    })
    return env


def run_git_bytes(repo_dir: str, *args: str, timeout: int) -> bytes:
    """Run one git command inside repo_dir and return exactly what it printed.

    It may not download. A clone lacks the contents of old files, and git would
    fetch them, or any commit a stranger names, past the size limit that
    disk_guard puts on clone, fetch and reset.

    Raises CalledProcessError, carrying stderr, or TimeoutExpired.
    """
    try:
        return subprocess.run(
            [*GIT, "-C", repo_dir, *args],
            check=True, timeout=timeout, capture_output=True,
            env={**git_env(), "GIT_NO_LAZY_FETCH": "1"},
        ).stdout
    except subprocess.CalledProcessError as error:
        error.stderr = error.stderr.decode("utf-8", errors="replace")
        raise


def run_git(repo_dir: str, *args: str, timeout: int) -> str:
    """run_git_bytes as trimmed text. Not for file names, which can hold
    spaces at either end and bytes that are not UTF-8."""
    return run_git_bytes(repo_dir, *args, timeout=timeout).decode("utf-8", errors="replace").strip()
