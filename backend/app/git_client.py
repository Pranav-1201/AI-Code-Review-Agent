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


def run_git(repo_dir: str, *args: str, timeout: int) -> str:
    """Run one git command inside repo_dir and return its output.

    Raises CalledProcessError, carrying stderr, or TimeoutExpired.
    """
    done = subprocess.run(
        [*GIT, "-C", repo_dir, *args],
        check=True, timeout=timeout, env=git_env(),
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    return done.stdout.strip()
