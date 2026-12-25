import json
import logging
import uuid
from contextlib import closing

import httpx2
import pytest
from fastapi.testclient import TestClient

from shoku import clock, db, photos
from shoku.main import create_app
from tests.conftest import AUTH, JPEG, item, sync

KEY = "sk-ant-test-secret"


def url(photo_id, tail=""):
    return f"/api/v1/photos/{photo_id}{tail}"


def upload(client, jpeg=JPEG) -> str:
    photo_id = str(uuid.uuid4())
    response = client.put(url(photo_id), content=jpeg)
    assert (response.status_code, response.content) == (204, b"")
    return photo_id


def test_a_photo_comes_back_as_it_was_sent(client):
    photo_id = upload(client)
    response = client.get(url(photo_id))
    assert (response.status_code, response.content) == (200, JPEG)
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_a_photo_never_changes(client):
    photo_id = upload(client)
    other = JPEG.replace(b"picture", b"another")
    assert client.put(url(photo_id), content=other).status_code == 204
    assert client.get(url(photo_id)).content == JPEG


@pytest.mark.parametrize(
    ("content", "status"),
    [
        (b"", 415),
        (b"<svg onload=alert(1)>", 415),
        (JPEG[:-2], 415),
        (JPEG[:-2] + b"x" * photos.MAX_PHOTO + JPEG[-2:], 413),
    ],
)
def test_only_small_jpegs_are_accepted(client, content, status):
    photo_id = uuid.uuid4()
    assert client.put(url(photo_id), content=content).status_code == status
    assert client.get(url(photo_id)).status_code == 404


def test_unknown_and_malformed_ids(client):
    assert client.get(url(uuid.uuid4())).status_code == 404
    assert client.post(url(uuid.uuid4(), "/name")).status_code == 404
    assert client.get(url("nothing")).status_code == 422


def test_photos_are_dropped_30_days_after_their_item(client, settings):
    kept, recent, gone, orphan = (upload(client) for _ in range(4))
    old, yesterday = clock.ago_iso(days=31), clock.ago_iso(days=1)
    sync(
        client,
        item(photo=kept),
        item(photo=recent, removed=1, removed_at=yesterday),
        item(photo=gone, removed=1, removed_at=old),
    )
    with closing(db.connect(settings.db_path)) as conn:
        conn.execute("UPDATE photos SET created_at = ?", (old,))
    new = upload(client)
    status = {name: client.get(url(name)).status_code for name in (kept, recent, gone, orphan, new)}
    assert list(status.values()) == [200, 200, 404, 404, 200]


# --- naming


class FakeClaude:
    """Answers like the Messages API and keeps what it was asked."""

    def __init__(self):
        self.requests = []
        self.answer = {"sure": True, "name": "鮮奶"}
        self.stop_reason = "end_turn"
        self.status = 200

    def __call__(self, request):
        self.requests.append((request, json.loads(request.content)))
        if self.status != 200:
            error = {"type": "error", "error": {"type": "api_error", "message": "private"}}
            return httpx2.Response(self.status, json=error, headers={"retry-after-ms": "1"})
        text = self.answer if isinstance(self.answer, str) else json.dumps(self.answer)
        return httpx2.Response(
            200,
            json={
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "claude-haiku-5-5",
                "content": [
                    {"type": "thinking", "thinking": "", "signature": "s"},
                    {"type": "text", "text": text},
                ],
                "stop_reason": self.stop_reason,
                "stop_sequence": None,
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )


@pytest.fixture
def claude():
    return FakeClaude()


@pytest.fixture
def naming(make_settings, claude):
    def start(**overrides):
        http = httpx2.AsyncClient(transport=httpx2.MockTransport(claude))
        settings = make_settings(anthropic_api_key=KEY, **overrides)
        return TestClient(create_app(settings, http_client=http), headers=AUTH)

    return start


def ask(client, photo_id) -> dict:
    response = client.post(url(photo_id, "/name"))
    assert response.status_code == 200, response.text
    return response.json()


def test_a_photo_gets_its_name_once(naming, claude):
    with naming() as client:
        photo_id = upload(client)
        assert ask(client, photo_id) == {"status": "named", "name": "鮮奶"}
        assert ask(client, photo_id) == {"status": "named", "name": "鮮奶"}
    [(request, sent)] = claude.requests
    assert str(request.url) == "https://api.anthropic.com/v1/messages"
    assert request.headers["authorization"] == f"Bearer {KEY}"
    assert sent["model"] == "claude-haiku-5-5"
    assert sent["output_config"]["effort"] == "low"
    assert sent["output_config"]["format"]["type"] == "json_schema"
    assert not {"temperature", "top_p", "top_k", "thinking"} & sent.keys()
    kinds = [block["type"] for block in sent["messages"][0]["content"]]
    assert kinds == ["image", "text"]


@pytest.mark.parametrize(
    "answer",
    [
        {"sure": False, "name": "鮮奶"},
        {"sure": True, "name": ""},
        {"sure": True, "name": " 。"},
        {"sure": True, "name": "長" * 61},
        {"sure": True, "name": "a\u0007b"},
        "not json",
    ],
)
def test_a_doubtful_answer_means_unsure_and_is_not_asked_again(naming, claude, answer):
    claude.answer = answer
    with naming() as client:
        photo_id = upload(client)
        assert ask(client, photo_id)["status"] == "unsure"
        assert ask(client, photo_id)["status"] == "unsure"
    assert len(claude.requests) == 1


@pytest.mark.parametrize("reason", ["refusal", "max_tokens"])
def test_an_unfinished_answer_is_not_used(naming, claude, reason):
    claude.stop_reason = reason
    with naming() as client:
        assert ask(client, upload(client))["status"] == "unsure"


def test_quotes_and_line_breaks_are_removed(naming, claude):
    claude.answer = {"sure": True, "name": "「林鳳營\n鮮奶」。"}
    with naming() as client:
        assert ask(client, upload(client))["name"] == "林鳳營 鮮奶"


@pytest.mark.parametrize("status", [400, 401, 429, 500])
def test_a_failure_can_be_tried_again(naming, claude, caplog, status):
    with naming() as client, caplog.at_level(logging.INFO):
        photo_id = upload(client)
        claude.status = status
        assert ask(client, photo_id) == {"status": "later", "name": ""}
        claude.status = 200
        assert ask(client, photo_id)["status"] == "named"
    assert f"HTTP {status}" in caplog.text
    assert KEY not in caplog.text
    assert "private" not in caplog.text


def test_the_daily_limit_protects_the_credit(naming, claude, settings):
    with naming(photo_daily_limit=2) as client:
        first, second, third = (upload(client) for _ in range(3))
        assert [ask(client, p)["status"] for p in (first, second, third)] == [
            "named",
            "named",
            "later",
        ]
        assert ask(client, first)["status"] == "named"
        assert len(claude.requests) == 2
        with closing(db.connect(settings.db_path)) as conn:
            conn.execute("UPDATE naming_calls SET at = ?", (clock.ago_iso(hours=25),))
        assert ask(client, third)["status"] == "named"


def test_without_a_key_photos_stay_photos(client):
    assert ask(client, upload(client)) == {"status": "off", "name": ""}
