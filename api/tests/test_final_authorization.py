"""Regression tests for final agent authorization boundaries."""

from __future__ import annotations

import json

from app import models
from app.database import SessionLocal
from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_project,
    create_task,
    issue_token,
    post_message,
    setup_admin,
)


def test_agent_overview_requires_tasks_read_scope(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token, name="Unscoped reader")
    token = issue_token(client, admin_token, agent["id"], {"scopes": []})["token"]

    response = client.get("/api/mc/overview", headers=auth(token))

    assert response.status_code == 403
    assert response.json()["detail"] == "Missing required scope: tasks:read"


def test_agent_overview_excludes_foreign_counts_and_audit(client):
    admin_token = setup_admin(client)["token"]
    shared = create_project(client, admin_token, name="Shared")
    foreign = create_project(client, admin_token, name="Foreign")
    agent = create_agent(client, admin_token, name="Member", project_ids=[shared["id"]])
    peer = create_agent(client, admin_token, name="Peer", project_ids=[shared["id"]])
    outsider = create_agent(client, admin_token, name="Outsider", project_ids=[foreign["id"]])
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]
    peer_token = issue_token(client, admin_token, peer["id"], {"scopes": ["messages:write"]})["token"]
    outsider_token = issue_token(client, admin_token, outsider["id"], {"scopes": ["messages:write"]})["token"]

    create_task(client, admin_token, shared["id"], title="Visible task")
    assigned_task = create_task(
        client, admin_token, foreign["id"], title="Assigned foreign task", assignee_agent_id=agent["id"]
    )
    hidden_task = create_task(client, admin_token, foreign["id"], title="Hidden foreign secret")
    create_approval(client, admin_token, title="Visible approval", project_id=shared["id"])
    create_approval(client, admin_token, title="Assigned approval", task_id=assigned_task["id"])
    create_approval(client, admin_token, title="Hidden approval", project_id=foreign["id"])
    post_message(client, admin_token, "visible unread", project_id=shared["id"])
    response = client.post(
        "/api/mc/messages", json={"body": "visible agent message", "project_id": shared["id"]},
        headers=auth(peer_token),
    )
    assert response.status_code == 201
    response = client.post(
        "/api/mc/messages", json={"body": "foreign agent message", "project_id": foreign["id"]},
        headers=auth(outsider_token),
    )
    assert response.status_code == 201

    overview_response = client.get("/api/mc/overview", headers=auth(token))
    assert overview_response.status_code == 200
    overview = overview_response.json()
    assert overview == {
        "projects": 1,
        "agents": 2,
        "tasks_open": 2,
        "approvals_pending": 2,
        "unread_messages": 1,
        "recent_audit": [],
    }
    serialized = json.dumps(overview)
    assert foreign["id"] not in serialized
    assert hidden_task["id"] not in serialized
    assert hidden_task["title"] not in serialized
    assert outsider["id"] not in serialized

    isolated = create_agent(client, admin_token, name="Isolated")
    isolated_token = issue_token(client, admin_token, isolated["id"], {"scopes": ["tasks:read"]})["token"]
    isolated_overview = client.get("/api/mc/overview", headers=auth(isolated_token)).json()
    assert isolated_overview == {
        "projects": 0,
        "agents": 1,
        "tasks_open": 0,
        "approvals_pending": 0,
        "unread_messages": 0,
        "recent_audit": [],
    }

    # Human overview and audit retain their existing global visibility.
    human_overview = client.get("/api/mc/overview", headers=auth(admin_token)).json()
    assert human_overview["projects"] == 2
    assert human_overview["tasks_open"] == 3
    assert human_overview["recent_audit"]
    human_audit = client.get("/api/mc/audit?limit=200", headers=auth(admin_token)).json()
    assert human_audit["total"] >= len(human_overview["recent_audit"])
    assert client.get("/api/mc/audit", headers=auth(token)).status_code == 401


