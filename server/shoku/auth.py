"""Pure ASGI guard: origin, token, headers and body limits before the app sees anything."""

import asyncio
import hmac
import logging
import traceback

from starlette.responses import JSONResponse

log = logging.getLogger(__name__)

MAX_BODY = 5 * 1024 * 1024
BODY_TIMEOUT = 15.0
_SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
)


class Guard:
    def __init__(
        self,
        app,
        *,
        token: str,
        max_body: int = MAX_BODY,
        path_limits: dict[str, int] | None = None,
        body_timeout: float = BODY_TIMEOUT,
    ):
        self.app = app
        self.token = token.encode()
        self.max_body = max_body
        self.path_limits = path_limits or {}
        self.body_timeout = body_timeout

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            await send({"type": "websocket.close", "code": 1008})
            return

        is_api = _is_api(scope["path"])

        async def send_headers(message):
            if message["type"] == "http.response.start":
                response_headers = list(message.get("headers", ()))
                present = {name.lower() for name, _ in response_headers}
                for name, value in _SECURITY_HEADERS:
                    if name not in present:
                        response_headers.append((name, value))
                if is_api and b"cache-control" not in present:
                    response_headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": response_headers}
            await send(message)

        headers = scope["headers"]
        if not _same_origin(headers):
            await _error(403, "Origin not allowed", scope, receive, send_headers)
            return
        if not _public(scope) and not self._authorized(headers):
            await _error(
                401,
                "Invalid or missing token",
                scope,
                receive,
                send_headers,
                {"WWW-Authenticate": "Bearer"},
            )
            return

        if scope["method"] in ("GET", "HEAD"):
            if _has_body_header(headers):
                await _error(413, "Request body too large", scope, receive, send_headers)
                return
            body = b""
        else:
            limit = self.path_limits.get(scope["path"], self.max_body)
            try:
                body = await asyncio.wait_for(
                    self._read_body(headers, receive, limit), timeout=self.body_timeout
                )
            except TimeoutError:
                await _error(408, "Request timeout", scope, receive, send_headers)
                return
            if body is None:
                await _error(413, "Request body too large", scope, receive, send_headers)
                return

        replayed = False
        started = False

        async def replay():
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        async def track(message):
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send_headers(message)

        try:
            await self.app(scope, replay, track)
        except Exception as exc:
            # No message or traceback text: either could quote item text.
            frame = traceback.extract_tb(exc.__traceback__)[-1]
            log.error(
                "request failed: %s at %s:%s", type(exc).__name__, frame.filename, frame.lineno
            )
            if not started:
                await _error(500, "Internal server error", scope, receive, send_headers)

    def _authorized(self, headers) -> bool:
        value = next((v for name, v in headers if name == b"authorization"), b"")
        scheme, _, token = value.partition(b" ")
        return scheme.lower() == b"bearer" and hmac.compare_digest(token, self.token)

    async def _read_body(self, headers, receive, limit: int) -> bytes | None:
        """Read the whole body, or return None as soon as it is known to exceed the limit."""
        for name, value in headers:
            if name == b"content-length" and value.isdigit() and int(value) > limit:
                return None
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] != "http.request":
                return bytes(body)
            body += message.get("body", b"")
            if len(body) > limit:
                return None
            if not message.get("more_body", False):
                return bytes(body)


def _has_body_header(headers) -> bool:
    for name, value in headers:
        if name == b"content-length" and value.strip() not in (b"", b"0"):
            return True
        if name == b"transfer-encoding":
            return True
    return False


def _is_api(path: str) -> bool:
    return path == "/api" or path.startswith("/api/")


def _public(scope) -> bool:
    """The health check and the app's own files. They hold no data."""
    return scope["method"] in ("GET", "HEAD") and not _is_api(scope["path"])


def _same_origin(headers) -> bool:
    """Only the app served from this address may call; other sites and "null" may not."""
    host = next((value for name, value in headers if name == b"host"), b"")
    for name, value in headers:
        if name != b"origin":
            continue
        scheme, sep, authority = value.partition(b"://")
        if not sep or scheme.lower() not in (b"http", b"https") or not host or authority != host:
            return False
    return True


async def _error(status, detail, scope, receive, send, headers=None):
    await JSONResponse({"detail": detail}, status, headers)(scope, receive, send)
