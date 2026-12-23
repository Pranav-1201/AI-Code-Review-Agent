"""
Incremental git-diff-aware re-analysis (Phase 6 / Chunk 5).

Re-scanning a repo re-runs the full per-file structural + AI pass on every
file even when only a handful changed. This module asks git
what changed between the last-scanned commit and the current HEAD so the
engine can re-analyze only the changed files and reuse prior results for the
rest.

IMPORTANT — correctness boundary: this only decides which files get the
expensive PER-FILE pass. Cross-file reduces (interprocedural dead-function
detection, taint) still run over the FULL set in
repo_analyzer.analyze_repository, because an unchanged file's verdict can
depend on a file that did change.

Everything here is best-effort: a missing gitpython, a non-git path, or a
since-commit that the clone does not have makes the functions
return a sentinel (None) so the caller falls back to a full analysis. That
fallback is the caller's to log — it must never be silent.
"""

import os
import json
import hashlib
from typing import Optional, Set, List, Dict

from backend.app.git_client import run_git_bytes
from backend.app.paths import cache_dir

# Inside the per-file CacheManager store's directory.
CACHE_DIR = str(cache_dir() / "incremental")


# Bump when a detector changes what it reports. A re-scan reuses the stored
# result of every unchanged file, so without this a fixed false positive would
# stay in the report until someone happened to edit that file.
ANALYZER_VERSION = "p2.9"


def _repo(repo_path: str):
    """Open a repository. Use it in a `with`: it keeps git processes running
    inside the clone until it is closed, and Windows cannot delete a directory
    that is in use."""
    # Imported lazily so a missing dependency degrades to full analysis
    # rather than breaking import of the whole analysis package.
    from git import Repo
    return Repo(repo_path)


def head_sha(repo_path: str) -> Optional[str]:
    """Current HEAD commit SHA, or None if the path isn't a usable git repo."""
    try:
        with _repo(repo_path) as repo:
            return repo.head.commit.hexsha
    except Exception:
        return None


def changed_files(repo_path: str, since_sha: str) -> Optional[Set[str]]:
    """Repo-relative (forward-slash) paths changed between since_sha and HEAD.

    Includes added / modified / renamed / copied paths (both sides of a
    rename). Deletions are irrelevant — a deleted file simply won't be in the
    current tree the caller walks.

    Returns None when the diff cannot be computed (missing dep, not a repo,
    unknown since_sha) so the caller does a full
    analysis instead of silently under-analyzing.
    """
    if not since_sha:
        return None
    try:
        # Without --no-renames git reads the contents of both files, and a clone
        # does not have the old ones. Both names of a rename are in the list
        # either way.
        listed = run_git_bytes(repo_path, "diff-tree", "-r", "-z", "--name-only",
                               "--no-renames", since_sha, "HEAD", timeout=60)
    except Exception:
        return None  # since_sha not in this clone, or not a repository
    # Decoded as the walk over the checkout decodes names, or a changed file
    # would not be recognised and would keep its old findings.
    return {os.fsdecode(path) for path in listed.split(b"\0") if path}


# ----------------------------------------------------------
# Prior-scan store: last analysed (sha, per-file results) per repo.
# Content-independent, keyed by repo identifier (URL/path).
# ----------------------------------------------------------

def _key(repo_url: str) -> str:
    return hashlib.md5(repo_url.encode("utf-8")).hexdigest()


def load_prior(repo_url: str) -> Optional[Dict]:
    """Return {'sha': str, 'files': [dict, ...]} for a prior scan, or None."""
    path = os.path.join(CACHE_DIR, f"{_key(repo_url)}.json")
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if (isinstance(data, dict) and "sha" in data and "files" in data
                and data.get("analyzer") == ANALYZER_VERSION):
            return data
    except Exception:
        pass
    return None


def save_prior(repo_url: str, sha: Optional[str], files: List[Dict]) -> None:
    """Persist the latest (sha, per-file results) for repo_url (atomic write)."""
    if not sha or files is None:
        return
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, f"{_key(repo_url)}.json")
    tmp = f"{path}.{os.getpid()}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"analyzer": ANALYZER_VERSION, "sha": sha, "files": files}, f)
        os.replace(tmp, path)  # atomic: readers never see a torn file
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass
