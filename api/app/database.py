"""SQLAlchemy engine/session management.

The engine is created lazily from the current environment so that tests can
point ``DATABASE_URL`` at a temporary SQLite file. Only SQLite needs the
``check_same_thread`` connect argument; the same models work on PostgreSQL.
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    pass


_engine: Optional[Engine] = None
_engine_url: Optional[str] = None
_SessionLocal: Optional[sessionmaker] = None


def _make_engine(database_url: str) -> Engine:
    kwargs: dict = {"pool_pre_ping": True, "future": True}
    if database_url.startswith("sqlite"):
        # Make sure the parent directory for file-backed SQLite databases exists.
        if not database_url.startswith("sqlite:///:memory:") and "mode=memory" not in database_url:
            path_part = database_url[len("sqlite:///") :] if database_url.startswith("sqlite:///") else ""
            if path_part:
                Path(path_part).expanduser().parent.mkdir(parents=True, exist_ok=True)
        # 5s sqlite3 connect timeout plus explicit PRAGMA busy_timeout below.
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 5.0}
    engine = create_engine(database_url, **kwargs)

    if database_url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, connection_record):  # pragma: no cover - trivial
            cursor = dbapi_connection.cursor()
            try:
                # Busy timeout must be active before requesting a WAL transition
                # so concurrent connections wait rather than failing immediately.
                cursor.execute("PRAGMA busy_timeout=5000")
                cursor.execute("PRAGMA foreign_keys=ON")
                # File-backed DBs switch persistently to WAL; in-memory DBs simply
                # report `memory` and continue working without WAL.
                cursor.execute("PRAGMA journal_mode=WAL").fetchone()
                # WAL-safe durability/performance balance (per-connection setting).
                cursor.execute("PRAGMA synchronous=NORMAL")
            finally:
                cursor.close()

    return engine


def get_engine() -> Engine:
    global _engine, _engine_url, _SessionLocal
    settings = get_settings()
    if _engine is None or _engine_url != settings.database_url:
        if _engine is not None:
            _engine.dispose()
        _engine = _make_engine(settings.database_url)
        _engine_url = settings.database_url
        _SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False, expire_on_commit=False)
    return _engine


def get_sessionmaker() -> sessionmaker:
    get_engine()
    assert _SessionLocal is not None
    return _SessionLocal


def SessionLocal() -> Session:
    """Create a new session bound to the current engine."""

    return get_sessionmaker()()


def reset_engine() -> None:
    """Dispose the cached engine (used by tests when the URL changes)."""

    global _engine, _engine_url, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _engine_url = None
    _SessionLocal = None


def init_db() -> None:
    """Create all tables. Safe to call repeatedly."""

    # Import models so that they are registered on Base.metadata.
    from . import models  # noqa: F401

    register_extension_models()

    settings = get_settings()
    if settings.database_url.startswith("sqlite"):
        settings.data_dir.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=get_engine())
    if settings.database_url.startswith("sqlite"):
        _apply_sqlite_column_upgrades(get_engine())



_SQLITE_COLUMN_UPGRADES = (
    ("projects", "require_review", "BOOLEAN NOT NULL DEFAULT 0"),
    ("projects", "auto_dispatch", "BOOLEAN NOT NULL DEFAULT 0"),
    ("tasks", "priority", "VARCHAR(16) NOT NULL DEFAULT 'normal'"),
    ("tasks", "schedule_id", "VARCHAR(36)"),
)


def _apply_sqlite_column_upgrades(engine) -> None:
    """Idempotently add Wave-2 columns to pre-existing SQLite tables (no data loss)."""
    with engine.begin() as conn:
        for table, column, ddl in _SQLITE_COLUMN_UPGRADES:
            cols = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()}
            if cols and column not in cols:
                conn.exec_driver_sql(f'ALTER TABLE {table} ADD COLUMN {column} {ddl}')
        conn.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_tasks_schedule_id ON tasks(schedule_id)")
        conn.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_tasks_priority ON tasks(priority)")


def register_extension_models() -> list[str]:
    """Import every ``app.models_*`` domain module so Base.metadata knows its tables.

    Each feature slice owns its own ``models_<domain>.py`` file with new tables
    only; discovery is deterministic (sorted) and safe to call repeatedly.
    """
    import importlib
    import pkgutil

    from . import __name__ as _pkg_name  # noqa: F401

    package_name = __package__ or "app"
    pkg = importlib.import_module(package_name)
    imported: list[str] = []
    for info in sorted(pkgutil.iter_modules(pkg.__path__), key=lambda i: i.name):
        if info.name.startswith("models_") and not info.name.startswith("models_registry"):
            full_name = f"{package_name}.{info.name}"
            importlib.import_module(full_name)
            imported.append(full_name)
    return imported
