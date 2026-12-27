"""Tests for W14 cron schedules, background materialization and standup digest."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, update

from app import models, services_schedules as ss
from app.database import SessionLocal
from app.models_governance import RefusalEvent
from app.models_run_events import TaskRunEvent
from app.models_schedules import Schedule
from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


# ---------------------------------------------------------------------------
# Pure cron math
# ---------------------------------------------------------------------------


def test_next_cron_run_basic_and_strictly_after():
    after = datetime(2026, 3, 10, 8, 30, 15)
    assert ss.next_cron_run("0 9 * * *", after) == datetime(2026, 3, 10, 9, 0)
    assert ss.next_cron_run("30 8 * * *", after) == datetime(2026, 3, 11, 8, 30)
    assert ss.next_cron_run("* * * * *", datetime(2026, 3, 10, 8, 30)) == datetime(2026, 3, 10, 8, 31)


def test_next_cron_run_ranges_lists_steps_and_dow7():
    after = datetime(2026, 3, 9, 0, 0)  # Monday
    nxt = ss.next_cron_run("*/15 9-10 * * 1,3,5", after)
    assert nxt == datetime(2026, 3, 9, 9, 0)
    assert ss.next_cron_run("10-20/5 * * * *", datetime(2026, 3, 9, 9, 12)) == datetime(2026, 3, 9, 9, 15)
    # Sunday is both 0 and 7; next Sunday after Monday Mar 9 is Mar 15.
    for dow in ("0", "7"):
        nxt = ss.next_cron_run(f"0 12 * * {dow}", after)
        assert (nxt.year, nxt.month, nxt.day, nxt.hour) == (2026, 3, 15, 12)


def test_next_cron_run_dom_dow_or_rule_and_month():
    # Both restricted -> OR semantics (2026-03-08 is Sunday, 2026-03-13 is Friday 13th).
    both = ss.next_cron_run("0 6 13 * 0", datetime(2026, 3, 1, 7, 0))
    assert both == datetime(2026, 3, 8, 6, 0)
    after = datetime(2026, 3, 8, 7, 0)
    dom_hit = ss.next_cron_run("0 6 13 * 0", after)
    assert dom_hit == datetime(2026, 3, 13, 6, 0)
    after_dom = datetime(2026, 3, 13, 7, 0)
    sunday = ss.next_cron_run("0 6 13 * 0", after_dom)
    assert sunday == datetime(2026, 3, 15, 6, 0)
    dom_only = ss.next_cron_run("0 6 13 * *", after_dom)
    assert dom_only == datetime(2026, 4, 13, 6, 0)
    # Leap day within 5 years.
    assert ss.next_cron_run("0 0 29 2 *", datetime(2026, 3, 1)) == datetime(2028, 2, 29, 0, 0)


def test_next_cron_run_timezone_and_aware_after():
    # 09:00 in New York during winter = 14:00 UTC (naive UTC output).
    after = datetime(2026, 1, 5, 13, 0, tzinfo=timezone.utc)
    nxt = ss.next_cron_run("0 9 * * *", after, "America/New_York")
    assert nxt == datetime(2026, 1, 5, 14, 0)
    # Spring-forward nonexistent 02:30 is skipped on 2026-03-08.
    spring = ss.next_cron_run("30 2 * * *", datetime(2026, 3, 8, 0, 0), "America/New_York")
    assert spring == datetime(2026, 3, 9, 6, 30)


@pytest.mark.parametrize(
    "expr",
    ["", "   ", "* * * *", "* * * * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * 32 * *", "* * * 0 *", "* * * 13 *", "* * * * 8", "*/0 * * * *", "*/-1 * * * *", "5-1 * * * *", "a * * * *", "1,,2 * * * *", "*/2/3 * * * *"],
)
def test_next_cron_run_invalid_exprs(expr):
    with pytest.raises(ValueError):
        ss.next_cron_run(expr, datetime(2026, 1, 1, 0, 0))


def test_next_cron_run_invalid_timezone():
    with pytest.raises(ValueError):
        ss.next_cron_run("* * * * *", datetime(2026, 1, 1), "Not/A_Real_Zone")


def test_next_run_for_cron_interval_validation():
    after = datetime(2026, 1, 1, 12, 0)
    assert ss.next_run_for(None, 30, after=after) == after + timedelta(minutes=30)
    assert ss.next_run_for("0 13 * * *", None, after=after) == datetime(2026, 1, 1, 13, 0)
    for interval in (0, -1, 10081, True, 5.5):
        with pytest.raises(ValueError):
            ss.next_run_for(None, interval, after=after)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        ss.next_run_for("* * * * *", 5, after=after)
    with pytest.raises(ValueError):
        ss.next_run_for(None, None, after=after)
    with pytest.raises(ValueError):
        ss.next_run_for("", None, after=after)


# ---------------------------------------------------------------------------
# Endpoints, visibility, materialization
# ---------------------------------------------------------------------------


def test_schedule_crud_preview_run_now_and_tasks(client):
    token = setup_admin(client)["token"]
    pid = create_project(client, token, name="Sched Proj")["id"]
    agent = create_agent(client, token, name="Sched Worker", project_ids=[pid])
    h = auth(token)

    # Preview static route is not captured as schedule_id.
    pr = client.post(
        "/api/mc/schedules/preview",
        json={"cron_expr": "0 */2 * * *", "timezone": "UTC", "count": 4},
        headers=h,
    )
    assert pr.status_code == 200, pr.text
    runs = pr.json()["runs"]
    assert len(runs) == 4 and runs == sorted(runs)

    bad_preview = client.post(
        "/api/mc/schedules/preview", json={"cron_expr": "99 * * * *"}, headers=h
    )
    assert bad_preview.status_code == 422

    # Invalid timing -> 422 before insert.
    bad = client.post(
        "/api/mc/schedules",
        json={"name": "Bad", "project_id": pid, "cron_expr": "bad cron"},
        headers=h,
    )
    assert bad.status_code == 422
    bad_interval = client.post(
        "/api/mc/schedules",
        json={"name": "BadInt", "project_id": pid, "interval_minutes": 0},
        headers=h,
    )
    assert bad_interval.status_code == 422
    neither = client.post(
        "/api/mc/schedules", json={"name": "Neither", "project_id": pid}, headers=h
    )
    assert neither.status_code == 422
    both = client.post(
        "/api/mc/schedules",
        json={"name": "Both", "project_id": pid, "cron_expr": "0 9 * * *", "interval_minutes": 10},
        headers=h,
    )
    assert both.status_code == 422

    create = client.post(
        "/api/mc/schedules",
        json={
            "name": "Daily Report",
            "project_id": pid,
            "prompt": "Summarize metrics",
            "cron_expr": "0 9 * * *",
            "timezone": "UTC",
            "priority": "high",
            "assignee_agent_id": agent["id"],
        },
        headers=h,
    )
    assert create.status_code == 201, create.text
    sched = create.json()
    sid = sched["id"]
    assert sched["next_run_at"] and sched["last_run_at"] is None

    get_one = client.get(f"/api/mc/schedules/{sid}", headers=h)
    assert get_one.status_code == 200
    listed = client.get(f"/api/mc/schedules?project_id={pid}", headers=h)
    assert listed.status_code == 200 and listed.json()["total"] == 1

    # Invalid PATCH does not persist mutation.
    bad_patch = client.patch(f"/api/mc/schedules/{sid}", json={"interval_minutes": 30}, headers=h)
    assert bad_patch.status_code == 422  # existing cron_expr would conflict with interval
    still = client.get(f"/api/mc/schedules/{sid}", headers=h).json()
    assert still["cron_expr"] == "0 9 * * *" and still["interval_minutes"] is None

    # Switch timing cleanly and disable without timing change.
    patch = client.patch(
        f"/api/mc/schedules/{sid}",
        json={"cron_expr": None, "interval_minutes": 45, "enabled": False},
        headers=h,
    )
    assert patch.status_code == 200, patch.text
    assert patch.json()["interval_minutes"] == 45 and patch.json()["enabled"] is False
    toggle = client.patch(f"/api/mc/schedules/{sid}", json={"enabled": True}, headers=h)
    assert toggle.status_code == 200 and toggle.json()["enabled"] is True

    rn = client.post(f"/api/mc/schedules/{sid}/run-now", headers=h)
    assert rn.status_code == 200, rn.text
    body = rn.json()
    task = body["task"]
    assert task["schedule_id"] == sid
    assert task["title"] == "[Scheduled] Daily Report"
    assert task["description"] == "Summarize metrics"
    assert task["priority"] == "high"
    assert task["assignee_agent_id"] == agent["id"]
    assert task["created_by"] == f"schedule:{sid}"
    assert body["schedule"]["last_task_id"] == task["id"]
    assert body["schedule"]["next_run_at"] == patch.json()["next_run_at"]

    tlist = client.get(f"/api/mc/schedules/{sid}/tasks", headers=h)
    assert tlist.status_code == 200 and tlist.json()["total"] == 1
    assert tlist.json()["items"][0]["id"] == task["id"]

    delete = client.delete(f"/api/mc/schedules/{sid}", headers=h)
    assert delete.status_code == 204
    assert client.get(f"/api/mc/schedules/{sid}", headers=h).status_code == 404
    # Tasks created by schedule survive deletion and keep schedule_id.
    assert client.get(f"/api/mc/tasks/{task['id']}", headers=h).status_code == 200


def test_schedule_visibility_and_agent_scopes(client):
    admin_tok = setup_admin(client)["token"]
    h = auth(admin_tok)
    p1 = create_project(client, admin_tok, name="Visible P")["id"]
    p2 = create_project(client, admin_tok, name="Hidden P")["id"]
    ag = create_agent(client, admin_tok, name="Scoped", project_ids=[p1])
    tok_rw = issue_token(
        client, admin_tok, ag["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    tok_ro = issue_token(client, admin_tok, ag["id"], {"scopes": ["tasks:read"]})["token"]

    s1 = client.post(
        "/api/mc/schedules",
        json={"name": "S1", "project_id": p1, "interval_minutes": 30},
        headers=h,
    ).json()
    s2 = client.post(
        "/api/mc/schedules",
        json={"name": "S2", "project_id": p2, "interval_minutes": 30},
        headers=h,
    ).json()

    ah_rw = auth(tok_rw)
    listed = client.get("/api/mc/schedules", headers=ah_rw)
    assert listed.status_code == 200
    assert [s["id"] for s in listed.json()["items"]] == [s1["id"]]
    assert client.get(f"/api/mc/schedules?project_id={p2}", headers=ah_rw).status_code == 404
    assert client.get(f"/api/mc/schedules/{s2['id']}", headers=ah_rw).status_code == 404
    assert client.patch(f"/api/mc/schedules/{s2['id']}", json={"enabled": False}, headers=ah_rw).status_code == 404
    assert client.delete(f"/api/mc/schedules/{s2['id']}", headers=ah_rw).status_code == 404

    # Non-member cannot create on hidden project (404).
    assert client.post(
        "/api/mc/schedules",
        json={"name": "Nope", "project_id": p2, "interval_minutes": 10},
        headers=ah_rw,
    ).status_code == 404

    # Read-only agent token cannot write.
    ah_ro = auth(tok_ro)
    assert client.get(f"/api/mc/schedules/{s1['id']}", headers=ah_ro).status_code == 200
    assert client.post(f"/api/mc/schedules/{s1['id']}/run-now", headers=ah_ro).status_code == 403
    assert client.patch(f"/api/mc/schedules/{s1['id']}", json={"enabled": False}, headers=ah_ro).status_code == 403
    assert client.delete(f"/api/mc/schedules/{s1['id']}", headers=ah_ro).status_code == 403
    assert client.post(
        "/api/mc/schedules",
        json={"name": "RW", "project_id": p1, "interval_minutes": 20},
        headers=ah_rw,
    ).status_code == 201


def test_materialize_clears_stale_or_nonmember_assignee(client):
    admin_tok = setup_admin(client)["token"]
    pid = create_project(client, admin_tok, name="Mat P")["id"]
    ag = create_agent(client, admin_tok, name="Mat A", project_ids=[pid])
    h = auth(admin_tok)
    sid = client.post(
        "/api/mc/schedules",
        json={
            "name": "M" * 200,
            "project_id": pid,
            "interval_minutes": 60,
            "assignee_agent_id": ag["id"],
        },
        headers=h,
    ).json()["id"]

    # Remove agent from project -> materialize should drop assignee.
    upd = client.patch(f"/api/mc/agents/{ag['id']}", json={"project_ids": []}, headers=h)
    assert upd.status_code == 200, upd.text
    rn = client.post(f"/api/mc/schedules/{sid}/run-now", headers=h)
    assert rn.status_code == 200 and rn.json()["task"]["assignee_agent_id"] is None

    # Direct helper with nonexistent agent and no commit requirement.
    db = SessionLocal()
    try:
        row = db.get(Schedule, sid)
        row.name = "M" * 400
        row.assignee_agent_id = "00000000-0000-0000-0000-000000000000"
        task = ss.materialize_schedule_task(db, row)
        assert task.assignee_agent_id is None
        assert len(task.title) <= 300
        assert task.status == "queued"
        db.commit()
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Scheduler tick atomicity and background loop lifecycle
# ---------------------------------------------------------------------------


def test_scheduler_tick_claims_atomically_and_advances_next_run(client):
    admin_tok = setup_admin(client)["token"]
    pid = create_project(client, admin_tok, name="Tick P")["id"]
    sid = client.post(
        "/api/mc/schedules",
        json={"name": "Ticky", "project_id": pid, "interval_minutes": 10},
        headers=auth(admin_tok),
    ).json()["id"]

    now = datetime.now(timezone.utc)
    past = now - timedelta(minutes=5)
    db = SessionLocal()
    try:
        db.execute(update(Schedule).where(Schedule.id == sid).values(next_run_at=past))
        db.commit()
    finally:
        db.close()

    assert ss._scheduler_tick(now=now) == 1
    # Second tick at same instant must NOT double-fire (next_run_at already advanced).
    assert ss._scheduler_tick(now=now) == 0

    db = SessionLocal()
    try:
        row = db.get(Schedule, sid)
        assert row.next_run_at is not None and row.next_run_at > now
        assert row.last_run_at is not None
        tasks = list(db.scalars(select(models.Task).where(models.Task.schedule_id == sid)).all())
        assert len(tasks) == 1
        assert tasks[0].schedule_id == sid
        audits = list(
            db.scalars(select(models.AuditEvent).where(models.AuditEvent.action == "schedule.fired")).all()
        )
        assert len(audits) == 1
    finally:
        db.close()

    # Disabled schedules never fire.
    h = auth(admin_tok)
    client.patch(f"/api/mc/schedules/{sid}", json={"enabled": False}, headers=h)
    db = SessionLocal()
    try:
        db.execute(update(Schedule).where(Schedule.id == sid).values(next_run_at=now - timedelta(minutes=1)))
        db.commit()
    finally:
        db.close()
    assert ss._scheduler_tick(now=now) == 0


def test_background_loop_flags_and_clean_cancellation(monkeypatch):
    monkeypatch.setenv("FMC_SCHEDULER_ENABLED", "false")
    assert ss.start_background_loop(None) is None
    monkeypatch.setenv("FMC_SCHEDULER_ENABLED", "0")
    assert ss.start_background_loop(None) is None

    async def _run():
        monkeypatch.setenv("FMC_SCHEDULER_ENABLED", "true")
        task = ss.start_background_loop(None)
        assert task is not None
        await asyncio.sleep(0)
        ss.stop_background_loop(task)
        ss.stop_background_loop(None)
        # Loop catches CancelledError and returns cleanly.
        result = await task
        assert result is None
        assert not task.cancelled()

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# Standup digest and briefing
# ---------------------------------------------------------------------------


def test_standup_digest_counts_visibility_and_cost(client):
    admin_tok = setup_admin(client)["token"]
    h = auth(admin_tok)
    pid = create_project(client, admin_tok, name="Standup P")["id"]
    ag = create_agent(client, admin_tok, name="Standup Agent", project_ids=[pid])
    atok = issue_token(client, admin_tok, ag["id"], {"scopes": ["tasks:read", "tasks:write"]})["token"]

    done_task = create_task(client, admin_tok, pid, title="Shipped feature")
    client.patch(f"/api/mc/tasks/{done_task['id']}", json={"status": "done", "result": "Released v1"}, headers=h)
    blocked = create_task(client, admin_tok, pid, title="Blocked item")
    client.patch(f"/api/mc/tasks/{blocked['id']}", json={"status": "blocked"}, headers=h)
    create_task(client, admin_tok, pid, title="Running item", status="in_progress")
    create_approval(client, admin_tok, title="Approve release", project_id=pid)

    db = SessionLocal()
    try:
        db.add(
            TaskRunEvent(
                task_id=done_task["id"],
                project_id=pid,
                agent_id=ag["id"],
                event_type="completion",
                tokens_in=1200,
                tokens_out=300,
                cost_usd=0.25,
            )
        )
        db.add(
            RefusalEvent(
                actor_type="agent",
                actor_id=ag["id"],
                agent_id=ag["id"],
                action="bash",
                reason="policy_denied",
            )
        )
        db.get(models.Agent, ag["id"]).last_seen_at = datetime.now(timezone.utc)
        db.commit()
    finally:
        db.close()

    resp = client.get("/api/mc/standup", headers=h)
    assert resp.status_code == 200, resp.text
    d = resp.json()
    assert d["completed"] >= 1
    assert d["blocked"] >= 1 and d["in_progress"] >= 1
    assert d["pending_approvals"] >= 1
    assert d["refusals_24h"] >= 1
    assert d["tokens_in"] == 1200 and d["tokens_out"] == 300
    assert abs(d["cost_usd"] - 0.25) < 1e-6
    assert d["agents_total"] >= 1
    assert d["agents_online"] >= 1  # agent authenticated via token -> last_seen_at set
    assert any(x["task_id"] == done_task["id"] and x["summary"] == "Released v1" for x in d["highlights"])
    assert any(x["task_id"] == blocked["id"] for x in d["blockers"])
    assert set(d["highlights"][0].keys()) == {
        "task_id", "title", "status", "agent_id", "summary", "updated_at",
    }

    # Scoped to project via query param.
    rproj = client.get(f"/api/mc/standup?project_id={pid}", headers=h)
    assert rproj.status_code == 200 and rproj.json()["project_id"] == pid

    # Agent token sees standup without leaking non-visible data; missing scope rejected.
    ra = client.get("/api/mc/standup", headers=auth(atok))
    assert ra.status_code == 200
    ag_readonly = issue_token(client, admin_tok, ag["id"], {"scopes": []})["token"]
    assert client.get("/api/mc/standup", headers=auth(ag_readonly)).status_code == 403


def test_standup_briefing_template_model_and_fallback(client, monkeypatch):
    admin_tok = setup_admin(client)["token"]
    h = auth(admin_tok)
    pid = create_project(client, admin_tok, name="Brief P")["id"]
    create_task(client, admin_tok, pid, title="Completed thing")

    monkeypatch.delenv("FMC_STANDUP_API_KEY", raising=False)
    monkeypatch.delenv("FMC_MODEL_API_KEY", raising=False)
    r0 = client.post("/api/mc/standup/briefing", json={"project_id": pid}, headers=h)
    assert r0.status_code == 200, r0.text
    assert r0.json()["mode"] == "template"
    assert "briefing_markdown" in r0.json() and isinstance(r0.json()["digest"], dict)

    calls = []

    class FakeResp:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": "Team shipped well. One blocker remains. Approvals pending. Cost low."}}]}

    def fake_post(url, json=None, headers=None, timeout=None):
        calls.append((url, json, headers, timeout))
        return FakeResp()

    monkeypatch.setenv("FMC_STANDUP_API_KEY", "sk-secret-test-key-999")
    monkeypatch.setenv("FMC_STANDUP_BASE_URL", "https://example.test/v1/")
    monkeypatch.setattr("httpx.post", fake_post)
    rm = client.post(
        "/api/mc/standup/briefing",
        json={"project_id": pid, "language": "French"},
        headers=h,
    )
    assert rm.status_code == 200
    assert rm.json()["mode"] == "model"
    assert rm.json()["briefing_markdown"].startswith("Team shipped")
    assert len(calls) == 1
    url, body, headers, timeout = calls[0]
    assert url == "https://example.test/v1/chat/completions"
    assert timeout == 25.0
    assert headers["Authorization"] == "Bearer sk-secret-test-key-999"
    assert "sk-secret-test-key-999" not in rm.text

    # Timeout / any exception -> template fallback, never 500, never leaks key.
    def boom(url, **kwargs):
        raise TimeoutError("request timed out for sk-secret-test-key-999")

    monkeypatch.setattr("httpx.post", boom)
    rf = client.post("/api/mc/standup/briefing", json={}, headers=h)
    assert rf.status_code == 200
    assert rf.json()["mode"] == "template"
    assert "sk-secret-test-key-999" not in rf.text
