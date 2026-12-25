import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_VERSION = 2

_SCHEMA = (
    """
    CREATE TABLE items (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      name_at    TEXT NOT NULL,
      qty        INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
      qty_at     TEXT NOT NULL,
      done       INTEGER NOT NULL CHECK (done IN (0, 1)),
      done_by    TEXT NOT NULL,
      done_at    TEXT NOT NULL,
      removed    INTEGER NOT NULL CHECK (removed IN (0, 1)),
      removed_at TEXT NOT NULL,
      added_by   TEXT NOT NULL,
      created_at TEXT NOT NULL,
      rev        INTEGER NOT NULL
    )
    """,
    "CREATE INDEX idx_items_rev ON items(rev)",
    "CREATE INDEX idx_items_name ON items(name)",
    # One row per paid request, for the daily limit.
    "CREATE TABLE naming_calls (at TEXT NOT NULL)",
    "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
)

# Version 1 kept photos. They only ever served to find a name, so they and items without one go.
_DROP_PHOTOS = (
    "DELETE FROM items WHERE name = ''",
    "DROP INDEX idx_items_photo",
    "ALTER TABLE items DROP COLUMN photo",
    "DROP TABLE photos",
)


def connect(path: Path | str) -> sqlite3.Connection:
    """Open the database in autocommit mode; use transaction() for writes. Caller closes."""
    conn = sqlite3.connect(path, timeout=5.0, isolation_level=None)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA foreign_keys = ON")
    except BaseException:
        conn.close()
        raise
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise


def migrate(conn: sqlite3.Connection) -> None:
    with transaction(conn):
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise sqlite3.DatabaseError("database was created by a newer version of shoku")
        if version == 0:
            for statement in _SCHEMA:
                conn.execute(statement)
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('server_id', ?), ('rev', '0')",
                (str(uuid.uuid4()),),
            )
        elif version == 1:
            for statement in _DROP_PHOTOS:
                conn.execute(statement)
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    if version == 1:
        # Deleted photos stay readable in the file until it is rewritten.
        conn.execute("VACUUM")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
