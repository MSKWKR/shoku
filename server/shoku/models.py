"""Wire shapes. Field names match the SQLite columns and the app's Dexie rows."""

import re
from datetime import UTC, datetime, timedelta
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field

MAX_NAME = 60
MAX_PERSON = 20
MAX_QTY = 99
MAX_ROWS = 1000
MAX_INT = 2**63 - 1
MAX_FUTURE_SKEW = timedelta(hours=24)

# Hours stop at 23: newer Python versions also read 24:00, as midnight of the next day.
_TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-9]{2}:[0-9]{2}\.[0-9]{3}Z"
)
UUID_PATTERN = r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"


def _unicode(value: str) -> str:
    # JSON allows lone surrogates, which SQLite and the response encoder cannot store.
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("must be valid Unicode") from None
    return value


def _timestamp(value: str) -> str:
    if not _TIMESTAMP.fullmatch(value):
        raise ValueError("must look like 2026-01-31T08:05:09.123Z")
    try:
        moment = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("is not a real date and time") from None
    if moment > datetime.now(UTC) + MAX_FUTURE_SKEW:
        raise ValueError("is too far in the future")
    return value


def _text(max_length: int):
    return Annotated[str, Field(max_length=max_length), AfterValidator(_unicode)]


Id = Annotated[str, Field(pattern=UUID_PATTERN)]
Timestamp = Annotated[str, AfterValidator(_timestamp)]
Flag = Annotated[int, Field(strict=True, ge=0, le=1)]


class Item(BaseModel):
    """One thing to buy.

    Name, quantity, bought and removed are merged separately, each by its own `*_at`, so two
    people changing different things about one item both keep their change.
    """

    id: Id
    name: Annotated[_text(MAX_NAME), Field(min_length=1)]
    name_at: Timestamp
    qty: Annotated[int, Field(strict=True, ge=1, le=MAX_QTY)]
    qty_at: Timestamp
    done: Flag
    done_by: _text(MAX_PERSON)
    done_at: Timestamp
    removed: Flag
    removed_at: Timestamp
    # These never change after the item is added.
    added_by: _text(MAX_PERSON)
    created_at: Timestamp


class Changes(BaseModel):
    items: list[Item] = Field(default_factory=list, max_length=MAX_ROWS)


class SyncRequest(BaseModel):
    since: Annotated[int, Field(strict=True, ge=0, le=MAX_INT)] | None = None
    server_id: Annotated[_text(100), Field(min_length=1)] | None = None
    changes: Changes


class PulledChanges(BaseModel):
    items: list[Item]


class SyncResponse(BaseModel):
    cursor: int
    server_id: str
    full_resync: bool
    changes: PulledChanges
