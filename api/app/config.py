"""Runtime configuration for the Mission Control core API.

All values are read from the environment so that the same code works for
local development, tests and container deployments.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import List

DEFAULT_DATA_DIR = "./data"
DEFAULT_CORS_ORIGINS = ("http://localhost:3100", "http://127.0.0.1:3100")
DEFAULT_SESSION_TTL_HOURS = 24 * 30


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    database_url: str
    cors_origins: List[str] = field(default_factory=list)
    session_ttl_hours: int = DEFAULT_SESSION_TTL_HOURS
    app_name: str = "FlightPlan Mission Control"
    app_version: str = "0.1.0"
    push_webhook_urls: List[str] = field(default_factory=list)


def _parse_cors(value: str) -> List[str]:
    origins = [item.strip() for item in value.split(",") if item.strip()]
    return origins or list(DEFAULT_CORS_ORIGINS)


def _parse_urls(value: str) -> List[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def get_settings() -> Settings:
    """Read settings from the current environment.

    ``DATABASE_URL`` takes precedence. Otherwise a SQLite database at
    ``<FMC_DATA_DIR or ./data>/mc.sqlite3`` is used.
    """

    raw_data_dir = os.getenv("FMC_DATA_DIR") or DEFAULT_DATA_DIR
    data_dir = Path(raw_data_dir).expanduser()
    database_url = os.getenv("DATABASE_URL") or f"sqlite:///{data_dir / 'mc.sqlite3'}"

    try:
        ttl_hours = int(os.getenv("FMC_SESSION_TTL_HOURS", str(DEFAULT_SESSION_TTL_HOURS)))
    except ValueError:
        ttl_hours = DEFAULT_SESSION_TTL_HOURS
    if ttl_hours <= 0:
        ttl_hours = DEFAULT_SESSION_TTL_HOURS

    cors = _parse_cors(os.getenv("FMC_CORS_ORIGINS", ",".join(DEFAULT_CORS_ORIGINS)))

    return Settings(
        data_dir=data_dir,
        database_url=database_url,
        cors_origins=cors,
        session_ttl_hours=ttl_hours,
        push_webhook_urls=_parse_urls(os.getenv("FMC_PUSH_WEBHOOK_URLS", "")),
    )
