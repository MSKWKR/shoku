import logging

import pytest
from fastapi.testclient import TestClient

from shoku.config import ConfigError, Settings, StorageSettings
from shoku.main import create_app
from tests.conftest import TOKEN


def environment(monkeypatch, tmp_path, **values):
    values = {"TOKEN": TOKEN, "DB_PATH": str(tmp_path / "j.db")} | values
    for name, value in values.items():
        if value is not None:
            monkeypatch.setenv(f"SHOKU_{name}", value)


def test_app_starts_from_environment_with_defaults(monkeypatch, tmp_path):
    environment(monkeypatch, tmp_path, ANTHROPIC_API_KEY="")
    monkeypatch.chdir(tmp_path)
    with TestClient(create_app()) as client:
        assert client.get("/health").json() == {"status": "ok"}
    settings = Settings()
    assert settings.model == "claude-haiku-5-5"
    assert settings.photo_daily_limit == 40


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("TOKEN", "change-me"),
        ("TOKEN", "change-me-change-me-change-me-change-me"),
        ("TOKEN", "short-secret"),
        ("TOKEN", None),
        ("TOKEN", ""),
        ("APP_DIR", "/nowhere/at/all"),
        ("PHOTO_DAILY_LIMIT", "-7"),
    ],
)
def test_bad_configuration_fails_startup_without_printing_it(monkeypatch, tmp_path, name, value):
    environment(monkeypatch, tmp_path, **{name: value})
    with pytest.raises(ConfigError) as failure:
        create_app()
    message = str(failure.value)
    assert f"SHOKU_{name}" in message
    assert not value or value == "*" or len(value) < 3 or value not in message


def test_storage_settings_need_no_secrets(monkeypatch):
    monkeypatch.setenv("SHOKU_BACKUP_HOUR", "5")
    settings = StorageSettings()
    assert settings.backup_hour == 5
    assert settings.db_path.name == "shoku.db"


def test_missing_api_key_warns_once(make_settings, caplog):
    with caplog.at_level(logging.WARNING):
        create_app(make_settings(anthropic_api_key=""))
    assert caplog.text.count("photos will not be named") == 1


def test_unusable_database_location_fails_clearly(make_settings, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("")
    with pytest.raises(ConfigError, match="SHOKU_DB_PATH"):
        create_app(make_settings(db_path=blocker / "shoku.db"))
