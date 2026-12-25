"""Timestamps as the app writes them: UTC, milliseconds, sortable as text."""

from datetime import UTC, datetime, timedelta


def _format(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def now_iso() -> str:
    return _format(datetime.now(UTC))


def ago_iso(**delta) -> str:
    return _format(datetime.now(UTC) - timedelta(**delta))


def bump_iso(old: str) -> str:
    """Timestamp for changing a value: max(now, old + 1ms), so clock skew never loses a change."""
    now = now_iso()
    if old < now:
        return now
    try:
        return _format(datetime.fromisoformat(old) + timedelta(milliseconds=1))
    except OverflowError:
        return old
