import sqlite3
from contextlib import closing

import pytest

from shoku import clock, db, sync
from shoku.models import Item
from tests.conftest import item


@pytest.fixture
def conn(tmp_path):
    with closing(db.connect(tmp_path / "shoku.db")) as conn:
        db.migrate(conn)
        yield conn


def meta(conn):
    return dict(conn.execute("SELECT key, value FROM meta").fetchall())


def test_connection_settings(conn):
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == 5000
    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_migrate_is_idempotent_and_keeps_server_id(conn):
    before = meta(conn)
    db.migrate(conn)
    assert meta(conn) == before
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION


def test_newer_schema_is_refused(conn):
    conn.execute("PRAGMA user_version = 99")
    with pytest.raises(sqlite3.DatabaseError):
        db.migrate(conn)


def test_transaction_rolls_back_rows_and_rev(conn):
    with pytest.raises(KeyboardInterrupt), db.transaction(conn):
        assert sync.upsert_item(conn, Item(**item()))
        raise KeyboardInterrupt
    assert conn.execute("SELECT count(*) FROM items").fetchone()[0] == 0
    assert meta(conn)["rev"] == "0"


def test_upsert_outside_a_transaction_is_refused(conn):
    with pytest.raises(RuntimeError):
        sync.upsert_item(conn, Item(**item()))


def test_bump_is_strictly_later_than_a_future_timestamp():
    assert clock.bump_iso("2999-01-01T00:00:00.999Z") == "2999-01-01T00:00:01.000Z"
    assert clock.bump_iso("2000-01-01T00:00:00.000Z") > "2000-01-01T00:00:00.000Z"
    assert clock.bump_iso("9999-12-31T23:59:59.999Z") == "9999-12-31T23:59:59.999Z"


def test_photos_of_version_1_are_really_gone(tmp_path):
    path = tmp_path / "old.db"
    old = item(name="鮮奶")
    with closing(db.connect(path)) as conn:
        db.migrate(conn)
        with db.transaction(conn):
            sync.upsert_item(conn, Item(**old))
            conn.execute("ALTER TABLE items ADD COLUMN photo TEXT")
            conn.execute("CREATE INDEX idx_items_photo ON items(photo)")
            conn.execute("CREATE TABLE photos (id TEXT PRIMARY KEY, jpeg BLOB NOT NULL)")
            conn.execute("INSERT INTO photos VALUES ('p', ?)", (b"old picture" * 1000,))
            conn.execute(
                "INSERT INTO items SELECT 'nameless', '', name_at, qty, qty_at, done, done_by, "
                "done_at, removed, removed_at, added_by, created_at, rev, 'p' FROM items"
            )
            conn.execute("PRAGMA user_version = 1")
    with closing(db.connect(path)) as conn:
        before = meta(conn)
        db.migrate(conn)
        assert [row["name"] for row in conn.execute("SELECT * FROM items")] == ["鮮奶"]
        assert sync.get_item(conn, old["id"]).model_dump() == old
        assert meta(conn) == before
    assert not any(b"old picture" in file.read_bytes() for file in tmp_path.iterdir())
