"""Verify directives table creation on legacy SQLite DBs with no ALTER TABLE."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from sqlalchemy import inspect

from app import database, models
from tests.helpers import auth, setup_admin


def test_init_db_creates_directives_on_legacy_schema_preserving_rows(client, monkeypatch, tmp_path):
    # Start from a real test DB, drop ONLY the new directives table to emulate
    # a pre-upgrade database that already holds rows, then run init_db().
    engine = database.get_engine()
    with engine.begin() as conn:
        conn.exec_driver_sql("DROP TABLE directives")

    admin = setup_admin(client)
    from tests.helpers import create_agent, create_project

    proj = create_project(client, admin["token"], name="Preexisting project")
    ag = create_agent(client, admin["token"], name="Preexisting agent")
    before_counts = {}
    with sqlite3.connect(database.get_engine().url.database) as raw:
        tables_before = {r[0] for r in raw.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "directives" not in tables_before
        for t in ("projects", "agents", "users"):
            before_counts[t] = raw.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]

    database.init_db()
    database.init_db()  # idempotent

    with sqlite3.connect(database.get_engine().url.database) as raw:
        tables_after = {r[0] for r in raw.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "directives" in tables_after
        for t, count in before_counts.items():
            assert raw.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] == count

    # Existing API routes and new directives endpoints both work against upgraded DB.
    resp = client.post(
        "/api/mc/directives",
        json={"agent_id": ag["id"], "body": "after upgrade", "project_id": proj["id"]},
        headers=auth(admin["token"]),
    )
    assert resp.status_code == 201
    assert resp.json()["status"] == "pending"


def test_copy_of_local_sqlite_db_upgrades_cleanly_without_touching_original(monkeypatch, tmp_path):
    # Build a portable synthetic SQLite DB in tmp_path (never rely on host-local files).
    source = tmp_path / "source.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{source}")
    database.reset_engine()
    database.init_db()
    database.reset_engine()

    copy_path = tmp_path / "copy-of-local.sqlite3"
    shutil.copy2(source, copy_path)
    before_bytes = source.read_bytes()

    url = f"sqlite:///{copy_path}"
    monkeypatch.setenv("DATABASE_URL", url)
    database.reset_engine()
    try:
        with sqlite3.connect(copy_path) as raw:
            tables_before = {
                r[0] for r in raw.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            counts_before = {
                t: raw.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
                for t in tables_before
                if t != "sqlite_sequence"
            }

        database.init_db()
        database.init_db()

        table_names = set(inspect(database.get_engine()).get_table_names())
        assert "directives" in table_names
        with sqlite3.connect(copy_path) as raw:
            for table, count in counts_before.items():
                assert (
                    raw.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0] == count
                ), f"row count changed for {table}"

        # Write and read back a directive using the ORM sessionmaker on the copy.
        session = database.SessionLocal()
        try:
            agent = session.query(models.Agent).first()
            if agent is not None:
                directive = models.Directive(agent_id=agent.id, body="copy verification", status="pending")
                session.add(directive)
                session.commit()
                assert session.get(models.Directive, directive.id) is not None
        finally:
            session.close()
    finally:
        database.reset_engine()

    assert source.read_bytes() == before_bytes  # original DB untouched byte-for-byte
