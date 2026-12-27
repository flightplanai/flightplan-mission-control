"""Tests for overview, audit, usage and settings endpoints."""

from __future__ import annotations

from datetime import timedelta

from app import models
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
    post_message,
    setup_admin,
)


def test_overview_counts_and_recent_audit(client):
    admin = setup_admin(client)
    token = admin["token"]
    admin_id = admin["user"]["id"]

    empty = client.get("/api/mc/overview", headers=auth(token))
    assert empty.status_code == 200
    assert empty.json()["projects"] == 0
    assert empty.json()["agents"] == 0
    assert empty.json()["tasks_open"] == 0
    assert empty.json()["approvals_pending"] == 0
    assert empty.json()["unread_messages"] == 0
    assert isinstance(empty.json()["recent_audit"], list)

    project = create_project(client, token, name="Apollo")
    agent = create_agent(client, token, name="Scout", project_ids=[project["id"]])
    create_task(client, token, project["id"], title="Queued")
    create_task(client, token, project["id"], title="Done", status="done")
    create_task(client, token, project["id"], title="Cancelled", status="cancelled")
    create_approval(client, token, title="Pending")
    create_approval(client, token, title="Decided")
    decided = client.get("/api/mc/approvals?status=pending", headers=auth(token)).json()["items"][0]
    client.post(f"/api/mc/approvals/{decided['id']}/decide", json={"decision": "approve"}, headers=auth(token))

    # A user message does not count as unread; agent messages do.
    post_message(client, token, "user note", project_id=project["id"])
    agent_token = issue_token(client, token, agent["id"], {"scopes": ["messages:write"]})["token"]
    client.post(
        "/api/mc/messages",
        json={"project_id": project["id"], "body": "agent note"},
        headers=auth(agent_token),
    )

    overview = client.get("/api/mc/overview", headers=auth(token)).json()
    assert overview["projects"] == 1
    assert overview["agents"] == 1
    assert overview["tasks_open"] == 1
    assert overview["approvals_pending"] == 1
    assert overview["unread_messages"] == 1
    assert 1 <= len(overview["recent_audit"]) <= 10
    timestamps = [item["created_at"] for item in overview["recent_audit"]]
    assert timestamps == sorted(timestamps, reverse=True)
    actions = [item["action"] for item in overview["recent_audit"]]
    assert "approval.approved" in actions
    assert "message.created" in actions

    audit_all = client.get("/api/mc/audit", headers=auth(token)).json()
    assert audit_all["total"] >= 8
    assert "project.created" in {entry["action"] for entry in audit_all["items"]}
    assert audit_all["items"][0]["id"] == overview["recent_audit"][0]["id"]


def test_audit_filters_pagination_and_shape(client):
    admin = setup_admin(client)
    token = admin["token"]
    admin_id = admin["user"]["id"]
    project = create_project(client, token, name="One")
    create_project(client, token, name="Two")

    all_events = client.get("/api/mc/audit", headers=auth(token)).json()
    assert all_events["total"] >= 3  # setup + 2 projects
    item = all_events["items"][0]
    assert set(item.keys()) == {
        "id",
        "action",
        "actor_type",
        "actor_id",
        "target_type",
        "target_id",
        "summary",
        "metadata",
        "created_at",
    }

    by_action = client.get("/api/mc/audit?action=project.created", headers=auth(token)).json()
    assert by_action["total"] == 2
    assert all(entry["action"] == "project.created" for entry in by_action["items"])
    assert by_action["items"][0]["actor_type"] == "user"
    assert by_action["items"][0]["actor_id"] == admin_id

    by_actor = client.get(f"/api/mc/audit?actor={admin_id}", headers=auth(token)).json()
    assert by_actor["total"] == all_events["total"]

    unknown_actor = client.get("/api/mc/audit?actor=nobody", headers=auth(token)).json()
    assert unknown_actor == {"items": [], "total": 0}

    page = client.get("/api/mc/audit?limit=1&offset=1", headers=auth(token)).json()
    assert page["total"] == all_events["total"]
    assert len(page["items"]) == 1
    assert page["items"][0]["id"] == all_events["items"][1]["id"]

    assert client.get(f"/api/mc/projects/{project['id']}", headers=auth(token)).status_code == 200


