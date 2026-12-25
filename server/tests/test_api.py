import asyncio
import json
import logging
from contextlib import closing

import pytest

from shoku import clock, db
from shoku.auth import MAX_BODY, Guard
from tests.conftest import AUTH, ORIGIN, TOKEN, body, item, raw_post, sync

PROTECTED = [
    ("POST", "/api/v1/sync"),
    ("POST", "/api/v1/photo-name"),
    ("GET", "/api"),
    ("GET", "/api/nothing-here"),
    ("POST", "/nothing-here"),
]


def test_health_needs_no_token_and_says_nothing_else(client):
    del client.headers["Authorization"]
    response = client.get("/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


def test_health_fails_when_the_database_is_gone(client, settings):
    for path in settings.db_path.parent.iterdir():
        path.unlink()
    assert client.get("/health").status_code == 503
    assert not settings.db_path.exists()


@pytest.mark.parametrize(("method", "path"), PROTECTED)
@pytest.mark.parametrize(
    "header",
    [None, "Bearer wrong", "Bearer " + TOKEN + "x", TOKEN, "Basic " + TOKEN, "Bearer \xe9"],
)
def test_missing_or_wrong_token_is_401(client, method, path, header):
    del client.headers["Authorization"]
    headers = {} if header is None else {"Authorization": header.encode("latin-1")}
    response = client.request(method, path, headers=headers)
    assert response.status_code == 401
    assert response.json().keys() == {"detail"}


def test_rejection_happens_before_the_body_is_read(client):
    response = client.post(
        "/api/v1/sync", content=b"x" * (MAX_BODY + 1), headers={"Authorization": "Bearer no"}
    )
    assert response.status_code == 401


def test_only_the_same_origin_may_call(client):
    bad = (
        "https://evil.example",
        "null",
        "",
        ORIGIN + "/",
        ORIGIN + ".evil.example",
        "javascript://testserver",
        "ftp://testserver",
    )
    for origin in bad:
        response = client.post("/api/v1/sync", json=body(), headers={"Origin": origin})
        assert response.status_code == 403, origin
    response = client.post("/api/v1/sync", json=body(), headers={"Origin": ORIGIN})
    assert response.status_code == 200
    assert not [name for name in response.headers if name.startswith("access-control-")]


def test_a_preflight_from_another_site_is_refused(client):
    headers = {"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}
    response = client.options("/api/v1/sync", headers=headers)
    assert response.status_code == 403
    assert not [name for name in response.headers if name.startswith("access-control-")]


@pytest.mark.parametrize("chunked", [False, True])
def test_oversized_body_is_413(client, chunked):
    def chunks():
        for _ in range(MAX_BODY // 65536 + 1):
            yield b" " * 65536

    content = chunks() if chunked else b" " * (MAX_BODY + 1)
    response = client.post(
        "/api/v1/sync", content=content, headers={**AUTH, "Content-Type": "application/json"}
    )
    assert response.status_code == 413
    assert sync(client)["cursor"] == 0


def test_chunked_body_under_the_limit_works(client):
    payload = json.dumps(body([item()])).encode()
    response = client.post(
        "/api/v1/sync",
        content=iter([payload[:10], payload[10:]]),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert response.json()["cursor"] == 1


BAD_FIELDS = [
    ("name_at", "2026-01-01T00:00:00Z"),
    ("qty_at", "2026-01-01T00:00:00.000+00:00"),
    ("done_at", "2026-01-01T00:00:00.000000Z"),
    ("removed_at", "2026-02-30T00:00:00.000Z"),
    ("created_at", "2026-01-01T24:00:00.000Z"),
    ("created_at", "yesterday"),
    ("created_at", "٢٠٢٦-01-01T00:00:00.000Z"),
    ("name_at", "9999-12-31T23:59:59.999Z"),
    ("qty_at", clock.ago_iso(hours=-25)),
    ("qty", 0),
    ("qty", 100),
    ("qty", 1.5),
    ("qty", "2"),
    ("qty", True),
    ("qty", float("nan")),
    ("done", 2),
    ("done", True),
    ("removed", -1),
    ("removed", None),
    ("id", "not-a-uuid"),
    ("id", "00000000-0000-4000-8000-00000000000A"),
    ("name", ""),
    ("name", None),
    ("name", "x" * 61),
    ("name", "bad \ud800"),
    ("added_by", "x" * 21),
    ("done_by", "\udfff"),
]


@pytest.mark.parametrize(("field", "value"), BAD_FIELDS)
def test_bad_item_is_422_and_nothing_is_stored(client, field, value):
    payload = body([item(), item(**{"name": "private words", field: value})])
    response = raw_post(client, "/api/v1/sync", payload)
    assert response.status_code == 422, response.text
    assert "private words" not in response.text
    assert "NaN" not in response.text
    assert sync(client)["cursor"] == 0


@pytest.mark.parametrize("since", ["-1", "1e30", str(2**63), "9" * 40, "9" * 5000, "true", "1.5"])
def test_bad_since_is_422(client, since):
    payload = f'{{"since":{since},"server_id":null,"changes":{{}}}}'
    assert raw_post(client, "/api/v1/sync", payload).status_code == 422


def test_largest_since_triggers_a_full_resync(client):
    assert sync(client, since=2**63 - 1)["full_resync"] is True


def test_more_than_1000_rows_is_422(client):
    rows = [item() for _ in range(1001)]
    assert client.post("/api/v1/sync", json=body(rows)).status_code == 422
    assert client.post("/api/v1/sync", json=body(rows[:1000])).status_code == 200


@pytest.mark.parametrize("payload", ["", "[]", "null", "{", "[" * 100_000, b"\xff\xfe\x00"])
def test_malformed_bodies_are_422(client, payload):
    assert raw_post(client, "/api/v1/sync", payload).status_code == 422


def test_no_documentation_routes(client):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_internal_errors_reveal_nothing_and_are_logged_without_values(client, settings, caplog):
    with closing(db.connect(settings.db_path)) as conn:
        conn.execute("DROP TABLE items")
    with caplog.at_level(logging.DEBUG):
        response = client.post(
            "/api/v1/sync", json=body([item(name="private words")]), headers={"Origin": ORIGIN}
        )
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert "request failed: OperationalError" in caplog.text
    assert "private words" not in caplog.text
    assert TOKEN not in caplog.text


def test_security_headers_are_sent_on_api_health_and_errors(client):
    health = client.get("/health")
    api = client.post("/api/v1/sync", json=body())
    unauth = client.post("/api/v1/sync", json=body(), headers={"Authorization": "Bearer wrong"})
    for response in (health, api, unauth):
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"
    assert api.headers["cache-control"] == "no-store"
    assert unauth.headers["cache-control"] == "no-store"


def test_public_get_with_a_body_is_rejected_without_reading(client):
    del client.headers["Authorization"]
    response = client.request("GET", "/health", content=b"x" * 1024)
    assert response.status_code == 413


def test_slow_request_body_times_out_with_408():
    async def run():
        sent = []

        async def app(scope, receive, send):
            raise AssertionError("app should not run")

        async def stall():
            await asyncio.sleep(5)
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            sent.append(message)

        guard = Guard(app, token=TOKEN, body_timeout=0.05)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/sync",
            "headers": [
                (b"host", b"testserver"),
                (b"authorization", f"Bearer {TOKEN}".encode()),
            ],
        }
        await guard(scope, stall, send)
        return sent

    messages = asyncio.run(run())
    assert messages[0]["status"] == 408
