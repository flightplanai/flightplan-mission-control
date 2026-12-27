"""Tests for first-class directives endpoints, auth, isolation and audit."""

from __future__ import annotations

from app import events
from tests.helpers import (
    ADMIN_EMAIL,
    auth,
    create_agent,
    create_project,
    issue_token,
    setup_admin,
)

DIRECTIVE_KEYS = {
    "id",
    "agent_id",
    "project_id",
    "body",
    "status",
    "created_by",
    "created_at",
    "acknowledged_at",
    "completed_at",
    "result",
}


def _create_directive(client, token, agent_id, body="Run the checks", **extra):
    resp = client.post(
        "/api/mc/directives",
        json={"agent_id": agent_id, "body": body, **extra},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_create_directive_shape_defaults_and_openapi(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token, name="Directive target")

    directive = _create_directive(client, token, agent["id"], body="  Ship release  ", project_id=None)
    assert set(directive.keys()) == DIRECTIVE_KEYS
    assert directive["agent_id"] == agent["id"]
    assert directive["project_id"] is None
    assert directive["body"] == "Ship release"
    assert directive["status"] == "pending"
    assert directive["created_by"] == ADMIN_EMAIL
    assert directive["acknowledged_at"] is None
    assert directive["completed_at"] is None
    assert directive["result"] is None
    # ISO-8601 string, not a Python datetime repr.
    assert "T" in directive["created_at"] and "datetime" not in directive["created_at"]

    from app.main import app

    spec = app.openapi()
    assert "/api/mc/directives" in spec["paths"]
    assert "/api/mc/directives/{directive_id}/ack" in spec["paths"]
    assert "/api/mc/directives/{directive_id}/complete" in spec["paths"]


def test_create_directive_validation_and_auth(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token)

    assert client.post("/api/mc/directives", json={"agent_id": agent["id"], "body": "x"}).status_code == 401
    assert (
        client.post(
            "/api/mc/directives",
            json={"agent_id": agent["id"], "body": "   "},
            headers=auth(token),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/directives",
            json={"agent_id": agent["id"], "body": "x" * 8001},
            headers=auth(token),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/directives",
            json={"agent_id": "missing-agent", "body": "valid"},
            headers=auth(token),
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/mc/directives",
            json={"agent_id": agent["id"], "body": "valid", "project_id": "missing-proj"},
            headers=auth(token),
        ).status_code
        == 404
    )
    ok = client.post(
        "/api/mc/directives",
        json={"agent_id": agent["id"], "body": "x" * 8000, "project_id": None},
        headers=auth(token),
    )
    assert ok.status_code == 201


def test_create_directive_requires_write_scope_for_agent_token(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token)
    raw = issue_token(client, token, agent["id"], {"scopes": ["messages:read"]})["token"]

    resp = client.post(
        "/api/mc/directives",
        json={"agent_id": agent["id"], "body": "from agent"},
        headers=auth(raw),
    )
    assert resp.status_code == 403

    writer = issue_token(client, token, agent["id"], {"scopes": ["messages:write"]})["token"]
    created = client.post(
        "/api/mc/directives",
        json={"agent_id": agent["id"], "body": "from agent"},
        headers=auth(writer),
    )
    assert created.status_code == 201
    assert created.json()["created_by"]


def test_list_directives_filters_pagination_and_ordering(client):
    admin = setup_admin(client)
    token = admin["token"]
    a1 = create_agent(client, token, name="A1")
    a2 = create_agent(client, token, name="A2")
    proj = create_project(client, token, name="Proj")

    d1 = _create_directive(client, token, a1["id"], body="first")
    d2 = _create_directive(client, token, a1["id"], body="second", project_id=proj["id"])
    d3 = _create_directive(client, token, a2["id"], body="third")

    all_rows = client.get("/api/mc/directives", headers=auth(token))
    assert all_rows.status_code == 200
    body = all_rows.json()
    assert set(body.keys()) == {"items", "total"}
    assert body["total"] == 3
    assert [r["id"] for r in body["items"]] == [d1["id"], d2["id"], d3["id"]]
    assert [r["created_at"] for r in body["items"]] == sorted(r["created_at"] for r in body["items"])

    filtered = client.get(
        f"/api/mc/directives?agent_id={a1['id']}&status=pending&limit=1&offset=1", headers=auth(token)
    ).json()
    assert filtered["total"] == 2
    assert [r["id"] for r in filtered["items"]] == [d2["id"]]

    # Invalid status filter and limit bounds are rejected.
    assert client.get("/api/mc/directives?status=bogus", headers=auth(token)).status_code == 422
    assert client.get("/api/mc/directives?limit=0", headers=auth(token)).status_code == 422
    assert client.get("/api/mc/directives?limit=201", headers=auth(token)).status_code == 422
    assert client.get("/api/mc/directives?limit=200&offset=0", headers=auth(token)).status_code == 200


def test_agent_list_isolation_even_with_foreign_agent_id_param(client):
    admin = setup_admin(client)
    token = admin["token"]
    a1 = create_agent(client, token, name="A1")
    a2 = create_agent(client, token, name="A2")
    own = _create_directive(client, token, a1["id"], body="own directive")
    _create_directive(client, token, a2["id"], body="other secret directive")
    raw = issue_token(client, token, a1["id"], {"scopes": []})["token"]

    listed = client.get(f"/api/mc/directives?agent_id={a2['id']}", headers=auth(raw))
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert [d["id"] for d in listed.json()["items"]] == [own["id"]]

    # Without explicit agent_id it also only returns its own directives.
    listed_self = client.get("/api/mc/directives", headers=auth(raw)).json()
    assert [d["id"] for d in listed_self["items"]] == [own["id"]]


def test_ack_and_complete_lifecycle_idempotency_and_audit(client):
    admin = setup_admin(client)
    token = admin["token"]
    agent = create_agent(client, token, name="Lifecycle")
    raw = issue_token(client, token, agent["id"], {"scopes": []})["token"]
    directive = _create_directive(client, token, agent["id"], body="do work")
    did = directive["id"]

    ack1 = client.post(f"/api/mc/directives/{did}/ack", headers=auth(raw))
    assert ack1.status_code == 200, ack1.text
    assert ack1.json()["status"] == "acknowledged"
    assert ack1.json()["acknowledged_at"] is not None

    # Idempotent ack preserves timestamp and status.
    ack2 = client.post(f"/api/mc/directives/{did}/ack", headers=auth(token))
    assert ack2.status_code == 200
    assert ack2.json()["status"] == "acknowledged"
    assert ack2.json()["acknowledged_at"] == ack1.json()["acknowledged_at"]

    # Complete with optional body omitted entirely.
    comp1 = client.post(f"/api/mc/directives/{did}/complete", headers=auth(raw))
    assert comp1.status_code == 200, comp1.text
    assert comp1.json()["status"] == "completed"
    assert comp1.json()["completed_at"] is not None
    assert comp1.json()["result"] == ""

    # Idempotent complete does not overwrite result or timestamp.
    comp2 = client.post(
        f"/api/mc/directives/{did}/complete",
        json={"result": "should be ignored"},
        headers=auth(token),
    )
    assert comp2.status_code == 200
    assert comp2.json()["result"] == ""
    assert comp2.json()["completed_at"] == comp1.json()["completed_at"]

    # Ack on a completed directive never regresses status.
    ack_after = client.post(f"/api/mc/directives/{did}/ack", headers=auth(token))
    assert ack_after.json()["status"] == "completed"

    # Result string recorded when provided.
    d2 = _create_directive(client, token, agent["id"], body="second")
    comp3 = client.post(
        f"/api/mc/directives/{d2['id']}/complete",
        json={"result": "all green"},
        headers=auth(token),
    )
    assert comp3.json()["status"] == "completed"
    assert comp3.json()["result"] == "all green"

    audits = client.get("/api/mc/audit?limit=200", headers=auth(token)).json()["items"]
    actions = {a["action"] for a in audits}
    assert {"directive.created", "directive.acknowledged", "directive.completed"} <= actions

    # Missing directive -> 404.
    assert client.post("/api/mc/directives/nope/ack", headers=auth(token)).status_code == 404
    assert client.post("/api/mc/directives/nope/complete", json={}, headers=auth(token)).status_code == 404


def test_cross_agent_cannot_ack_or_complete(client):
    admin = setup_admin(client)
    token = admin["token"]
    a1 = create_agent(client, token, name="Owner")
    a2 = create_agent(client, token, name="Intruder")
    directive = _create_directive(client, token, a1["id"], body="private order")
    other_raw = issue_token(client, token, a2["id"], {"scopes": ["messages:write"]})["token"]
    did = directive["id"]

    r1 = client.post(f"/api/mc/directives/{did}/ack", headers=auth(other_raw))
    r2 = client.post(
        f"/api/mc/directives/{did}/complete", json={"result": "hijack"}, headers=auth(other_raw)
    )
    assert r1.status_code == 403
    assert r2.status_code == 403

    unchanged = client.get(f"/api/mc/directives?agent_id={a1['id']}", headers=auth(token)).json()["items"][0]
    assert unchanged["status"] == "pending"
    assert unchanged["result"] is None

    # Target agent CAN ack and complete.
    owner_raw = issue_token(client, token, a1["id"], {"scopes": []})["token"]
    assert client.post(f"/api/mc/directives/{did}/ack", headers=auth(owner_raw)).status_code == 200
    assert (
        client.post(f"/api/mc/directives/{did}/complete", json={"result": "done"}, headers=auth(owner_raw)).status_code
        == 200
    )


def test_directive_events_published_after_commit_to_operator_and_target_agent(client):
    admin = setup_admin(client)
    token = admin["token"]
    a1 = create_agent(client, token, name="Sub target")
    a2 = create_agent(client, token, name="Other target")

    op_sub = events.subscribe("operator")
    s1 = events.subscribe("agent", agent_id=a1["id"])
    s2 = events.subscribe("agent", agent_id=a2["id"])
    try:
        directive = _create_directive(client, token, a1["id"], body="wake up")
        did = directive["id"]

        op_types = [op_sub.queue.get_nowait()["type"] for _ in range(op_sub.queue.qsize())]
        assert "directive.created" in op_types
        item1 = s1.queue.get_nowait()
        assert item1["type"] == "directive.created"
        assert item1["data"]["id"] == did
        assert isinstance(item1["data"]["created_at"], str)
        # Unrelated agent did not receive the directive push.
        assert s2.queue.qsize() == 0

        client.post(f"/api/mc/directives/{did}/ack", headers=auth(token))
        updated = [s1.queue.get_nowait()["type"] for _ in range(s1.queue.qsize())]
        assert "directive.updated" in updated
    finally:
        for sub in (op_sub, s1, s2):
            events.unsubscribe(sub)


def test_project_and_agent_delete_handle_directives_cleanly(client):
    admin = setup_admin(client)
    token = admin["token"]
    proj = create_project(client, token, name="Temp project")
    agent = create_agent(client, token, name="Temp agent", project_ids=[proj["id"]])
    directive = _create_directive(client, token, agent["id"], body="scoped", project_id=proj["id"])

    assert client.delete(f"/api/mc/projects/{proj['id']}", headers=auth(token)).status_code == 204
    got = client.get(f"/api/mc/directives?agent_id={agent['id']}", headers=auth(token)).json()
    assert got["items"][0]["id"] == directive["id"]
    assert got["items"][0]["project_id"] is None

    assert client.delete(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 204
    assert client.get("/api/mc/directives", headers=auth(token)).json()["total"] == 0
