import logging
import os
import sqlite3
from contextlib import asynccontextmanager, closing
from typing import Annotated
from urllib.parse import quote

from fastapi import FastAPI, Path, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from shoku import db, photos, sync
from shoku.auth import Guard
from shoku.config import ConfigError, Settings, load_settings
from shoku.models import UUID_PATTERN, SyncRequest, SyncResponse
from shoku.naming import Namer, NamingResponse
from shoku.webapp import WebApp

log = logging.getLogger(__name__)

PhotoId = Annotated[str, Path(pattern=UUID_PATTERN)]


def _prepare_database(settings: Settings) -> None:
    path = settings.db_path
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # WAL creates files next to the database, so the directory itself must be writable.
        if not os.access(path.parent, os.W_OK):
            raise PermissionError
        with closing(db.connect(path)) as conn:
            db.migrate(conn)
            with db.transaction(conn):
                conn.execute("UPDATE meta SET value = value WHERE key = 'rev'")
    except (OSError, sqlite3.Error) as exc:
        raise ConfigError(
            f"Cannot use the database at {path} ({type(exc).__name__}): check SHOKU_DB_PATH and "
            "that its directory and files are writable by the server user"
        ) from None


def create_app(settings: Settings | None = None, *, http_client=None) -> FastAPI:
    """`http_client` replaces the connection to Anthropic in tests."""
    settings = settings or load_settings()
    _prepare_database(settings)
    if not settings.anthropic_api_key.get_secret_value():
        log.warning("SHOKU_ANTHROPIC_API_KEY is not set: photos will not be named")
    namer = Namer(settings, http_client)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        await namer.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(Guard, token=settings.token.get_secret_value())

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc: RequestValidationError):
        # Never echo the input: it is private and may not even be serializable (NaN).
        detail = [
            {key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()[:20]
        ]
        return JSONResponse({"detail": detail}, 422)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        # FastAPI answers 400 for JSON it cannot parse (e.g. absurdly long integers).
        if exc.status_code == 400:
            return JSONResponse({"detail": "Invalid request body"}, 422)
        return await http_exception_handler(request, exc)

    @app.get("/health")
    def health():
        try:
            # mode=rw so that a missing database is reported instead of silently created
            uri = f"file:{quote(str(settings.db_path.resolve()))}?mode=rw"
            with closing(sqlite3.connect(uri, uri=True, timeout=5.0)) as conn:
                conn.execute("SELECT value FROM meta WHERE key = 'server_id'").fetchone()
        except sqlite3.Error as exc:
            log.error("health check failed: %s", type(exc).__name__)
            return JSONResponse({"status": "error"}, 503)
        return {"status": "ok"}

    @app.post("/api/v1/sync")
    def sync_route(body: SyncRequest) -> SyncResponse:
        with closing(db.connect(settings.db_path)) as conn:
            return sync.run_sync(conn, body)

    @app.put("/api/v1/photos/{photo_id}", status_code=204)
    async def put_photo(photo_id: PhotoId, request: Request) -> None:
        jpeg = await request.body()
        if len(jpeg) > photos.MAX_PHOTO:
            raise HTTPException(413, "Photo too large")
        if not photos.looks_like_jpeg(jpeg):
            raise HTTPException(415, "Not a JPEG photo")
        with closing(db.connect(settings.db_path)) as conn:
            photos.save(conn, photo_id, jpeg)

    @app.get("/api/v1/photos/{photo_id}")
    def get_photo(photo_id: PhotoId) -> Response:
        with closing(db.connect(settings.db_path)) as conn:
            jpeg = photos.load(conn, photo_id)
        if jpeg is None:
            raise HTTPException(404, "No such photo")
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        return Response(jpeg, media_type="image/jpeg", headers=headers)

    @app.post("/api/v1/photos/{photo_id}/name")
    async def name_photo(photo_id: PhotoId) -> NamingResponse:
        answer = await namer.name(photo_id)
        if answer is None:
            raise HTTPException(404, "No such photo")
        return answer

    # Last, so that it only gets what no route above has claimed.
    if settings.app_dir is not None:
        app.mount("/", WebApp(settings.app_dir))
    return app
