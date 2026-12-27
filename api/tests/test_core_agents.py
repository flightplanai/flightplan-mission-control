"""Tests for agents, agent tokens and agent-token authentication."""

from __future__ import annotations

import uuid

from app import models
from app.database import SessionLocal
from app.security import hash_token
from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    create_task,
    issue_token,
    post_message,
    setup_admin,
)

CONTRACT_AGENT_KEYS = {
    "id",
    "name",
    "role",
    "description",
    "project_ids",
    "status",
    "model_provider",
    "model_id",
    "scopes",
    "last_seen_at",
    "created_at",
    "token_last_four",
}

CONTRACT_TOKEN_KEYS = {"id", "agent_id", "label", "scopes", "token_last_four", "created_at", "last_used_at"}


def test_agent_crud(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Program")

    created = client.post(
        "/api/mc/agents",
        json={
            "name": "Scout",
            "role": "researcher",
            "description": "Reads docs",
            "model_provider": "local",
            "model_id": "llama-3",
            "scopes": ["tasks:read", "tasks:write"],
            "project_ids": [project["id"]],
        },
        headers=auth(token),
    )
    assert created.status_code == 201
    agent = created.json()
    assert set(agent.keys()) == CONTRACT_AGENT_KEYS
    assert agent["name"] == "Scout"
    assert agent["role"] == "researcher"
    assert agent["status"] == "never_connected"
    assert agent["project_ids"] == [project["id"]]
    assert agent["scopes"] == ["tasks:read", "tasks:write"]
    assert agent["model_provider"] == "local"
    assert agent["model_id"] == "llama-3"
    assert agent["last_seen_at"] is None
    assert agent["token_last_four"] is None
    assert uuid.UUID(agent["id"])

    listed = client.get("/api/mc/agents", headers=auth(token)).json()
    assert listed["total"] == 1
    assert listed["items"][0]["id"] == agent["id"]

    patched = client.patch(
        f"/api/mc/agents/{agent['id']}",
        json={"name": "Scout II", "role": None, "project_ids": [], "scopes": ["one"]},
        headers=auth(token),
    )
    assert patched.status_code == 200
    updated = patched.json()
    assert updated["name"] == "Scout II"
    assert updated["role"] is None
    assert updated["project_ids"] == []
    assert updated["scopes"] == ["one"]

    bad_status = client.patch(
        f"/api/mc/agents/{agent['id']}", json={"status": "sleeping"}, headers=auth(token)
    )
    assert bad_status.status_code == 422

    assert client.delete(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 204
    assert client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 404
    assert client.delete("/api/mc/agents/missing", headers=auth(token)).status_code == 404


def test_agent_token_lifecycle_and_secret_hygiene(client):
    token = setup_admin(client)["token"]
    agent = create_agent(client, token, name="Scout", scopes=["agent:default"])

    issued = issue_token(client, token, agent["id"], {"label": "laptop"})
    raw = issued["token"]
    assert raw.startswith("fmc_")
    assert len(raw) > 30
    assert set(issued.keys()) == CONTRACT_TOKEN_KEYS | {"token"}
    assert issued["label"] == "laptop"
    assert issued["scopes"] == ["agent:default"]
    assert issued["token_last_four"] == raw[-4:]
    assert "token_hash" not in issued

    # Metadata listing never includes the raw token or its hash.
    listed = client.get(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(token))
    assert listed.status_code == 200
    listed_body = listed.json()
    assert listed_body["total"] == 1
    item = listed_body["items"][0]
    assert set(item.keys()) == CONTRACT_TOKEN_KEYS
    listed_text = listed.text
    assert raw not in listed_text
    assert "token_hash" not in listed_text

    agent_body = client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token))
    assert agent_body.json()["token_last_four"] == raw[-4:]

    # DB stores only the hash.
    db = SessionLocal()
    try:
        stored = db.query(models.AgentToken).one()
        assert stored.token_hash == hash_token(raw)
        assert stored.token_hash != raw
        assert raw not in stored.token_hash
    finally:
        db.close()

    # Raw token is absent from every non-issuance response.
    for path in ("/api/mc/agents", f"/api/mc/agents/{agent['id']}", f"/api/mc/agents/{agent['id']}/tokens"):
        text = client.get(path, headers=auth(token)).text
        assert raw not in text
        assert hash_token(raw) not in text

    # Agent token authenticates /api/mc routes and marks liveness. Overview now
    # requires tasks:read; the legacy agent:default scope no longer grants it.
    overview = client.get("/api/mc/overview", headers=auth(raw))
    assert overview.status_code == 403
    assert overview.json()["detail"] == "Missing required scope: tasks:read"
    refreshed = client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).json()
    assert refreshed["status"] == "online"
    assert refreshed["last_seen_at"] is not None
    assert refreshed["token_last_four"] == raw[-4:]

    # Rotation invalidates the old secret and returns a new one.
    rotated = client.post(f"/api/mc/agents/{agent['id']}/tokens/{issued['id']}/rotate", headers=auth(token))
    assert rotated.status_code == 200
    rotated_body = rotated.json()
    new_raw = rotated_body["token"]
    assert new_raw.startswith("fmc_")
    assert new_raw != raw
    assert rotated_body["id"] == issued["id"]
    assert rotated_body["label"] == "laptop"
    assert rotated_body["token_last_four"] == new_raw[-4:]
    assert "token_hash" not in rotated_body
    assert client.get("/api/mc/overview", headers=auth(raw)).status_code == 401
    # Rotation preserves scopes, so the replacement token also lacks tasks:read.
    assert client.get("/api/mc/overview", headers=auth(new_raw)).status_code == 403

    # Revocation deletes the token and clears the shown suffix.
    assert client.delete(f"/api/mc/agents/{agent['id']}/tokens/{issued['id']}", headers=auth(token)).status_code == 204
    assert client.get("/api/mc/overview", headers=auth(new_raw)).status_code == 401
    assert client.get(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(token)).json() == {
        "items": [],
        "total": 0,
    }
    assert client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).json()["token_last_four"] is None
    assert client.delete(f"/api/mc/agents/{agent['id']}/tokens/{issued['id']}", headers=auth(token)).status_code == 404
    assert (
        client.post(f"/api/mc/agents/{agent['id']}/tokens/{issued['id']}/rotate", headers=auth(token)).status_code
        == 404
    )


