# ==========================================================
# File: manifest_reader.py
# Purpose: read a repository's own config files without trusting them.
# ==========================================================
#
# These files come from whoever wrote the repository being scanned. A symlink
# could point outside the clone, and a huge or deeply nested file could exhaust
# memory or the stack. Any of those reads as "no such manifest", because one
# strange file must never stop the scan.

import os
import tomllib
from typing import Optional

MAX_MANIFEST_BYTES = 1_000_000
# Lockfiles list every transitive package, so real ones run to megabytes.
MAX_LOCKFILE_BYTES = 20_000_000


def is_readable_manifest(path, max_bytes: int = MAX_MANIFEST_BYTES) -> bool:
    """A regular file, not a symlink, within the size limit."""
    try:
        return (os.path.isfile(path) and not os.path.islink(path)
                and os.path.getsize(path) <= max_bytes)
    except OSError:
        return False


def read_manifest(path, max_bytes: int = MAX_MANIFEST_BYTES) -> Optional[str]:
    """The file's text, or None if it should not or cannot be read."""
    if not is_readable_manifest(path, max_bytes):
        return None
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as handle:
            return handle.read(max_bytes)
    except OSError:
        return None


def read_toml(path) -> dict:
    """The parsed file, or {} when it is missing, unsafe or malformed."""
    text = read_manifest(path)
    if text is None:
        return {}
    try:
        return tomllib.loads(text)
    except (ValueError, RecursionError):
        return {}


def table(data, *keys) -> dict:
    """A nested table, or {} if any step is absent or is not a table."""
    for key in keys:
        data = data.get(key) if isinstance(data, dict) else None
    return data if isinstance(data, dict) else {}
