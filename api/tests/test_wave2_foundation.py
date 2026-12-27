"""Wave-2 foundation pre-wiring regression tests (priority, review gate, DB column upgrade)."""

from __future__ import annotations

import sqlite3
from sqlalchemy import create_engine

from tests.helpers import auth, create_agent, create_project, issue_token, setup_admin


def test_priority_and_project_flags_serialize_and_update(client):
    h = auth(setup_admin(client)["token"])
    pr = client.post("/api/mc/projects", json={"name": "Wave2 Flags", "require_review": True, "auto_dispatch": True}, headers=h)
    assert pr.status_code == 201, pr.text
    pid = pr.json()["id"]
    assert pr.json()["require_review"] is True
    assert pr.json()["auto_dispatch"] is True

    pu = client.patch(f"/api/mc/projects/{pid}", json={"auto_dispatch": False, "require_review": False}, headers=h)
    assert pu.status_code == 200 and pu.json()["auto_dispatch"] is False and pu.json()["require_review"] is False

    tr = client.post("/api/mc/tasks", json={"project_id": pid, "title": "Priority task", "priority": "urgent"}, headers=h)
    assert tr.status_code == 201, tr.text
    tid = tr.json()["id"]
    assert tr.json()["priority"] == "urgent"
    tu = client.patch(f"/api/mc/tasks/{tid}", json={"priority": "low"}, headers=h)
    assert tu.status_code == 200 and tu.json()["priority"] == "low"
    bad = client.patch(f"/api/mc/tasks/{tid}", json={"priority": "extreme"}, headers=h)
    assert bad.status_code == 422


def test_agent_done_on_review_required_project_enters_review_status(client):
    admin_tok = setup_admin(client)["token"]
    h = auth(admin_tok)
    pid = create_project(client, admin_tok, name="Review Project", require_review=True)["id"]
    ag = create_agent(client, admin_tok, name="Worker1", role="worker", scopes=["tasks:read", "tasks:write"], project_ids=[pid])
    tok_r = issue_token(client, admin_tok, ag["id"], {"label": "rt", "scopes": ["tasks:read", "tasks:write"]})
    ah = auth(tok_r["token"])
    tid = client.post("/api/mc/tasks", json={"project_id": pid, "title": "Do work", "assignee_agent_id": ag["id"]}, headers=h).json()["id"]
    assert client.patch(f"/api/mc/tasks/{tid}", json={"status": "in_progress"}, headers=ah).json()["status"] == "in_progress"
    r_done = client.patch(f"/api/mc/tasks/{tid}", json={"status": "done", "result": "Draft answer"}, headers=ah)
    assert r_done.status_code == 200, r_done.text
    assert r_done.json()["status"] == "review"
    assert client.patch(f"/api/mc/tasks/{tid}", json={"status": "done"}, headers=h).json()["status"] == "done"


def test_sqlite_column_upgrade_idempotent_on_pre_wave2_db(tmp_path):
    db_file = tmp_path / "legacy.sqlite3"
    with sqlite3.connect(db_file) as conn:
        conn.execute("CREATE TABLE tasks (id VARCHAR(36) PRIMARY KEY, title VARCHAR(300))")
        conn.execute("CREATE TABLE projects (id VARCHAR(36) PRIMARY KEY, name VARCHAR(200))")
    from app.database import _apply_sqlite_column_upgrades
    eng = create_engine(f"sqlite:///{db_file}")
    _apply_sqlite_column_upgrades(eng)
    _apply_sqlite_column_upgrades(eng)  # idempotent second run
    with sqlite3.connect(db_file) as conn:
        tcols = {r[1] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()}
        pcols = {r[1] for r in conn.execute("PRAGMA table_info(projects)").fetchall()}
    eng.dispose()
    assert {"priority", "schedule_id"}.issubset(tcols)
    assert {"require_review", "auto_dispatch"}.issubset(pcols)
