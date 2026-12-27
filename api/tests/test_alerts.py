"""Tests for Tier 2.6 alert rules, dry-run, webhook delivery and cooldown."""

from __future__ import annotations

import json
import socket
import threading
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple

import pytest
from sqlalchemy import select

from app import events, models
from app.database import SessionLocal
from app.models import utcnow
from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    issue_token,
    login,
    setup_admin,
)

CONDITION_KEYS = {
    "agent_offline_count",
    "stale_agent_count",
    "directive_pending_count",
    "directive_oldest_wait_minutes",
    "task_stuck_count",
    "approval_pending_count",
    "approval_oldest_wait_hours",
    "unassigned_queued_tasks",
}


@pytest.fixture()
def capture_server():
    received: List[Tuple[str, Dict[str, Any]]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):  # noqa: N802
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            received.append((self.path, body))
            status = 500 if self.path.startswith("/fail") else 200
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')

        def log_message(self, format, *args):  # silence test server logging
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", received
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _admin_token(client) -> str:
    setup_admin(client)
    return login(client)["token"]


def _create_rule(client, token: str, **overrides) -> Dict[str, Any]:
    payload = {
        "name": "Unassigned queue watch",
        "condition": "unassigned_queued_tasks",
        "operator": "gte",
        "threshold": 1,
        **overrides,
    }
    response = client.post("/api/mc/alerts/rules", json=payload, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def _closed_local_url() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    return f"http://127.0.0.1:{port}/hook"


def test_conditions_registry_exposes_allowlisted_descriptors(client):
    token = _admin_token(client)
    response = client.get("/api/mc/alerts/conditions", headers=auth(token))
    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 8
    keys = {item["key"] for item in data["items"]}
    assert keys == CONDITION_KEYS
    for item in data["items"]:
        assert set(
            ("key", "label", "unit", "default_operator", "default_threshold", "needs_agent", "fields_help")
        ).issubset(item.keys())
        assert isinstance(item["needs_agent"], bool)
        assert item["default_operator"] in {"gt", "gte", "lt", "lte", "eq"}


@pytest.mark.parametrize(
    "overrides",
    [
        {"condition": "drop_all_tables"},
        {"operator": "contains"},
        {"threshold": "nan"},
        {"threshold": "inf"},
        {"cooldown_minutes": -1},
        {"cooldown_minutes": 10081},
        {"name": "   "},
        {"name": ""},
        {"webhook_url": "file:///etc/passwd"},
        {"webhook_url": "gopher://127.0.0.1/"},
        {"webhook_url": "ftp://example.com/hook"},
        {"webhook_url": "http://169.254.169.254/latest/meta-data"},
        {"webhook_url": "http://169.254.200.1/"},
        {"webhook_url": "http://metadata.google.internal/computeMetadata/v1/"},
        {"webhook_url": "http://METADATA.GOOGLE.INTERNAL./"},
        {"webhook_url": "http://user:pass@example.com/hook"},
        {"webhook_url": "https://example.com/hook#fragment"},
        {"webhook_url": "not-a-url"},
    ],
)
def test_create_rule_rejects_invalid_fields_without_side_effects(client, overrides):
    token = _admin_token(client)
    response = client.post(
        "/api/mc/alerts/rules",
        json={"name": "Bad rule", "condition": "agent_offline_count", **overrides},
        headers=auth(token),
    )
    assert response.status_code == 422, response.text
    listing = client.get("/api/mc/alerts/rules", headers=auth(token)).json()
    assert listing["total"] == 0


@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_nonfinite_json_literals_rejected_with_422(client, literal):
    token = _admin_token(client)
    raw = '{"name": "Nonfinite", "condition": "agent_offline_count", "threshold": ' + literal + "}"
    response = client.post(
        "/api/mc/alerts/rules",
        content=raw,
        headers={**auth(token), "Content-Type": "application/json"},
    )
    assert response.status_code == 422, response.text
    assert client.get("/api/mc/alerts/rules", headers=auth(token)).json()["total"] == 0


def test_create_rule_rejects_missing_target_agent_and_allows_lan_and_local_webhooks(client):
    token = _admin_token(client)
    missing = client.post(
        "/api/mc/alerts/rules",
        json={"name": "X", "condition": "agent_offline_count", "target_agent_id": "missing-agent"},
        headers=auth(token),
    )
    assert missing.status_code == 404

    local = _create_rule(client, token, webhook_url="http://127.0.0.1:9999/hook?token=supersecret")
    assert local["webhook_url"].endswith("supersecret")
    lan = _create_rule(client, token, name="LAN n8n", webhook_url="http://192.168.1.50:5678/webhook/alert")
    assert lan["operator"] == "gte"
    assert lan["cooldown_minutes"] == 60
    assert lan["enabled"] is True


def test_defaults_come_from_condition_registry(client):
    token = _admin_token(client)
    # operator/threshold omitted entirely -> registry defaults
    rule2 = client.post(
        "/api/mc/alerts/rules",
        json={"name": "Wait", "condition": "directive_oldest_wait_minutes"},
        headers=auth(token),
    )
    assert rule2.status_code == 201
    assert rule2.json()["operator"] == "gt"
    assert rule2.json()["threshold"] == 15.0


def test_all_endpoints_require_authentication(client):
    unauth_calls = [
        client.get("/api/mc/alerts/conditions"),
        client.get("/api/mc/alerts/rules"),
        client.post("/api/mc/alerts/rules", json={}),
        client.get("/api/mc/alerts/rules/abc"),
        client.patch("/api/mc/alerts/rules/abc", json={"enabled": False}),
        client.delete("/api/mc/alerts/rules/abc"),
        client.post("/api/mc/alerts/dry-run", json={"condition": "agent_offline_count"}),
        client.post("/api/mc/alerts/rules/abc/dry-run"),
        client.post("/api/mc/alerts/evaluate"),
        client.post("/api/mc/alerts/rules/abc/test-webhook"),
        client.get("/api/mc/alerts/deliveries"),
    ]
    assert [response.status_code for response in unauth_calls] == [401] * len(unauth_calls)


def test_permission_boundaries_member_and_agent_tokens(client):
    admin_token = _admin_token(client)
    member_token = create_member(client)["token"]
    rule = _create_rule(client, admin_token)

    # Member can read, dry-run inline and saved, and read deliveries.
    assert client.get("/api/mc/alerts/conditions", headers=auth(member_token)).status_code == 200
    assert client.get("/api/mc/alerts/rules", headers=auth(member_token)).status_code == 200
    assert client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(member_token)).status_code == 200
    assert client.get("/api/mc/alerts/deliveries", headers=auth(member_token)).status_code == 200
    assert (
        client.post(
            "/api/mc/alerts/dry-run",
            json={"condition": rule["condition"], "threshold": 1},
            headers=auth(member_token),
        ).status_code
        == 200
    )
    assert client.post(f"/api/mc/alerts/rules/{rule['id']}/dry-run", headers=auth(member_token)).status_code == 200

    # Member cannot create, patch, delete, evaluate or send test webhooks.
    forbidden = [
        client.post(
            "/api/mc/alerts/rules",
            json={"name": "M", "condition": "agent_offline_count"},
            headers=auth(member_token),
        ),
        client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"enabled": False}, headers=auth(member_token)),
        client.delete(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(member_token)),
        client.post("/api/mc/alerts/evaluate", json={}, headers=auth(member_token)),
        client.post(f"/api/mc/alerts/rules/{rule['id']}/test-webhook", headers=auth(member_token)),
    ]
    assert [response.status_code for response in forbidden] == [403] * 5
    assert client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(admin_token)).json()["enabled"] is True

    # Agent bearer token is rejected (401/403) on alert endpoints.
    agent = create_agent(client, admin_token, name="AgentTokenBot")
    agent_token = issue_token(client, admin_token, agent["id"])["token"]
    agent_calls = [
        client.get("/api/mc/alerts/rules", headers=auth(agent_token)),
        client.get("/api/mc/alerts/deliveries", headers=auth(agent_token)),
        client.post(
            "/api/mc/alerts/dry-run",
            json={"condition": "agent_offline_count"},
            headers=auth(agent_token),
        ),
        client.post("/api/mc/alerts/evaluate", headers=auth(agent_token)),
        client.post(
            "/api/mc/alerts/rules",
            json={"name": "A", "condition": "agent_offline_count"},
            headers=auth(agent_token),
        ),
    ]
    assert all(r.status_code in (401, 403) for r in agent_calls)


def test_crud_patch_toggle_get_404_and_cascade_delete(client):
    token = _admin_token(client)
    rule = _create_rule(client, token)
    assert client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(token)).status_code == 200
    missing = client.get("/api/mc/alerts/rules/does-not-exist", headers=auth(token))
    assert missing.status_code == 404

    updated = client.patch(
        f"/api/mc/alerts/rules/{rule['id']}",
        json={"name": "  Renamed alert  ", "threshold": 3.5, "enabled": False},
        headers=auth(token),
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Renamed alert"
    assert updated.json()["threshold"] == 3.5
    assert updated.json()["enabled"] is False

    assert client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"webhook_url": "gopher://x"}, headers=auth(token)).status_code == 422
    assert client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"condition": "bogus"}, headers=auth(token)).status_code == 422
    assert client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"target_agent_id": "nope"}, headers=auth(token)).status_code == 404

    # Clear target_agent_id explicitly with None
    agent = create_agent(client, token, name="TargetBot")
    patched_agent = client.patch(
        f"/api/mc/alerts/rules/{rule['id']}", json={"target_agent_id": agent["id"]}, headers=auth(token)
    ).json()
    assert patched_agent["target_agent_id"] == agent["id"]
    cleared = client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"target_agent_id": None}, headers=auth(token)).json()
    assert cleared["target_agent_id"] is None

    # Deliveries exist (log-only rule with zero cooldown), then cascade on delete.
    fired = client.post("/api/mc/alerts/evaluate", json={}, headers=auth(token))
    assert fired.status_code == 200  # disabled -> skipped by default evaluate
    assert fired.json()["evaluated"] == 0
    client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"enabled": True, "cooldown_minutes": 0, "threshold": 1}, headers=auth(token))
    # unassigned count currently 0 so no fire -> make a task
    project = create_project(client, token)
    create_task(client, token, project["id"])
    client.post("/api/mc/alerts/evaluate", json={}, headers=auth(token))
    deliveries = client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()
    assert deliveries["total"] >= 1

    deleted = client.delete(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(token))
    assert deleted.status_code == 204
    assert client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(token)).status_code == 404
    assert client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()["total"] == 0


