"""Merge rules and the only write path for items."""

import sqlite3

from shoku import db
from shoku.clock import ago_iso, bump_iso
from shoku.models import Item, PulledChanges, SyncRequest, SyncResponse

_FIELDS = tuple(Item.model_fields)
# Values that travel together, each group with the timestamp that decides who wins.
_GROUPS = (
    ("name_at", ("name",)),
    ("qty_at", ("qty",)),
    ("done_at", ("done", "done_by")),
    ("removed_at", ("removed",)),
)
# How long removed items can be put back, and how long their photos are kept.
KEEP_REMOVED_DAYS = 30


def _read_meta(conn: sqlite3.Connection, key: str) -> str:
    return conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()[0]


def _next_rev(conn: sqlite3.Connection) -> int:
    conn.execute("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev'")
    return int(_read_meta(conn, "rev"))


def _item(row: sqlite3.Row) -> Item:
    # Stored rows were validated on the way in, so they are not validated again.
    return Item.model_construct(**{name: row[name] for name in _FIELDS})


def get_item(conn: sqlite3.Connection, item_id: str) -> Item | None:
    row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    return None if row is None else _item(row)


def _store(conn: sqlite3.Connection, item: Item) -> None:
    values = {**item.model_dump(), "rev": _next_rev(conn)}
    # Column names come from the model, never from input.
    conn.execute(
        f"INSERT INTO items ({', '.join(values)}) "  # noqa: S608
        f"VALUES ({', '.join(':' + name for name in values)}) "
        "ON CONFLICT(id) DO UPDATE SET "
        + ", ".join(f"{name} = excluded.{name}" for name in values if name != "id"),
        values,
    )


def merge(stored: Item, pushed: Item) -> Item:
    """The newer value of each group. A tie keeps what is stored."""
    newer = {}
    for stamp, fields in _GROUPS:
        if getattr(pushed, stamp) > getattr(stored, stamp):
            newer |= {name: getattr(pushed, name) for name in (stamp, *fields)}
    return stored.model_copy(update=newer)


def _join_same_name(conn: sqlite3.Connection, item: Item) -> Item:
    """Two people added the same thing: keep the first one, with the larger quantity."""
    if item.done or item.removed or item.photo or not item.name:
        return item
    row = conn.execute(
        "SELECT * FROM items WHERE name = ? AND done = 0 AND removed = 0 ORDER BY rev LIMIT 1",
        (item.name,),
    ).fetchone()
    if row is None:
        return item
    first = _item(row)
    if item.qty > first.qty:
        _store(conn, first.model_copy(update={"qty": item.qty, "qty_at": bump_iso(first.qty_at)}))
    return item.model_copy(update={"removed": 1, "removed_at": bump_iso(item.removed_at)})


def upsert_item(conn: sqlite3.Connection, pushed: Item) -> Item:
    """Merge one pushed item and return what is stored now."""
    if not conn.in_transaction:
        raise RuntimeError("upserts must run inside db.transaction()")
    stored = get_item(conn, pushed.id)
    merged = _join_same_name(conn, pushed) if stored is None else merge(stored, pushed)
    if merged != stored:
        _store(conn, merged)
    return merged


def run_sync(conn: sqlite3.Connection, request: SyncRequest) -> SyncResponse:
    with db.transaction(conn):
        server_id = _read_meta(conn, "server_id")
        current = int(_read_meta(conn, "rev"))
        foreign = request.server_id is not None and request.server_id != server_id
        full_resync = foreign or (request.since is not None and request.since > current)
        since = 0 if full_resync or request.since is None else request.since

        outcomes = [(item, upsert_item(conn, item)) for item in request.changes.items]

        # A phone that starts from nothing does not need items removed long ago.
        rows = conn.execute(
            "SELECT * FROM items WHERE rev > ? AND (? > 0 OR removed = 0 OR removed_at > ?) "
            "ORDER BY rev",
            (since, since, ago_iso(days=KEEP_REMOVED_DAYS)),
        )
        items = {row["id"]: _item(row) for row in rows}
        # Whatever differs from what the phone sent must go back, however old it is.
        for pushed, merged in outcomes:
            if merged != pushed:
                items[merged.id] = get_item(conn, merged.id)

        return SyncResponse(
            cursor=int(_read_meta(conn, "rev")),
            server_id=server_id,
            full_resync=full_resync,
            changes=PulledChanges.model_construct(items=list(items.values())),
        )