def test_token_issue_without_body_and_multiple_tokens(client):
    token = setup_admin(client)["token"]
    agent = create_agent(client, token, name="Multi")
    first = issue_token(client, token, agent["id"])
    second = issue_token(client, token, agent["id"], {"label": "ci", "scopes": ["tasks:read"]})
    assert first["label"] == ""
    assert first["scopes"] == []
    assert second["label"] == "ci"
    assert second["scopes"] == ["tasks:read"]
    assert first["token"] != second["token"]
    listed = client.get(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(token)).json()
    assert listed["total"] == 2
    # Scope-less tokens remain authenticated but cannot read the overview;
    # tasks:read is the secure replacement for the old implicit access.
    assert client.get("/api/mc/overview", headers=auth(first["token"])).status_code == 403
    assert client.get("/api/mc/overview", headers=auth(second["token"])).status_code == 200


def test_disabled_agent_tokens_rejected(client):
    token = setup_admin(client)["token"]
    agent = create_agent(client, token, name="Scout")
    raw = issue_token(client, token, agent["id"])["token"]

    disabled = client.patch(f"/api/mc/agents/{agent['id']}", json={"status": "disabled"}, headers=auth(token))
    assert disabled.status_code == 200
    assert disabled.json()["status"] == "disabled"
    rejected = client.get("/api/mc/overview", headers=auth(raw))
    assert rejected.status_code == 403
    assert rejected.json() == {"detail": "Agent is disabled"}

    reenabled = client.patch(f"/api/mc/agents/{agent['id']}", json={"status": "online"}, headers=auth(token))
    assert reenabled.json()["status"] == "online"
    # Re-enabling restores authentication, not the removed scope-less overview access.
    assert client.get("/api/mc/overview", headers=auth(raw)).status_code == 403


def test_agent_delete_revokes_tokens_and_clears_references(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    agent = create_agent(client, token, name="Scout")
    raw = issue_token(client, token, agent["id"])["token"]
    task = create_task(client, token, project["id"], assignee_agent_id=agent["id"])
    message = post_message(client, token, "from agent", project_id=project["id"], agent_id=agent["id"])

    assert client.delete(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 204
    assert client.get("/api/mc/overview", headers=auth(raw)).status_code == 401
    assert client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 404
    task_after = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()
    assert task_after["assignee_agent_id"] is None
    # Messages survive, and the agent-targeted message remains readable.
    messages = client.get("/api/mc/messages", headers=auth(token)).json()
    assert messages["total"] == 1
    assert messages["items"][0]["id"] == message["id"]


def test_member_cannot_manage_tokens(client):
    admin_token = setup_admin(client)["token"]
    member_token = create_member(client)["token"]
    agent = create_agent(client, admin_token, name="Scout")
    assert client.get(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(member_token)).status_code == 403
    assert client.post(f"/api/mc/agents/{agent['id']}/tokens", headers=auth(member_token)).status_code == 403