def test_inline_and_saved_dry_run_never_send_or_write_deliveries(client, monkeypatch):
    token = _admin_token(client)
    project = create_project(client, token)
    task = create_task(client, token, project["id"], title="Unassigned cleanup")
    rule = _create_rule(client, token, webhook_url="http://127.0.0.1:9/should-not-be-called")

    calls: List[Any] = []
    import httpx

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: calls.append((a, kw)))

    before_total = client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()["total"]
    dry = client.post(
        "/api/mc/alerts/dry-run",
        json={"condition": "unassigned_queued_tasks", "operator": "gte", "threshold": 1},
        headers=auth(token),
    )
    assert dry.status_code == 200, dry.text
    body = dry.json()
    assert body["matched"] is True
    assert body["observed_value"] == 1.0
    assert body["threshold"] == 1.0
    assert body["operator"] == "gte"
    assert body["matched_count"] == 1
    assert any(item["id"] == task["id"] for item in body["items"])
    assert "1" in body["explanation"] and "would fire" in body["explanation"]
    assert body["would_deliver_webhook"] is False

    saved_dry = client.post(f"/api/mc/alerts/rules/{rule['id']}/dry-run", headers=auth(token))
    assert saved_dry.status_code == 200
    assert saved_dry.json()["matched"] is True
    assert saved_dry.json()["would_deliver_webhook"] is False

    non_match = client.post(
        "/api/mc/alerts/dry-run",
        json={"condition": "unassigned_queued_tasks", "operator": "gt", "threshold": 50},
        headers=auth(token),
    ).json()
    assert non_match["matched"] is False
    assert "not fire" in non_match["explanation"]
    assert calls == []
    after_total = client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()["total"]
    assert after_total == before_total

    # Invalid inline dry-run inputs rejected with 422.
    assert client.post("/api/mc/alerts/dry-run", json={"condition": "nope"}, headers=auth(token)).status_code == 422
    assert (
        client.post(
            "/api/mc/alerts/dry-run",
            content='{"condition": "agent_offline_count", "threshold": NaN}',
            headers={**auth(token), "Content-Type": "application/json"},
        ).status_code
        == 422
    )