def test_usage_events_and_summary(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Metered")
    # Secure agent ingestion requires both membership and tasks:write.
    agent = create_agent(client, token, name="Scout", project_ids=[project["id"]])
    agent_token = issue_token(client, token, agent["id"], {"scopes": ["tasks:write"]})["token"]

    empty = client.get("/api/mc/usage/summary", headers=auth(token))
    assert empty.status_code == 200
    assert empty.json() == {
        "period": "all",
        "requests": 0,
        "tokens_in": 0,
        "tokens_out": 0,
        "cost_usd": 0.0,
        "by_agent": [],
        "by_model": [],
    }

    # Agent reports usage for itself (agent_id is forced to its own id).
    event = client.post(
        "/api/mc/usage/events",
        json={
            "project_id": project["id"],
            "model_provider": "local_models",
            "model_id": "llama-3",
            "requests": 2,
            "tokens_in": 100,
            "tokens_out": 50,
            "cost_usd": 0.25,
        },
        headers=auth(agent_token),
    )
    assert event.status_code == 201
    event_body = event.json()
    assert event_body["agent_id"] == agent["id"]
    assert event_body["requests"] == 2
    assert event_body["cost_usd"] == 0.25

    other_agent = create_agent(client, token, name="Other")
    assert (
        client.post(
            "/api/mc/usage/events", json={"requests": 1, "agent_id": other_agent["id"]}, headers=auth(agent_token)
        ).status_code
        == 403
    )

    user_event = client.post(
        "/api/mc/usage/events",
        json={
            "agent_id": agent["id"],
            "model_provider": "flightplan",
            "model_id": "gpt-x",
            "requests": 1,
            "tokens_in": 200,
            "tokens_out": 100,
            "cost_usd": 0.5,
        },
        headers=auth(token),
    )
    assert user_event.status_code == 201
    assert user_event.json()["agent_id"] == agent["id"]

    summary = client.get("/api/mc/usage/summary", headers=auth(token)).json()
    assert summary["period"] == "all"
    assert summary["requests"] == 3
    assert summary["tokens_in"] == 300
    assert summary["tokens_out"] == 150
    assert summary["cost_usd"] == 0.75
    assert len(summary["by_agent"]) == 1
    by_agent = summary["by_agent"][0]
    assert by_agent["agent_id"] == agent["id"]
    assert by_agent["agent_name"] == "Scout"
    assert by_agent["requests"] == 3
    assert by_agent["cost_usd"] == 0.75
    by_model = {(row["model_provider"], row["model_id"]): row for row in summary["by_model"]}
    assert by_model[("local_models", "llama-3")]["requests"] == 2
    assert by_model[("local_models", "llama-3")]["tokens_in"] == 100
    assert by_model[("flightplan", "gpt-x")]["cost_usd"] == 0.5

    assert client.get("/api/mc/usage/summary?period=30d", headers=auth(token)).json()["requests"] == 3
    bad_period = client.get("/api/mc/usage/summary?period=century", headers=auth(token))
    assert bad_period.status_code == 400

    # Validation / not found cases.
    assert (
        client.post(
            "/api/mc/usage/events", json={"project_id": "missing"}, headers=auth(token)
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/mc/usage/events", json={"agent_id": "missing"}, headers=auth(token)
        ).status_code
        == 404
    )
    assert client.post("/api/mc/usage/events", json={"tokens_in": -1}, headers=auth(token)).status_code == 422


def test_usage_period_excludes_old_events(client):
    token = setup_admin(client)["token"]
    client.post("/api/mc/usage/events", json={"requests": 5, "tokens_in": 10}, headers=auth(token))

    db = SessionLocal()
    try:
        event = db.query(models.UsageEvent).one()
        event.created_at = utcnow() - timedelta(days=60)
        db.commit()
    finally:
        db.close()

    assert client.get("/api/mc/usage/summary?period=24h", headers=auth(token)).json()["requests"] == 0
    assert client.get("/api/mc/usage/summary?period=30d", headers=auth(token)).json()["requests"] == 0
    assert client.get("/api/mc/usage/summary?period=all", headers=auth(token)).json()["requests"] == 5


def test_settings_get_patch_and_role_checks(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    member_token = create_member(client)["token"]

    default = client.get("/api/mc/settings", headers=auth(member_token))
    assert default.status_code == 200
    assert default.json() == {
        "instance_name": "Mission Control",
        "default_model_provider": None,
        "default_model_id": None,
        "timezone": "UTC",
        "features": {},
    }

    patched = client.patch(
        "/api/mc/settings",
        json={
            "instance_name": "Acme Mission Control",
            "default_model_provider": "local_models",
            "default_model_id": "llama-3",
            "timezone": "America/New_York",
            "features": {"mcp": True, "experimental": False},
        },
        headers=auth(admin_token),
    )
    assert patched.status_code == 200
    body = patched.json()
    assert body["instance_name"] == "Acme Mission Control"
    assert body["default_model_provider"] == "local_models"
    assert body["default_model_id"] == "llama-3"
    assert body["timezone"] == "America/New_York"
    assert body["features"] == {"mcp": True, "experimental": False}

    # Features merge rather than replace; explicit null clears a nullable field.
    merged = client.patch(
        "/api/mc/settings",
        json={"features": {"experimental": True}, "timezone": None},
        headers=auth(admin_token),
    ).json()
    assert merged["features"] == {"mcp": True, "experimental": True}
    assert merged["timezone"] is None
    assert merged["instance_name"] == "Acme Mission Control"

    forbidden = client.patch("/api/mc/settings", json={"instance_name": "Hacked"}, headers=auth(member_token))
    assert forbidden.status_code == 403

    bad = client.patch("/api/mc/settings", json={"instance_name": "   "}, headers=auth(admin_token))
    assert bad.status_code == 422

    audit = client.get("/api/mc/audit?action=settings.updated", headers=auth(admin_token)).json()
    assert audit["total"] == 2
    assert audit["items"][0]["target_type"] == "settings"


def test_member_settings_filter_credentials_without_changing_admin_workflow(client):
    admin_token = setup_admin(client)["token"]
    member_token = create_member(client)["token"]
    markers = {
        "client": "member-client-secret-marker-81c4",
        "refresh": "member-refresh-token-marker-29d7",
        "private": "member-private-key-marker-63ae",
    }
    features = {
        "mcp": True,
        "display_name": "Visible to members",
        "clientSecret": markers["client"],
        "nested": {
            "refresh_token": markers["refresh"],
            "safe": "preserved",
            "items": [{"PRIVATE-KEY": markers["private"], "position": 1}],
        },
        "secretary": "A harmless business field",
        "token_count": 12,
        "credentials_enabled": True,
    }

    patched = client.patch(
        "/api/mc/settings",
        json={"instance_name": "Member-safe settings", "features": features},
        headers=auth(admin_token),
    )
    assert patched.status_code == 200
    assert patched.json()["features"] == features

    admin_response = client.get("/api/mc/settings", headers=auth(admin_token))
    assert admin_response.status_code == 200
    assert admin_response.json()["features"] == features

    member_response = client.get("/api/mc/settings", headers=auth(member_token))
    assert member_response.status_code == 200
    assert member_response.json() == {
        "instance_name": "Member-safe settings",
        "default_model_provider": None,
        "default_model_id": None,
        "timezone": "UTC",
        "features": {
            "mcp": True,
            "display_name": "Visible to members",
            "nested": {"safe": "preserved", "items": [{"position": 1}]},
            "secretary": "A harmless business field",
            "token_count": 12,
            "credentials_enabled": True,
        },
    }
    for marker in markers.values():
        assert marker not in member_response.text
