"""Tests for W32 spend budgets, burn alerts and hard-stop caps."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import pytest
from sqlalchemy import select

from app import models, services, services_event_bus, services_guards, services_alerts
from app.database import SessionLocal
from app.models import utcnow
from app.models_budgets import BudgetPolicy
from app.services_budgets import _budget_create_guard, _budget_pause_check, evaluate_policy
from tests.helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


@pytest.fixture(autouse=True)
def _guard_isolation():
    """Ensure module-registered budget guards stay registered (never reset all)."""
    assert _budget_create_guard in services_guards._TASK_CREATE_GUARDS
    assert _budget_pause_check in services_guards._PROJECT_PAUSE_CHECKS
    yield
    assert _budget_create_guard in services_guards._TASK_CREATE_GUARDS
    assert _budget_pause_check in services_guards._PROJECT_PAUSE_CHECKS


@pytest.fixture()
def listener_capture():
    events: List[Dict[str, Any]] = []

    def listener(event_type: str, payload: Dict[str, Any]) -> None:
        if event_type == "budget.exceeded":
            events.append(payload)

    services_event_bus.register_event_listener(listener)
    try:
        yield events
    finally:
        services_event_bus.unregister_event_listener(listener)


@pytest.fixture()
def fake_post(monkeypatch):
    calls: List[tuple[str, Dict[str, Any]]] = []
    state = {"ok": True, "http_status": 200}

    def fake(url: str, payload: Dict[str, Any], timeout: float = 5.0):
        calls.append((url, payload))
        return services_alerts.WebhookResult(
            ok=state["ok"], http_status=state["http_status"], error=None if state["ok"] else "err"
        )

    monkeypatch.setattr(services_alerts, "post_webhook", fake)
    return calls, state


def _project_policy_body(pid: str, **overrides: Any) -> Dict[str, Any]:
    body: Dict[str, Any] = {
        "name": "Project Cap",
        "scope_type": "project",
        "scope_id": pid,
        "daily_limit_usd": 10.0,
        "action_on_exceed": "pause",
    }
    body.update(overrides)
    return body


def _add_usage(
    *,
    project_id: str | None,
    agent_id: str | None = None,
    cost_usd: float = 0.0,
    tokens_in: int = 0,
    tokens_out: int = 0,
    created_at: datetime | None = None,
) -> None:
    db = SessionLocal()
    try:
        db.add(
            models.UsageEvent(
                project_id=project_id,
                agent_id=agent_id,
                model_provider="openai",
                model_id="gpt-test",
                requests=1,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
                cost_usd=cost_usd,
                created_at=created_at or utcnow(),
            )
        )
        db.commit()
    finally:
        db.close()


def _budget_rows(project_id: str) -> List[BudgetPolicy]:
    db = SessionLocal()
    try:
        return list(
            db.scalars(
                select(BudgetPolicy).where(BudgetPolicy.scope_id == project_id)
            ).all()
        )
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Auth, CRUD, validation and audit


def test_budget_endpoints_require_human_user(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="AuthProj")
    agent = create_agent(client, tok, name="AuthAgent", project_ids=[proj["id"]], scopes=["tasks:read"])
    atok = issue_token(client, admin["token"], agent["id"], {"scopes": ["tasks:read"]})["token"]
    aheaders = auth(atok)

    create_body = _project_policy_body(proj["id"])
    r = client.post("/api/mc/budgets", json=create_body, headers=auth(tok))
    assert r.status_code == 201, r.text
    pid = r.json()["id"]

    assert client.get("/api/mc/budgets").status_code == 401
    assert client.get("/api/mc/budgets", headers=aheaders).status_code == 403
    assert client.post("/api/mc/budgets", json=create_body, headers=aheaders).status_code == 403
    assert client.get("/api/mc/budgets/status", headers=aheaders).status_code == 403
    assert client.post("/api/mc/budgets/check", headers=aheaders).status_code == 403
    assert client.get(f"/api/mc/budgets/{pid}", headers=aheaders).status_code == 403
    assert client.patch(f"/api/mc/budgets/{pid}", json={"enabled": False}, headers=aheaders).status_code == 403
    assert client.delete(f"/api/mc/budgets/{pid}", headers=aheaders).status_code == 403
    assert client.post(f"/api/mc/budgets/{pid}/test-webhook", json={}, headers=aheaders).status_code == 403


def test_budget_crud_validation_and_audit(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="CRUD Project")
    pid = proj["id"]

    # No limits / zero limits -> 422 exact detail
    for limits in ({}, {"daily_limit_usd": 0}, {"daily_limit_usd": 0, "monthly_token_limit": 0}):
        body = {**limits}
        for k in ("daily_limit_usd", "monthly_limit_usd", "daily_token_limit", "monthly_token_limit"):
            body.setdefault(k, None)
        body.update({"name": "Zero", "scope_type": "project", "scope_id": pid})
        r2 = client.post("/api/mc/budgets", json=body, headers=auth(tok))
        assert r2.status_code == 422
        assert r2.json()["detail"] == "At least one positive budget limit is required"

    # Negative limit -> 422, extra field -> 422, bad scope_type -> 422, bad webhook -> 422
    assert client.post("/api/mc/budgets", json=_project_policy_body(pid, daily_limit_usd=-1), headers=auth(tok)).status_code == 422
    assert client.post("/api/mc/budgets", json=_project_policy_body(pid, extra_token="x"), headers=auth(tok)).status_code == 422
    assert client.post("/api/mc/budgets", json=_project_policy_body(pid, scope_type="team"), headers=auth(tok)).status_code == 422
    assert client.post(
        "/api/mc/budgets",
        json=_project_policy_body(pid, alert_webhook_url="http://169.254.169.254/latest/meta-data"),
        headers=auth(tok),
    ).status_code == 422
    assert client.post(
        "/api/mc/budgets",
        json=_project_policy_body(pid, alert_webhook_url="ftp://example.com/hook"),
        headers=auth(tok),
    ).status_code == 422

    # Missing target project -> 404
    r = client.post(
        "/api/mc/budgets",
        json=_project_policy_body("00000000-0000-0000-0000-000000000000"),
        headers=auth(tok),
    )
    assert r.status_code == 404

    # Valid create with secret query in webhook URL
    webhook = "https://hooks.example.com/budget?secret=supersecretvalue123"
    r = client.post(
        "/api/mc/budgets",
        json=_project_policy_body(
            pid, alert_webhook_url=webhook, monthly_limit_usd=100.0, daily_token_limit=50000
        ),
        headers=auth(tok),
    )
    assert r.status_code == 201, r.text
    policy = r.json()
    bid = policy["id"]
    assert policy["scope_name"] == "CRUD Project"
    assert policy["action_on_exceed"] == "pause"
    assert policy["notify_on_exceed"] is True
    assert policy["enabled"] is True
    assert policy["status"]["exceeded"] is False

    # Duplicate scope -> 409 (even if disabled later)
    assert client.post("/api/mc/budgets", json=_project_policy_body(pid), headers=auth(tok)).status_code == 409

    # List + Get
    listed = client.get("/api/mc/budgets", headers=auth(tok)).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == bid
    assert client.get(f"/api/mc/budgets/{bid}", headers=auth(tok)).json()["name"] == "Project Cap"

    # Patch valid + validation failures + extra scope_id forbidden
    r = client.patch(
        f"/api/mc/budgets/{bid}",
        json={"name": "Updated Cap", "action_on_exceed": "review", "alert_webhook_url": None},
        headers=auth(tok),
    )
    assert r.status_code == 200, r.text
    assert r.json()["name"] == "Updated Cap"
    assert r.json()["action_on_exceed"] == "review"
    assert r.json()["alert_webhook_url"] is None

    assert client.patch(f"/api/mc/budgets/{bid}", json={"scope_id": "other"}, headers=auth(tok)).status_code == 422
    assert client.patch(f"/api/mc/budgets/{bid}", json={"daily_limit_usd": None, "monthly_limit_usd": None, "daily_token_limit": None}, headers=auth(tok)).status_code == 422

    # Delete + audit checks
    assert client.delete(f"/api/mc/budgets/{bid}", headers=auth(tok)).json() == {"deleted": True, "id": bid}
    assert client.get(f"/api/mc/budgets/{bid}", headers=auth(tok)).status_code == 404

    db = SessionLocal()
    try:
        audits = list(db.scalars(select(models.AuditEvent).where(models.AuditEvent.target_id == bid)).all())
        actions = {a.action for a in audits}
        assert {"budget.created", "budget.updated", "budget.deleted"} <= actions
        serialized = json.dumps(
            [{"summary": a.summary, "meta": a.event_metadata} for a in audits]
        )
        assert "supersecretvalue123" not in serialized
        assert "hooks.example.com" in serialized
    finally:
        db.close()


def test_agent_scope_and_missing_agent_target(client):
    admin = setup_admin(client)
    tok = admin["token"]
    agent = create_agent(client, tok, name="SoloAgent")
    assert client.post(
        "/api/mc/budgets",
        json={"name": "Agent Cap", "scope_type": "agent", "scope_id": "missing-id", "daily_token_limit": 1000},
        headers=auth(tok),
    ).status_code == 404
    r = client.post(
        "/api/mc/budgets",
        json={"name": "Agent Cap", "scope_type": "agent", "scope_id": agent["id"], "daily_token_limit": 1000},
        headers=auth(tok),
    )
    assert r.status_code == 201
    assert r.json()["scope_name"] == "SoloAgent"


# ---------------------------------------------------------------------------
# Spend math, projections and ratios


def test_evaluate_policy_sums_and_projections(client):
    admin = setup_admin(client)
    tok = admin["token"]
    p1 = create_project(client, tok, name="MathProj")["id"]
    p2 = create_project(client, tok, name="OtherProj")["id"]
    a1 = create_agent(client, tok, name="MathAgent", project_ids=[p1, p2])["id"]

    r = client.post(
        "/api/mc/budgets",
        json={
            "name": "Math Project Budget",
            "scope_type": "project",
            "scope_id": p1,
            "daily_limit_usd": 100.0,
            "monthly_limit_usd": 500.0,
            "daily_token_limit": 10000,
            "monthly_token_limit": 50000,
        },
        headers=auth(tok),
    )
    assert r.status_code == 201
    bid = r.json()["id"]

    now = datetime(2026, 6, 15, 12, 0, tzinfo=timezone.utc)
    # Today: $40 + $10 = $50, tokens 3000 + 2000 = 5000
    _add_usage(project_id=p1, agent_id=a1, cost_usd=40.0, tokens_in=1000, tokens_out=2000, created_at=now - timedelta(hours=2))
    _add_usage(project_id=p1, agent_id=a1, cost_usd=10.0, tokens_in=1000, tokens_out=1000, created_at=now - timedelta(hours=5))
    # Earlier this month (June 2): $20
    _add_usage(project_id=p1, agent_id=a1, cost_usd=20.0, tokens_in=500, tokens_out=500, created_at=datetime(2026, 6, 2, 8, 0, tzinfo=timezone.utc))
    # Previous month (May 31) -> excluded from both windows
    _add_usage(project_id=p1, agent_id=a1, cost_usd=999.0, tokens_in=99999, tokens_out=0, created_at=datetime(2026, 5, 31, 23, 0, tzinfo=timezone.utc))
    # Different project -> excluded from project budget, counted for agent budget
    _add_usage(project_id=p2, agent_id=a1, cost_usd=7.0, tokens_in=400, tokens_out=100, created_at=now - timedelta(hours=1))

    db = SessionLocal()
    try:
        policy = db.get(BudgetPolicy, bid)
        s = evaluate_policy(db, policy, now)
        assert s["daily_used_usd"] == pytest.approx(50.0)
        assert s["monthly_used_usd"] == pytest.approx(70.0)
        assert s["daily_tokens"] == 5000
        assert s["monthly_tokens"] == 6000
        assert s["usage_ratio"] == pytest.approx(0.5)
        assert s["max_ratio"] == pytest.approx(0.5)
        assert s["exceeded"] is False and s["warning"] is False
        # 14.5 days elapsed in a 30-day June: 70 / 14.5 * 30
        assert s["projected_monthly_usd"] == pytest.approx(round(70.0 / 14.5 * 30, 6))
        assert s["daily_burn_rate_usd_per_hour"] == pytest.approx(round(50.0 / 12.0, 6))
        assert s["projected_exhaust_hours"] == pytest.approx(round(min(24.0, 50.0 / (50.0 / 12.0)), 4))

        # Agent-scoped evaluation counts only that agent's usage across projects
        ag_policy = BudgetPolicy(
            name="AgentOnly", scope_type="agent", scope_id=a1, daily_limit_usd=100.0
        )
        ags = evaluate_policy(db, ag_policy, now)
        assert ags["daily_used_usd"] == pytest.approx(57.0)
        assert ags["scope_name"] == "MathAgent"
    finally:
        db.close()


def test_warning_and_exhaust_cap_thresholds(client):
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="WarnProj")["id"]
    bid = client.post(
        "/api/mc/budgets", json=_project_policy_body(pid, daily_limit_usd=10.0), headers=auth(tok)
    ).json()["id"]

    now = datetime(2026, 6, 15, 12, 0, tzinfo=timezone.utc)
    _add_usage(project_id=pid, cost_usd=8.5, created_at=now - timedelta(hours=1))
    db = SessionLocal()
    try:
        policy = db.get(BudgetPolicy, bid)
        s = evaluate_policy(db, policy, now)
        assert s["warning"] is True and s["exceeded"] is False
        assert s["usage_ratio"] == pytest.approx(0.85)
        # burn rate = 8.5/12 -> remaining 1.5 / (8.5/12) = 2.1176h (<24)
        assert s["projected_exhaust_hours"] is not None and s["projected_exhaust_hours"] < 24

    # Zero spend -> exhaust None
    finally:
        db.close()
    pid2 = create_project(client, tok, name="ZeroBurnProj")["id"]
    bid2 = client.post(
        "/api/mc/budgets", json=_project_policy_body(pid2, daily_limit_usd=10.0), headers=auth(tok)
    ).json()["id"]
    db = SessionLocal()
    try:
        s2 = evaluate_policy(db, db.get(BudgetPolicy, bid2), now)
        assert s2["projected_exhaust_hours"] is None
        # Small burn -> cap at 24
        _add_usage(project_id=pid2, cost_usd=0.12, created_at=now - timedelta(hours=2))
        s3 = evaluate_policy(db, db.get(BudgetPolicy, bid2), now)
        assert s3["projected_exhaust_hours"] == 24.0
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Hard-stop caps: task create, claim, auto-dispatch


def test_project_pause_budget_blocks_create_claim_and_dispatch(client):
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="PausedBudgetProj")["id"]
    agent, _unused = None, None
    agent = create_agent(
        client, tok, name="WorkerAgent", role="worker",
        project_ids=[pid], scopes=["tasks:read", "tasks:write"],
    )
    atok = issue_token(client, tok, agent["id"], {"scopes": ["tasks:read", "tasks:write"]})["token"]

    # Create queued task BEFORE cap is exceeded
    existing = create_task(client, tok, pid, title="Existing queued task")

    r = client.post(
        "/api/mc/budgets",
        json=_project_policy_body(pid, daily_limit_usd=5.0, action_on_exceed="pause"),
        headers=auth(tok),
    )
    assert r.status_code == 201

    # Below cap -> claims work; insert spend BEFORE cap test? First verify claim works pre-exceed.
    # Claim pre-exceed would take the task, so create another project to verify guard isolation later.
    _add_usage(project_id=pid, agent_id=agent["id"], cost_usd=6.0, created_at=utcnow())

    # (a) Task creation blocked with 429 structured detail
    res = client.post(
        "/api/mc/tasks", json={"project_id": pid, "title": "Should be blocked"}, headers=auth(tok)
    )
    assert res.status_code == 429, res.text
    assert "budget_exceeded" in res.text

    # Direct service-level guard preserves structured detail dict
    db = SessionLocal()
    try:
        from app.deps import Principal
        principal = Principal(kind="user", id="u-admin", display_name="Admin", role="admin")
        with pytest.raises(Exception) as ei:
            services.create_task_record(db, principal, project_id=pid, title="Direct block")
        exc = ei.value
        assert getattr(exc, "status_code", None) == 429
        assert exc.detail["code"] == "budget_exceeded"
        assert exc.detail["scope_type"] == "project"
        db.rollback()
    finally:
        db.close()

    # (b) Claim blocked (is_project_paused)
    claim = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(atok))
    assert claim.status_code == 404, claim.text

    # (c) Auto-dispatch skips paused project
    # Make agent online so dispatch would otherwise match it
    db = SessionLocal()
    try:
        arow = db.get(models.Agent, agent["id"])
        arow.status = "online"
        arow.last_seen_at = utcnow()
        db.commit()
    finally:
        db.close()
    disp = client.post("/api/mc/dispatch/run", json={"project_id": pid}, headers=auth(tok))
    assert disp.status_code == 200, disp.text
    assert disp.json()["count"] == 0

    # Raising limit re-enables creation & claims
    bid = r.json()["id"]
    assert client.patch(f"/api/mc/budgets/{bid}", json={"daily_limit_usd": 50.0}, headers=auth(tok)).status_code == 200
    t_after = client.post("/api/mc/tasks", json={"project_id": pid, "title": "Allowed now"}, headers=auth(tok))
    assert t_after.status_code == 201, t_after.text
    assert client.get(f"/api/mc/tasks/{existing['id']}", headers=auth(tok)).json()["status"] == "queued"


def test_review_budget_holds_new_tasks_in_review(client):
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="ReviewBudgetProj")["id"]
    r = client.post(
        "/api/mc/budgets",
        json=_project_policy_body(pid, monthly_token_limit=1000, action_on_exceed="review"),
        headers=auth(tok),
    )
    assert r.status_code == 201
    _add_usage(project_id=pid, cost_usd=0.01, tokens_in=800, tokens_out=500, created_at=utcnow())

    res = client.post(
        "/api/mc/tasks",
        json={"project_id": pid, "title": "Held for review", "status": "in_progress"},
        headers=auth(tok),
    )
    assert res.status_code == 201, res.text
    assert res.json()["status"] == "review"


def test_agent_pause_budget_blocks_targeted_tasks_and_disabled_ignored(client):
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="AgentScopeProj")["id"]
    a1 = create_agent(client, tok, name="CostlyAgent", project_ids=[pid])["id"]
    a2 = create_agent(client, tok, name="OtherAgent", project_ids=[pid])["id"]

    r = client.post(
        "/api/mc/budgets",
        json={
            "name": "Agent daily cap",
            "scope_type": "agent",
            "scope_id": a1,
            "daily_limit_usd": 2.0,
            "action_on_exceed": "pause",
        },
        headers=auth(tok),
    )
    assert r.status_code == 201
    bid = r.json()["id"]
    _add_usage(project_id=pid, agent_id=a1, cost_usd=3.0, created_at=utcnow())

    # Targeted task creation blocked
    res = client.post(
        "/api/mc/tasks",
        json={"project_id": pid, "title": "For costly agent", "assignee_agent_id": a1},
        headers=auth(tok),
    )
    assert res.status_code == 429 and "budget_exceeded" in res.text and "agent" in res.text

    # Unassigned or other-agent tasks in same project still allowed (project budget not breached)
    ok_unassigned = client.post("/api/mc/tasks", json={"project_id": pid, "title": "Unassigned ok"}, headers=auth(tok))
    assert ok_unassigned.status_code == 201
    ok_other = client.post(
        "/api/mc/tasks",
        json={"project_id": pid, "title": "Other agent ok", "assignee_agent_id": a2},
        headers=auth(tok),
    )
    assert ok_other.status_code == 201

    # Disabling policy stops enforcement immediately
    assert client.patch(f"/api/mc/budgets/{bid}", json={"enabled": False}, headers=auth(tok)).status_code == 200
    unblocked = client.post(
        "/api/mc/tasks",
        json={"project_id": pid, "title": "Unblocked after disable", "assignee_agent_id": a1},
        headers=auth(tok),
    )
    assert unblocked.status_code == 201


# ---------------------------------------------------------------------------
# Status, series, check, alerts, cooldown and webhooks


def test_status_series_and_14_day_window(client):
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="StatusProj")["id"]
    client.post("/api/mc/budgets", json=_project_policy_body(pid, daily_limit_usd=100.0), headers=auth(tok))
    disabled = client.post(
        "/api/mc/budgets", json={"name": "Disabled", "scope_type": "project", "scope_id": create_project(client, tok, name="DisProj")["id"], "daily_limit_usd": 10, "enabled": False},
        headers=auth(tok),
    ).json()
    assert disabled["enabled"] is False

    now = utcnow()
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    _add_usage(project_id=pid, cost_usd=1.25, tokens_in=100, tokens_out=50, created_at=day_start + timedelta(minutes=5))
    _add_usage(project_id=pid, cost_usd=2.75, tokens_in=200, tokens_out=50, created_at=day_start - timedelta(hours=3))
    # Older than 14 days -> not in series
    _add_usage(project_id=pid, cost_usd=50.0, created_at=day_start - timedelta(days=20))

    s = client.get("/api/mc/budgets/status", headers=auth(tok))
    assert s.status_code == 200, s.text
    data = s.json()
    assert data["overall"]["active_policies"] == 1
    assert data["overall"]["daily_spent_usd"] == pytest.approx(1.25)
    assert data["overall"]["monthly_spent_usd"] >= 4.0
    assert data["overall"]["daily_tokens"] == 150
    assert len(data["series"]) == 14
    assert data["series"][-1]["date"] == now.date().isoformat()
    assert data["series"][-1]["cost_usd"] == pytest.approx(1.25)
    assert data["series"][-1]["tokens"] == 150
    assert data["series"][-2]["cost_usd"] == pytest.approx(2.75)
    assert sum(1 for row in data["series"] if row["cost_usd"] == 0.0) >= 10
    assert len(data["policies"]) == 1


def test_check_alerts_webhook_eventbus_cooldown_and_audit_privacy(client, listener_capture, fake_post):
    calls, state = fake_post
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="AlertProj")["id"]
    secret_url = "https://alerts.example.com/hook?token=ultrasecret999"
    r = client.post(
        "/api/mc/budgets",
        json=_project_policy_body(
            pid, daily_limit_usd=5.0, alert_webhook_url=secret_url, notify_on_exceed=True
        ),
        headers=auth(tok),
    )
    assert r.status_code == 201

    # Not exceeded yet -> no alerts
    c0 = client.post("/api/mc/budgets/check", headers=auth(tok)).json()
    assert c0 == {"checked": 1, "exceeded": 0, "alerted": 0, "event_deliveries": 0}
    assert calls == [] and listener_capture == []

    # Exceed budget
    _add_usage(project_id=pid, cost_usd=7.5, created_at=utcnow())
    c1 = client.post("/api/mc/budgets/check", headers=auth(tok)).json()
    assert c1["checked"] == 1 and c1["exceeded"] == 1 and c1["alerted"] == 1
    assert c1["event_deliveries"] >= 1  # other module listeners may also subscribe on bus
    assert len(calls) == 1
    assert calls[0][0] == secret_url
    assert calls[0][1]["event"] == "budget.exceeded"
    assert len(listener_capture) == 1
    assert listener_capture[0]["severity"] == "critical"
    assert listener_capture[0]["project_id"] == pid
    assert "ultrasecret999" not in json.dumps(listener_capture[0])

    # Cooldown: immediate re-check does not re-alert
    c2 = client.post("/api/mc/budgets/check", headers=auth(tok)).json()
    assert c2["exceeded"] == 1 and c2["alerted"] == 0 and c2["event_deliveries"] == 0
    assert len(calls) == 1

    # Cooldown expires after 1h (simulate via direct DB timestamp backdate)
    db = SessionLocal()
    try:
        rows = list(db.scalars(select(BudgetPolicy)).all())
        rows[0].last_alerted_at = utcnow() - timedelta(hours=2)
        db.commit()
        audits = list(
            db.scalars(select(models.AuditEvent).where(models.AuditEvent.action == "budget.exceeded")).all()
        )
        assert len(audits) == 1
        meta_str = json.dumps(audits[0].event_metadata) + audits[0].summary
        assert "ultrasecret999" not in meta_str
        assert audits[0].event_metadata["webhook_host"] == "alerts.example.com"
    finally:
        db.close()

    # Status endpoint also triggers cooldown-respecting alert
    s = client.get("/api/mc/budgets/status", headers=auth(tok))
    assert s.status_code == 200
    assert s.json()["overall"]["exceeded_policies"] == 1
    assert len(calls) == 2
    assert len(listener_capture) == 2


def test_test_webhook_dry_run_and_live_and_no_override(client, fake_post):
    calls, state = fake_post
    admin = setup_admin(client)
    tok = admin["token"]
    pid = create_project(client, tok, name="HookTestProj")["id"]

    no_hook = client.post(
        "/api/mc/budgets", json=_project_policy_body(pid), headers=auth(tok)
    ).json()
    r_nohook = client.post(
        f"/api/mc/budgets/{no_hook['id']}/test-webhook", headers=auth(tok)
    ).json()
    assert r_nohook["dry_run"] is True and r_nohook["would_send"] is False
    assert "No alert webhook" in r_nohook["message"]

    pid2 = create_project(client, tok, name="HookTestProj2")["id"]
    hook_policy = client.post(
        "/api/mc/budgets",
        json=_project_policy_body(pid2, alert_webhook_url="https://webhooks.example.com/budget-secret?key=abc"),
        headers=auth(tok),
    ).json()

    # Never accept URL override in body
    assert client.post(
        f"/api/mc/budgets/{hook_policy['id']}/test-webhook",
        json={"dry_run": True, "url": "https://evil.example.com"},
        headers=auth(tok),
    ).status_code == 422

    # Default body omitted -> dry_run True, NO network call
    r1 = client.post(f"/api/mc/budgets/{hook_policy['id']}/test-webhook", headers=auth(tok))
    assert r1.status_code == 200
    body = r1.json()
    assert body["dry_run"] is True and body["would_send"] is True
    assert body["url_host"] == "webhooks.example.com"
    assert body["payload"]["event"] == "budget.exceeded"
    assert calls == []

    # Live delivery maps WebhookResult.http_status -> status_code
    r2 = client.post(
        f"/api/mc/budgets/{hook_policy['id']}/test-webhook",
        json={"dry_run": False},
        headers=auth(tok),
    )
    assert r2.status_code == 200
    assert r2.json() == {"dry_run": False, "ok": True, "status_code": 200}
    assert len(calls) == 1

    state["ok"] = False
    state["http_status"] = 503
    r3 = client.post(
        f"/api/mc/budgets/{hook_policy['id']}/test-webhook",
        json={"dry_run": False},
        headers=auth(tok),
    )
    assert r3.json() == {"dry_run": False, "ok": False, "status_code": 503}
