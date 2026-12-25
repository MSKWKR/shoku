from pathlib import Path

from pydantic import Field, SecretStr, ValidationError, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_PLACEHOLDER = "change-me"


class ConfigError(Exception):
    """Startup configuration problem. The message never contains a configured value."""


class StorageSettings(BaseSettings):
    """Paths and backup schedule. Needs no secrets, so the backup commands can use it."""

    model_config = SettingsConfigDict(
        env_prefix="SHOKU_",
        env_ignore_empty=True,
        extra="ignore",
        hide_input_in_errors=True,
    )

    db_path: Path = Path("data/shoku.db")
    backup_dir: Path = Path("data/backups")
    backup_hour: int = Field(3, ge=0, le=23)


class Settings(StorageSettings):
    token: SecretStr
    # Directory of the built app; without it the server answers the API only.
    app_dir: Path | None = None
    # Empty: photos stay without a name.
    anthropic_api_key: SecretStr = SecretStr("")
    model: str = "claude-haiku-5-5"
    # Photos named per 24 hours, so a mistake cannot use up the credit.
    photo_daily_limit: int = Field(40, ge=0, le=1000)

    @field_validator("token")
    @classmethod
    def _check_token(cls, value: SecretStr) -> SecretStr:
        token = value.get_secret_value()
        if _PLACEHOLDER in token.lower():
            raise ValueError("still a placeholder; generate one with: openssl rand -hex 32")
        if len(token) < 32:
            raise ValueError("must be at least 32 characters")
        return value

    @field_validator("app_dir")
    @classmethod
    def _check_app(cls, value: Path | None) -> Path | None:
        if value is not None and not (value / "index.html").is_file():
            raise ValueError("does not contain the built app (no index.html)")
        return value


def load_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        problems = "; ".join(
            f"SHOKU_{str(error['loc'][0]).upper()}: {error['msg']}" for error in exc.errors()
        )
        raise ConfigError(f"Invalid configuration: {problems}") from None
