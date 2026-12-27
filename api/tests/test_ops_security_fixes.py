"""Regression tests for SQLite WAL/busy-timeout settings, DB-aware health, and safe install hints."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app.database import _make_engine


def test_sqlite_file_engine_enables_wal_busy_timeout_and_foreign_keys(tmp_path):
    engine = _make_engine(f"sqlite:///{tmp_path / 'wal-check.sqlite3'}")
    try:
        with engine.connect() as conn:
            journal_mode = conn.exec_driver_sql("PRAGMA journal_mode").scalar()
            busy_timeout = conn.exec_driver_sql("PRAGMA busy_timeout").scalar()
            foreign_keys = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()
            synchronous = conn.exec_driver_sql("PRAGMA synchronous").scalar()
        assert str(journal_mode).lower() == "wal"
        assert busy_timeout == 5000
        assert foreign_keys == 1
        assert synchronous == 1  # SQLite NORMAL
    finally:
        engine.dispose()


def test_sqlite_memory_engine_connects_cleanly_with_pragmas():
    engine = _make_engine("sqlite:///:memory:")
    try:
        with engine.connect() as conn:
            assert conn.execute(text("SELECT 1")).scalar() == 1
            assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    finally:
        engine.dispose()


def test_health_probes_database_and_returns_sanitized_503_on_failure(client, monkeypatch):
    import app.main as main_module

    healthy = client.get("/api/health")
    assert healthy.status_code == 200
    assert healthy.json()["status"] == "ok"

    class BrokenEngine:
        def connect(self):
            raise OperationalError(
                "SELECT 1",
                {},
                Exception("postgresql://user:super-secret-db-password@db.internal:5432/fmc"),
            )

    monkeypatch.setattr(main_module, "get_engine", lambda: BrokenEngine())
    response = client.get("/api/health")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] != "ok"
    assert "super-secret-db-password" not in response.text
    assert "db.internal" not in response.text


def test_connector_manifest_only_suggests_local_sdk_installs(client):
    from tests.helpers import setup_admin

    admin_token = setup_admin(client)["token"]
    response = client.get("/api/mc/adapters/manifest", headers={"Authorization": f"Bearer {admin_token}"})
    assert response.status_code == 200
    for item in response.json()["frameworks"]:
        hint = item["install_hint"]
        assert "@flightplan/fmc-sdk" not in hint
        assert "sdk/python" in hint or "sdk/typescript" in hint