def test_dry_run_conditions_cover_liveness_stale_directives_stuck_tasks_and_approvals(client):
    token = _admin_token(client)
    db = SessionLocal()
    try:
        offline_agent = models.Agent(name="NeverConnectedBot", status="never_connected")
        disabled_agent = models.Agent(name="DisabledBot", status="disabled")
        stale_agent = models.Agent(
            name="StaleBot", status="stale", last_seen_at=utcnow() - timedelta(minutes=10)
        )
        db.add_all([offline_agent, disabled_agent, stale_agent])
        db.flush()
        directive = models.Directive(
            agent_id=stale_agent.id, body="Secret directive body", status="pending", created_at=utcnow() - timedelta(minutes=25)
        )
        db.add(directive)
        db.flush()
        project = models.Project(name="P", slug="p-test-alerts", status="active")
        db.add(project)
        db.flush()
        stuck_task = models.Task(
            project_id=project.id,
            title="Stuck task",
            status="in_progress",
            updated_at=utcnow() - timedelta(hours=4),
        )
        approval = models.Approval(
            title="Deploy approval",
            status="pending",
            requested_by="tester",
            created_at=utcnow() - timedelta(hours=3),
        )
        db.add_all([stuck_task, approval])
        db.commit()
        stale_id = stale_agent.id
        offline_id = offline_agent.id
    finally:
        db.close()

    def dry(condition: str, operator: str, threshold: float, **extra):
        r = client.post(
            "/api/mc/alerts/dry-run",
            json={"condition": condition, "operator": operator, "threshold": threshold, **extra},
            headers=auth(token),
        )
        assert r.status_code == 200, r.text
        return r.json()

    # Only NeverConnectedBot is offline/never_connected; DisabledBot is excluded.
    offline = dry("agent_offline_count", "gte", 1)
    assert offline["observed_value"] == 1.0
    assert [i["id"] for i in offline["items"]] == [offline_id]

    targeted_stale = dry("stale_agent_count", "gte", 1, target_agent_id=stale_id)
    assert targeted_stale["observed_value"] == 1.0
    assert targeted_stale["items"][0]["id"] == stale_id
    assert "Secret directive body" not in json.dumps(targeted_stale)

    pending = dry("directive_pending_count", "gte", 1)
    assert pending["observed_value"] == 1.0
    assert "Secret directive body" not in json.dumps(pending)

    wait = dry("directive_oldest_wait_minutes", "gt", 15)
    assert wait["observed_value"] >= 24.0

    # threshold is purely the stuck-count comparison (fixed 2h idle cutoff).
    stuck = dry("task_stuck_count", "gte", 1)
    assert stuck["observed_value"] == 1.0 and stuck["matched"] is True
    assert stuck["items"][0]["label"] == "Stuck task"
    not_stuck = dry("task_stuck_count", "gt", 5)
    assert not_stuck["observed_value"] == 1.0 and not_stuck["matched"] is False

    approvals = dry("approval_pending_count", "gte", 1)
    assert approvals["observed_value"] == 1.0
    approval_hours = dry("approval_oldest_wait_hours", "gt", 2)
    assert approval_hours["observed_value"] >= 2.9


