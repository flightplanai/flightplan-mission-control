"""Tests for approval requests and decisions."""

from __future__ import annotations

from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

CONTRACT_APPROVAL_KEYS = {
    "id",
    "project_id",
    "task_id",
    "title",
    "description",
    "requested_by",
    "status",
    "decided_by",
    "decided_at",
    "decision_note",
    "created_at",
}


def test_approval_create_list_get_decide(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Prod")
    task = create_task(client, token, project["id"], title="Deploy")

    created = create_approval(
        client,
        token,
        title="Deploy to production",
        description="Release 1.2.3",
        project_id=project["id"],
        task_id=task["id"],
    )
    assert set(created.keys()) == CONTRACT_APPROVAL_KEYS
    assert created["status"] == "pending"
    assert created["requested_by"] == admin["user"]["name"]
    assert created["description"] == "Release 1.2.3"
    assert created["decided_by"] is None
    assert created["decided_at"] is None
    assert created["decision_note"] is None

    listed = client.get("/api/mc/approvals", headers=auth(token)).json()
    assert listed["total"] == 1
    assert listed["items"][0]["id"] == created["id"]

    pending = client.get("/api/mc/approvals?status=pending", headers=auth(token)).json()
    assert pending["total"] == 1
    assert client.get("/api/mc/approvals?status=approved", headers=auth(token)).json()["total"] == 0

    fetched = client.get(f"/api/mc/approvals/{created['id']}", headers=auth(token))
    assert fetched.status_code == 200
    assert fetched.json()["id"] == created["id"]

    decided = client.post(
        f"/api/mc/approvals/{created['id']}/decide",
        json={"decision": "approve", "note": "Looks good"},
        headers=auth(token),
    )
    assert decided.status_code == 200
    body = decided.json()
    assert body["status"] == "approved"
    assert body["decided_by"] == admin["user"]["name"]
    assert body["decided_at"] is not None
    assert body["decision_note"] == "Looks good"

    # Already decided -> conflict.
    again = client.post(
        f"/api/mc/approvals/{created['id']}/decide", json={"decision": "reject"}, headers=auth(token)
    )
    assert again.status_code == 409
    assert "already" in again.json()["detail"].lower()

    invalid = client.post(
        f"/api/mc/approvals/{created['id']}/decide", json={"decision": "maybe"}, headers=auth(token)
    )
    assert invalid.status_code == 422


def test_agent_requested_approval_and_reject(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"])
    agent = create_agent(client, token, name="Deployer", project_ids=[project["id"]])
    raw = issue_token(client, token, agent["id"], {"scopes": ["tasks:read", "approvals:request"]})["token"]

    requested = client.post(
        "/api/mc/approvals",
        json={"title": "Restart service", "task_id": task["id"]},
        headers=auth(raw),
    )
    assert requested.status_code == 201
    approval = requested.json()
    assert approval["requested_by"] == "Deployer"
    assert approval["project_id"] == project["id"]
    assert approval["task_id"] == task["id"]
    assert approval["status"] == "pending"

    # Agent tokens cannot decide approvals.
    forbidden = client.post(
        f"/api/mc/approvals/{approval['id']}/decide",
        json={"decision": "approve"},
        headers=auth(raw),
    )
    assert forbidden.status_code == 401

    member = create_member(client)
    rejected = client.post(
        f"/api/mc/approvals/{approval['id']}/decide",
        json={"decision": "reject", "note": "Not now"},
        headers=auth(member["token"]),
    )
    assert rejected.status_code == 200
    rejected_body = rejected.json()
    assert rejected_body["status"] == "rejected"
    assert rejected_body["decision_note"] == "Not now"
    assert rejected_body["decided_by"] == "Miles Member"

    # Audit trail records both request and decision with the right actors.
    audit_text = client.get("/api/mc/audit?limit=100", headers=auth(token)).text
    assert "approval.requested" in audit_text
    assert "approval.rejected" in audit_text
    requested_events = client.get("/api/mc/audit?action=approval.requested", headers=auth(token)).json()
    assert requested_events["total"] == 1
    assert requested_events["items"][0]["actor_type"] == "agent"
    assert requested_events["items"][0]["actor_id"] == agent["id"]
    rejected_events = client.get("/api/mc/audit?action=approval.rejected", headers=auth(token)).json()
    assert rejected_events["items"][0]["actor_id"] == member["user"]["id"]


def test_approval_validation_and_missing(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    other_project = create_project(client, token, name="Other")
    task = create_task(client, token, project["id"])

    missing_title = client.post("/api/mc/approvals", json={"description": "x"}, headers=auth(token))
    assert missing_title.status_code == 422
    assert isinstance(missing_title.json()["detail"], str)

    unknown_project = client.post(
        "/api/mc/approvals", json={"title": "x", "project_id": "missing"}, headers=auth(token)
    )
    assert unknown_project.status_code == 404
    unknown_task = client.post(
        "/api/mc/approvals", json={"title": "x", "task_id": "missing"}, headers=auth(token)
    )
    assert unknown_task.status_code == 404
    mismatch = client.post(
        "/api/mc/approvals",
        json={"title": "x", "project_id": other_project["id"], "task_id": task["id"]},
        headers=auth(token),
    )
    assert mismatch.status_code == 400

    assert client.get("/api/mc/approvals/missing", headers=auth(token)).status_code == 404
    assert (
        client.post("/api/mc/approvals/missing/decide", json={"decision": "approve"}, headers=auth(token)).status_code
        == 404
    )
