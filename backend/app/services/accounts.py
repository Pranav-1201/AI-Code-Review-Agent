"""Who is signed in: sessions, sign-ins under way, and deleting an account.

A session is a random token in a cookie. The store keeps its SHA-256, so a copy
of the database, a backup for example, does not let anybody in. There is no
signing key to keep.

The tables are in the scan store, because a history joins them to the scans and
an account is deleted together with its reports.
"""

import hashlib
import secrets
import time
import uuid
from dataclasses import dataclass
from typing import Optional

from backend.app.services import scan_manager
from backend.app.services.scan_manager import _locked

DAY = 24 * 60 * 60

# Fixed, from the moment of sign-in. Use does not extend it.
USER_SECONDS = 30 * DAY
# Somebody who has not signed in has no other way back to their history.
ANONYMOUS_SECONDS = 90 * DAY
# GitHub's code lives this long too.
SIGN_IN_SECONDS = 10 * 60


@dataclass(frozen=True)
class Session:
    owner: str                      # "user:<GitHub id>" or "anon:<random>"
    login: Optional[str] = None     # GitHub's name for the user

    @property
    def user_id(self) -> Optional[int]:
        kind, _, value = self.owner.partition(":")
        return int(value) if kind == "user" else None


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_anonymous_owner() -> str:
    return f"anon:{uuid.uuid4()}"


@_locked
def create_session(owner: str) -> str:
    """Start a session and return its token."""
    db = scan_manager._get_connection()
    token = secrets.token_urlsafe(32)
    now = time.time()
    lifetime = USER_SECONDS if owner.startswith("user:") else ANONYMOUS_SECONDS
    db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
    db.execute("INSERT INTO sessions (token_hash, owner, expires_at) VALUES (?, ?, ?)",
               (_hash(token), owner, now + lifetime))
    db.commit()
    return token


@_locked
def find_session(token: Optional[str]) -> Optional[Session]:
    if not token:
        return None
    row = scan_manager._get_connection().execute(
        """
        SELECT owner, login FROM sessions
        LEFT JOIN users ON owner = 'user:' || github_id
        WHERE token_hash = ? AND expires_at > ?
        """, (_hash(token), time.time())).fetchone()
    return Session(row["owner"], row["login"]) if row else None


@_locked
def end_session(token: Optional[str]) -> None:
    if token:
        db = scan_manager._get_connection()
        db.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash(token),))
        db.commit()


@_locked
def begin_sign_in(origin: str, return_to: str) -> tuple:
    """Remember a sign-in. Returns (browser token, state, PKCE verifier).

    The browser token goes in a cookie, so that a link made by somebody else
    cannot finish a sign-in in this browser.
    """
    db = scan_manager._get_connection()
    browser, state, verifier = (secrets.token_urlsafe(32) for _ in range(3))
    now = time.time()
    db.execute("DELETE FROM sign_ins WHERE expires_at <= ?", (now,))
    db.execute(
        "INSERT INTO sign_ins (browser_hash, state, verifier, origin, return_to, expires_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (_hash(browser), state, verifier, origin, return_to, now + SIGN_IN_SECONDS))
    db.commit()
    return browser, state, verifier


@_locked
def take_sign_in(browser: Optional[str]) -> Optional[dict]:
    """The sign-in this browser started, once. The second call finds nothing."""
    if not browser:
        return None
    db = scan_manager._get_connection()
    # In a transaction, so that two API processes cannot both take it.
    db.execute("BEGIN IMMEDIATE")
    try:
        row = db.execute("SELECT * FROM sign_ins WHERE browser_hash = ?",
                         (_hash(browser),)).fetchone()
        db.execute("DELETE FROM sign_ins WHERE browser_hash = ?", (_hash(browser),))
    finally:
        db.commit()
    return dict(row) if row and row["expires_at"] > time.time() else None


@_locked
def sign_in(github_id: int, login: str, old_token: Optional[str]) -> str:
    """Start a session for this person and return its token.

    Always a new token, so one that was known before the sign-in is worth
    nothing after it. The scans of an anonymous session move to the person.
    """
    db = scan_manager._get_connection()
    owner = f"user:{github_id}"
    before = find_session(old_token)
    db.execute(
        "INSERT INTO users (github_id, login, created_at) VALUES (?, ?, ?) "
        "ON CONFLICT (github_id) DO UPDATE SET login = excluded.login",
        (github_id, login, time.time()))
    if before and before.user_id is None:
        db.execute("INSERT OR IGNORE INTO scan_owners (owner, scan_id) "
                   "SELECT ?, scan_id FROM scan_owners WHERE owner = ?", (owner, before.owner))
        db.execute("DELETE FROM scan_owners WHERE owner = ?", (before.owner,))
    end_session(old_token)
    return create_session(owner)


@_locked
def delete_account(github_id: int) -> None:
    """Delete the person, every session, and each report nobody else has."""
    db = scan_manager._get_connection()
    owner = f"user:{github_id}"
    scan_manager.disown_all(db, owner)
    db.execute("DELETE FROM sessions WHERE owner = ?", (owner,))
    db.execute("DELETE FROM users WHERE github_id = ?", (github_id,))
    db.commit()
    db.executescript("PRAGMA incremental_vacuum")