def test_evaluate_webhook_delivery_payload_sse_and_cooldown(client, capture_server):
    base_url, received = capture_server
    token = _admin_token(client)
    project = create_project(client, token)
    create_task(client, token, project["id"], title="Queued secret-free task")
    webhook_url = f"{base_url}/hook?token=webhooksecret123"
    rule = _create_rule(client, token, webhook_url=webhook_url, cooldown_minutes=60)

    sub = events.subscribe("operator")
    try:
        first = client.post("/api/mc/alerts/evaluate", json={}, headers=auth(token))
        assert first.status_code == 200, first.text
        data = first.json()
        assert data["evaluated"] == 1
        assert data["fired"] == 1
        assert data["delivered"] == 1
        assert data["suppressed"] == 0
        assert data["failed"] == 0
        assert data["results"][0]["delivery_status"] == "sent"

        assert len(received) == 1
        path, payload = received[0]
        assert path.startswith("/hook")
        assert payload["type"] == "alert.fired"
        assert payload["rule_id"] == rule["id"]
        assert payload["rule_name"] == rule["name"]
        assert payload["condition"] == "unassigned_queued_tasks"
        assert payload["matched_count"] == 1
        assert payload["observed_value"] == 1.0
        assert "timestamp" in payload and payload["summary"]
        assert "webhooksecret123" not in json.dumps(payload)
        assert "description" not in json.dumps(payload)

        # SSE alert.fired published without webhook URL or secrets.
        sse_msg = sub.queue.get(timeout=2)
        assert sse_msg["type"] == "alert.fired"
        assert "webhooksecret123" not in json.dumps(sse_msg)

        refreshed = client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(token)).json()
        assert refreshed["last_triggered_at"] is not None
        log = client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()
        assert log["total"] == 1
        assert log["items"][0]["status"] == "sent"
        assert log["items"][0]["http_status"] == 200
        assert log["items"][0]["dry_run"] is False

        # Second evaluation within cooldown -> 0 new POSTs, suppressed logged, last_triggered_at unchanged.
        second = client.post("/api/mc/alerts/evaluate", json={}, headers=auth(token)).json()
        assert second["suppressed"] == 1
        assert second["delivered"] == 0
        assert len(received) == 1
        assert client.get(f"/api/mc/alerts/rules/{rule['id']}", headers=auth(token)).json()[
            "last_triggered_at"
        ] == refreshed["last_triggered_at"]
        statuses = [d["status"] for d in client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()["items"]]
        assert "suppressed_cooldown" in statuses
    finally:
        events.unsubscribe(sub)

    # cooldown_minutes=0 fires again immediately.
    client.patch(f"/api/mc/alerts/rules/{rule['id']}", json={"cooldown_minutes": 0}, headers=auth(token))
    third = client.post("/api/mc/alerts/evaluate", json={"rule_ids": [rule["id"]]}, headers=auth(token)).json()
    assert third["fired"] == 1 and third["delivered"] == 1
    assert len(received) == 2


