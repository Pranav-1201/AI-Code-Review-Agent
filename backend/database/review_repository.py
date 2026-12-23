# ==========================================================
# File: review_repository.py
# Purpose: Store votes on findings and the precision they imply
# ==========================================================

from typing import Dict

from backend.database.connection import get_connection


# ----------------------------------------------------------
# Feedback loop (Phase 5)
# ----------------------------------------------------------

MAX_FEEDBACK_ROWS = 100_000


def record_feedback(review_id: int, finding_key: str, vote: str) -> int:
    """
    Persist a thumbs up/down on a specific finding.

    vote must be 'up' (true positive) or 'down' (false positive).
    Returns the new feedback row id. Raises ValueError on a bad vote.
    """
    if vote not in ("up", "down"):
        raise ValueError(f"vote must be 'up' or 'down', got {vote!r}")

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO feedback (review_id, finding_key, vote)
            VALUES (?, ?, ?)
            """,
            (review_id, finding_key, vote),
        )
        feedback_id = cursor.lastrowid
        # Anyone may vote, so the table has a ceiling. The newest votes stay.
        cursor.execute("DELETE FROM feedback WHERE id <= ?",
                       (feedback_id - MAX_FEEDBACK_ROWS,))
        conn.commit()

    return feedback_id


def get_precision_estimate() -> Dict:
    """
    Running precision from all recorded feedback:
        precision = up_votes / (up_votes + down_votes)

    Returns {"up", "down", "total", "precision"}. precision is None until
    at least one vote exists, so a fresh install does not report a fake 0/1.
    """
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT
                SUM(CASE WHEN vote = 'up'   THEN 1 ELSE 0 END) AS up,
                SUM(CASE WHEN vote = 'down' THEN 1 ELSE 0 END) AS down
            FROM feedback
            """
        )
        row = cursor.fetchone()

    up = row["up"] or 0
    down = row["down"] or 0
    total = up + down
    precision = round(up / total, 4) if total > 0 else None

    return {"up": up, "down": down, "total": total, "precision": precision}