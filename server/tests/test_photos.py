import asyncio
import json
import logging
from contextlib import closing

import httpx2
import pytest
from fastapi.testclient import TestClient

from shoku import clock, db
from shoku.main import create_app
from shoku.naming import MAX_CONCURRENT_CALLS, MAX_PHOTO, Namer
from tests.conftest import AUTH, JPEG

KEY = "sk-ant-test-secret"


@pytest.mark.parametrize(
    ("content", "status"),
    [
        (b"", 415),
        (b"<svg onload=alert(1)>", 415),
        (JPEG[:-2], 415),
        (JPEG[:-2] + b"x" * MAX_PHOTO + JPEG[-2:], 413),
    ],
)
def test_only_small_jpegs_are_accepted(client, content, status):
    assert client.post("/api/v1/photo-name", content=content).status_code == status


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


def ask(client) -> dict:
    response = client.post("/api/v1/photo-name", content=JPEG)
    assert response.status_code == 200, response.text
    return response.json()


def test_a_photo_gets_a_name(naming, claude):
    with naming() as client:
        assert ask(client) == {"status": "named", "name": "鮮奶"}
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
def test_a_doubtful_answer_means_unsure(naming, claude, answer):
    claude.answer = answer
    with naming() as client:
        assert ask(client) == {"status": "unsure", "name": ""}


@pytest.mark.parametrize("reason", ["refusal", "max_tokens"])
def test_an_unfinished_answer_is_not_used(naming, claude, reason):
    claude.stop_reason = reason
    with naming() as client:
        assert ask(client)["status"] == "unsure"


def test_quotes_and_line_breaks_are_removed(naming, claude):
    claude.answer = {"sure": True, "name": "「林鳳營\n鮮奶」。"}
    with naming() as client:
        assert ask(client)["name"] == "林鳳營 鮮奶"


@pytest.mark.parametrize("status", [400, 401, 429, 500])
def test_a_failure_is_reported_and_can_be_tried_again(naming, claude, caplog, status):
    with naming() as client, caplog.at_level(logging.INFO):
        claude.status = status
        assert ask(client) == {"status": "unavailable", "name": ""}
        claude.status = 200
        assert ask(client)["status"] == "named"
    assert f"HTTP {status}" in caplog.text
    assert KEY not in caplog.text
    assert "private" not in caplog.text


def test_the_daily_limit_protects_the_credit(naming, claude, settings):
    with naming(photo_daily_limit=2) as client:
        assert [ask(client)["status"] for _ in range(3)] == ["named", "named", "unavailable"]
        assert len(claude.requests) == 2
        with closing(db.connect(settings.db_path)) as conn:
            conn.execute("UPDATE naming_calls SET at = ?", (clock.ago_iso(hours=25),))
        assert ask(client)["status"] == "named"


def test_without_a_key_there_are_no_names(client):
    assert ask(client) == {"status": "unavailable", "name": ""}


def test_the_photo_is_not_kept(naming, settings):
    with naming() as client:
        ask(client)
        for path in settings.db_path.parent.iterdir():
            assert b"picture" not in path.read_bytes()


def test_oversized_chunked_photo_is_rejected_at_photo_limit(client):
    def chunks():
        yield JPEG[:-2]
        for _ in range(MAX_PHOTO // 65536 + 1):
            yield b"x" * 65536
        yield JPEG[-2:]

    assert client.post("/api/v1/photo-name", content=chunks()).status_code == 413


def test_concurrent_photo_naming_calls_are_capped(make_settings):
    in_flight = 0
    peak = 0

    async def slow_claude(request):
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        await asyncio.sleep(0.05)
        in_flight -= 1
        return httpx2.Response(
            200,
            json={
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "claude-haiku-5-5",
                "content": [{"type": "text", "text": json.dumps({"sure": True, "name": "鮮奶"})}],
                "stop_reason": "end_turn",
                "stop_sequence": None,
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )

    async def run():
        settings = make_settings(anthropic_api_key=KEY)
        settings.db_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(db.connect(settings.db_path)) as conn:
            db.migrate(conn)
        http = httpx2.AsyncClient(transport=httpx2.MockTransport(slow_claude))
        namer = Namer(settings, http_client=http)
        try:
            calls = [namer.name(JPEG) for _ in range(MAX_CONCURRENT_CALLS + 4)]
            results = await asyncio.gather(*calls)
        finally:
            await namer.close()
        return results

    results = asyncio.run(run())
    assert all(r.status == "named" for r in results)
    assert peak == MAX_CONCURRENT_CALLS
