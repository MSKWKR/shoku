import json
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from shoku.config import Settings
from shoku.main import create_app

TOKEN = "t" * 40
ORIGIN = "http://testserver"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
OLD = "2026-01-01T00:00:00.000Z"
NEW = "2026-01-02T00:00:00.000Z"
NEWEST = "2026-01-03T00:00:00.000Z"


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    for name in list(os.environ):
        if name.upper().startswith("SHOKU_"):
            monkeypatch.delenv(name)


@pytest.fixture
def make_settings(tmp_path):
    def make(**overrides) -> Settings:
        values = {
            "token": TOKEN,
            "db_path": tmp_path / "data" / "shoku.db",
        }
        return Settings(**{**values, **overrides})

    return make


@pytest.fixture
def settings(make_settings):
    return make_settings()


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings), headers=AUTH) as client:
        yield client


# The smallest thing that starts and ends like a JPEG.
JPEG = b"\xff\xd8\xff\xe0 picture \xff\xd9"


def item(at=OLD, **overrides) -> dict:
    row = {
        "id": str(uuid.uuid4()),
        "name": f"東西 {uuid.uuid4().hex[:8]}",
        "name_at": at,
        "qty": 1,
        "qty_at": at,
        "done": 0,
        "done_by": "",
        "done_at": at,
        "removed": 0,
        "removed_at": at,
        "photo": None,
        "added_by": "媽媽",
        "created_at": at,
    }
    return {**row, **overrides}


def body(items=(), since=None, server_id=None) -> dict:
    return {"since": since, "server_id": server_id, "changes": {"items": list(items)}}


def sync(client, *items, since=None, server_id=None) -> dict:
    response = client.post("/api/v1/sync", json=body(items, since, server_id))
    assert response.status_code == 200, response.text
    return response.json()


def stored(client) -> dict[str, dict]:
    return {row["id"]: row for row in sync(client)["changes"]["items"]}


def raw_post(client, path, payload: str | bytes | dict):
    """Post a body that the client's own JSON encoder would refuse to produce."""
    content = json.dumps(payload) if isinstance(payload, dict) else payload
    return client.post(path, content=content, headers={"Content-Type": "application/json"})