def _usage_count() -> int:
    db = SessionLocal()
    try:
        return db.query(models.UsageEvent).count()
    finally:
        db.close()


def test_agent_usage_requires_tasks_write_before_project_lookup(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Usage shared")
    agent = create_agent(client, admin_token, name="Usage reader", project_ids=[project["id"]])
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]

    for project_id in (project["id"], "missing"):
        response = client.post(
            "/api/mc/usage/events", json={"project_id": project_id, "requests": 1}, headers=auth(token)
        )
        assert response.status_code == 403
        assert response.json()["detail"] == "Missing required scope: tasks:write"
        assert _usage_count() == 0


def test_agent_usage_requires_project_membership_and_persists_only_allowed_events(client):
    admin_token = setup_admin(client)["token"]
    shared = create_project(client, admin_token, name="Usage member")
    foreign = create_project(client, admin_token, name="Usage foreign")
    agent = create_agent(client, admin_token, name="Usage writer", project_ids=[shared["id"]])
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:write"]})["token"]

    for payload, expected_status in (
        ({"project_id": foreign["id"], "requests": 1}, 404),
        ({"project_id": "missing", "requests": 1}, 404),
        ({"requests": 1}, 403),
    ):
        response = client.post("/api/mc/usage/events", json=payload, headers=auth(token))
        assert response.status_code == expected_status
        assert _usage_count() == 0

    allowed = client.post(
        "/api/mc/usage/events", json={"project_id": shared["id"], "requests": 2}, headers=auth(token)
    )
    assert allowed.status_code == 201
    assert allowed.json()["project_id"] == shared["id"]
    assert allowed.json()["agent_id"] == agent["id"]
    assert _usage_count() == 1


def _message_and_audit_counts() -> tuple[int, int]:
    db = SessionLocal()
    try:
        messages = db.query(models.Message).count()
        message_audits = db.query(models.AuditEvent).filter(models.AuditEvent.action == "message.created").count()
        return messages, message_audits
    finally:
        db.close()


def test_agent_task_message_scope_precedes_task_existence(client):
    admin_token = setup_admin(client)["token"]
    foreign = create_project(client, admin_token, name="Message foreign")
    foreign_task = create_task(client, admin_token, foreign["id"], title="Foreign message target")
    agent = create_agent(client, admin_token, name="No message write")
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]

    for task_id in (foreign_task["id"], "missing"):
        response = client.post(
            f"/api/mc/tasks/{task_id}/messages", json={"body": "must not persist"}, headers=auth(token)
        )
        assert response.status_code == 403
        assert response.json()["detail"] == "Missing required scope: messages:write"
        assert _message_and_audit_counts() == (0, 0)


def test_agent_task_message_does_not_disclose_foreign_tasks(client):
    admin_token = setup_admin(client)["token"]
    foreign = create_project(client, admin_token, name="Hidden message project")
    foreign_task = create_task(client, admin_token, foreign["id"], title="Hidden message task")
    agent = create_agent(client, admin_token, name="Assigned writer")
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["messages:write"]})["token"]

    for task_id in (foreign_task["id"], "missing"):
        response = client.post(
            f"/api/mc/tasks/{task_id}/messages", json={"body": "must not persist"}, headers=auth(token)
        )
        assert response.status_code == 404
        assert response.json() == {"detail": "Task not found"}
        assert _message_and_audit_counts() == (0, 0)

    assigned_task = create_task(
        client, admin_token, foreign["id"], title="Assigned message task", assignee_agent_id=agent["id"]
    )
    allowed = client.post(
        f"/api/mc/tasks/{assigned_task['id']}/messages", json={"body": "allowed"}, headers=auth(token)
    )
    assert allowed.status_code == 201
    assert allowed.json()["task_id"] == assigned_task["id"]
    assert allowed.json()["project_id"] == foreign["id"]
    assert _message_and_audit_counts() == (1, 1)
