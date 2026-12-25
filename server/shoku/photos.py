"""Photo storage. A photo belongs to one item and never changes."""

import sqlite3

from shoku import db
from shoku.clock import ago_iso, now_iso
from shoku.sync import KEEP_REMOVED_DAYS

# The app sends 480 px squares of about 50 KB.
MAX_PHOTO = 600 * 1024


def looks_like_jpeg(data: bytes) -> bool:
    return data.startswith(b"\xff\xd8\xff") and data.rstrip(b"\x00").endswith(b"\xff\xd9")


def save(conn: sqlite3.Connection, photo_id: str, jpeg: bytes) -> None:
    """Store a photo; sending the same one again changes nothing."""
    with db.transaction(conn):
        conn.execute(
            "INSERT INTO photos (id, jpeg, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
            (photo_id, jpeg, now_iso()),
        )
        _drop_unused(conn)


def load(conn: sqlite3.Connection, photo_id: str) -> bytes | None:
    row = conn.execute("SELECT jpeg FROM photos WHERE id = ?", (photo_id,)).fetchone()
    return None if row is None else row["jpeg"]


def _drop_unused(conn: sqlite3.Connection) -> None:
    """Forget photos that no item on the list, or removed recently, still shows."""
    cutoff = ago_iso(days=KEEP_REMOVED_DAYS)
    conn.execute(
        "DELETE FROM photos WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM items "
        "WHERE items.photo = photos.id AND (items.removed = 0 OR items.removed_at > ?))",
        (cutoff, cutoff),
    )
