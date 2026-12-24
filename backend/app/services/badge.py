"""The README badge: a repository's health score as a small SVG."""

from typing import Optional

LABEL = "code health"
_CHAR = 6.6         # average width of 11px Verdana, enough to centre the text
_NOT_SCANNED = "#5f6368"


def _colour(score: int) -> str:
    # The report page's bands. White text has a contrast of 4.5 on all of them.
    if score >= 80:
        return "#1a7f37"
    return "#8a6100" if score >= 60 else "#b42318"


def badge_svg(score: Optional[int]) -> str:
    """The badge for a score, or for a repository without a scan."""
    value = "not scanned" if score is None else f"{int(score)}/100"
    fill = _NOT_SCANNED if score is None else _colour(score)
    left = round(len(LABEL) * _CHAR + 12)
    right = round(len(value) * _CHAR + 12)
    width = left + right
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="20" '
        f'role="img" aria-label="{LABEL}: {value}">'
        f'<title>{LABEL}: {value}</title>'
        f'<rect width="{left}" height="20" fill="#101d36"/>'
        f'<rect x="{left}" width="{right}" height="20" fill="{fill}"/>'
        '<g fill="#fff" text-anchor="middle" font-size="11" '
        'font-family="Verdana,DejaVu Sans,Geneva,sans-serif">'
        f'<text x="{left / 2:g}" y="14">{LABEL}</text>'
        f'<text x="{left + right / 2:g}" y="14">{value}</text>'
        '</g></svg>'
    )