def test_evaluate_log_only_failed_webhook_and_test_webhook(client, capture_server):
    base_url, received = capture_server
    token = _admin_token(client)
    project = create_project(client, token)
    create_task(client, token, project["id"])

    # Log-only rule (no webhook URL): records 'logged' delivery, fires, cooldown applies.
    log_only = _create_rule(client, token, name="Log only", webhook_url="", cooldown_minutes=60)
    log_result = client.post("/api/mc/alerts/evaluate", json={"rule_ids": [log_only["id"]]}, headers=auth(token)).json()
    assert log_result["fired"] == 1 and log_result["delivered"] == 1
    assert log_result["results"][0]["delivery_status"] == "logged"
    assert received == []

    # No webhook URL on test-webhook -> 400.
    assert client.post(f"/api/mc/alerts/rules/{log_only['id']}/test-webhook", headers=auth(token)).status_code == 400
    assert client.post("/api/mc/alerts/rules/missing/test-webhook", headers=auth(token)).status_code == 404

    # Test webhook to capture server sends type alert.test without touching cooldown.
    test_rule = _create_rule(
        client, token, name="Testable", webhook_url=f"{base_url}/hook", cooldown_minutes=999, enabled=False
    )
    before_last = client.get(f"/api/mc/alerts/rules/{test_rule['id']}", headers=auth(token)).json()["last_triggered_at"]
    tw = client.post(f"/api/mc/alerts/rules/{test_rule['id']}/test-webhook", headers=auth(token))
    assert tw.status_code == 200, tw.text
    assert tw.json()["ok"] is True and tw.json()["http_status"] == 200
    assert received[-1][1]["type"] == "alert.test"
    assert client.get(f"/api/mc/alerts/rules/{test_rule['id']}", headers=auth(token)).json()["last_triggered_at"] == before_last

    # Non-2xx response from receiver -> failed delivery, not 500.
    fail_url_rule = _create_rule(
        client, token, name="Receiver 500", webhook_url=f"{base_url}/fail", cooldown_minutes=0, threshold=0
    )
    r500 = client.post("/api/mc/alerts/evaluate", json={"rule_ids": [fail_url_rule["id"]]}, headers=auth(token))
    assert r500.status_code == 200
    assert r500.json()["failed"] == 1 and r500.json()["delivered"] == 0
    failed_rows = [d for d in client.get(f"/api/mc/alerts/deliveries?rule_id={fail_url_rule['id']}", headers=auth(token)).json()["items"] if not d["summary"].startswith("Test webhook")]
    assert failed_rows and failed_rows[0]["status"] == "failed"
    assert failed_rows[0]["http_status"] == 500
    # last_triggered_at still updated on webhook failure to prevent retry storms.
    assert client.get(f"/api/mc/alerts/rules/{fail_url_rule['id']}", headers=auth(token)).json()["last_triggered_at"] is not None

    # Connection refused on closed local port -> failed delivery, error class only (no URL query secret leaked).
    closed = _create_rule(
        client, token, name="Closed port", webhook_url=_closed_local_url() + "?token=leakme", cooldown_minutes=0, threshold=0
    )
    rclosed = client.post("/api/mc/alerts/evaluate", json={"rule_ids": [closed["id"]]}, headers=auth(token))
    assert rclosed.status_code == 200, rclosed.text
    assert rclosed.json()["failed"] == 1
    closed_rows = client.get(f"/api/mc/alerts/deliveries?rule_id={closed['id']}", headers=auth(token)).json()["items"]
    assert closed_rows[0]["status"] == "failed"
    assert closed_rows[0]["error"]
    assert "leakme" not in json.dumps(closed_rows)


def test_deliveries_pagination_filter_and_audit_redaction(client):
    token = _admin_token(client)
    project = create_project(client, token)
    create_task(client, token, project["id"])
    secret_marker = "tok_SUPER_SECRET_QUERY_98765"
    rule_a = _create_rule(client, token, name="Rule A", webhook_url=f"http://127.0.0.1:1/hook?token={secret_marker}", cooldown_minutes=0)
    rule_b = _create_rule(client, token, name="Rule B", threshold=999)
    for _ in range(3):
        client.post("/api/mc/alerts/evaluate", json={"rule_ids": [rule_a["id"]]}, headers=auth(token))
    client.post("/api/mc/alerts/evaluate", json={"rule_ids": [rule_b["id"]]}, headers=auth(token))  # does not match

    all_deliveries = client.get("/api/mc/alerts/deliveries", headers=auth(token)).json()
    assert all_deliveries["total"] == 3
    page = client.get("/api/mc/alerts/deliveries?limit=2&offset=1", headers=auth(token)).json()
    assert page["total"] == 3 and len(page["items"]) == 2
    filtered = client.get(f"/api/mc/alerts/deliveries?rule_id={rule_b['id']}", headers=auth(token)).json()
    assert filtered["total"] == 0 and filtered["items"] == []
    assert client.get("/api/mc/alerts/deliveries?limit=0", headers=auth(token)).status_code == 422

    # Enabled filter on rule list
    enabled_only = client.get("/api/mc/alerts/rules?enabled=true", headers=auth(token)).json()
    assert enabled_only["total"] == 2
    disabled_only = client.get("/api/mc/alerts/rules?enabled=false", headers=auth(token)).json()
    assert disabled_only["total"] == 0

    client.patch(f"/api/mc/alerts/rules/{rule_a['id']}", json={"name": "Rule A renamed"}, headers=auth(token))
    audit = client.get("/api/mc/audit?limit=100", headers=auth(token)).json()["items"]
    actions = {item["action"] for item in audit}
    assert {"alert_rule.created", "alert_rule.updated"} <= actions
    alert_audit = [item for item in audit if item["action"].startswith("alert_rule.")]
    assert alert_audit
    assert secret_marker not in json.dumps(alert_audit)
