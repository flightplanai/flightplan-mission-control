"""Lead integration regression tests: /agents/me, usage, task delete gate, member user API, logout."""

from __future__ import annotations

from helpers import auth, create_agent, create_project, create_task, issue_token, login, setup_admin


def test_agents_me_returns_own_agent_for_agent_token_only(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token, name="TokenOnly")
    raw = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]

    me = client.get("/api/mc/agents/me", headers=auth(raw))
    assert me.status_code == 200, me.text
    assert me.json()["id"] == agent["id"]
    assert me.json()["name"] == "TokenOnly"

    # A user session token is not an agent token.
    assert client.get("/api/mc/agents/me", headers=auth(admin_token)).status_code == 403
    assert client.get("/api/mc/agents/me").status_code == 401


def test_agent_usage_requires_accessible_project_and_cannot_spoof(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token)
    agent = create_agent(client, admin_token, name="Chatty", project_ids=[project["id"]])
    other = create_agent(client, admin_token, name="Other")
    raw = issue_token(
        client, admin_token, agent["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]

    # Projectless usage is rejected by policy (runtime skips posting it on direct chat).
    missing_proj = client.post(
        "/api/mc/usage/events",
        json={"model_provider": "local_models", "model_id": "m1", "tokens_in": 11, "tokens_out": 7, "requests": 1},
        headers=auth(raw),
    )
    assert missing_proj.status_code == 403

    ev = client.post(
        "/api/mc/usage/events",
        json={"project_id": project["id"], "model_provider": "local_models", "model_id": "m1", "tokens_in": 11, "tokens_out": 7, "requests": 1},
        headers=auth(raw),
    )
    assert ev.status_code == 201, ev.text
    assert ev.json()["agent_id"] == agent["id"]

    # Still cannot attribute usage to a different agent.
    spoof = client.post(
        "/api/mc/usage/events",
        json={"agent_id": other["id"], "tokens_in": 1, "tokens_out": 1},
        headers=auth(raw),
    )
    assert spoof.status_code == 403


def test_task_delete_requires_terminal_status(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"], title="Open work")
    for status in ("queued", "in_progress", "blocked"):
        assert client.patch(f"/api/mc/tasks/{task['id']}", json={"status": status}, headers=auth(token)).status_code == 200
        r = client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token))
        assert r.status_code == 409, r.text
        assert r.json()["detail"] == "Cancel open tasks before deleting them."
    assert client.patch(f"/api/mc/tasks/{task['id']}", json={"status": "done", "result": "ok"}, headers=auth(token)).status_code == 200
    assert client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(token)).status_code == 204


def test_task_result_can_be_set_and_cleared_via_patch(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"], title="With result")
    r1 = client.patch(f"/api/mc/tasks/{task['id']}", json={"result": "Delivered"}, headers=auth(token))
    assert r1.status_code == 200 and r1.json()["result"] == "Delivered"
    r2 = client.patch(f"/api/mc/tasks/{task['id']}", json={"result": None}, headers=auth(token))
    assert r2.status_code == 200 and r2.json()["result"] is None


def test_admin_can_create_and_list_member_accounts(client):
    admin = setup_admin(client)
    admin_token = admin["token"]

    created = client.post(
        "/api/auth/users",
        json={"email": "MATE@Example.com", "password": "mate-password-123", "name": "Mate", "role": "member"},
        headers=auth(admin_token),
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["email"] == "mate@example.com"
    assert body["role"] == "member"
    assert "password" not in body and "password_hash" not in body and "token" not in body

    listed = client.get("/api/auth/users", headers=auth(admin_token))
    assert listed.status_code == 200
    assert listed.json()["total"] == 2
    assert {u["email"] for u in listed.json()["items"]} == {admin["user"]["email"], "mate@example.com"}

    # New member can log in and cannot administer users.
    member_auth = login(client, "mate@example.com", "mate-password-123")
    mt = member_auth["token"]
    assert client.get("/api/auth/me", headers=auth(mt)).json()["user"]["role"] == "member"
    assert client.get("/api/auth/users", headers=auth(mt)).status_code == 403
    assert client.post(
        "/api/auth/users",
        json={"email": "nope@example.com", "password": "password-123", "role": "member"},
        headers=auth(mt),
    ).status_code == 403

    # Duplicate email 409, bad role 422, unauthenticated 401.
    assert client.post(
        "/api/auth/users",
        json={"email": "mate@example.com", "password": "mate-password-123", "role": "member"},
        headers=auth(admin_token),
    ).status_code == 409
    assert client.post(
        "/api/auth/users",
        json={"email": "other@example.com", "password": "mate-password-123", "role": "superuser"},
        headers=auth(admin_token),
    ).status_code == 422
    assert client.get("/api/auth/users").status_code == 401


def test_agent_heartbeat_endpoint_updates_presence_and_isolates_agents(client):
    admin_token = setup_admin(client)["token"]
    a1 = create_agent(client, admin_token, name="HB1")
    a2 = create_agent(client, admin_token, name="HB2")
    raw1 = issue_token(client, admin_token, a1["id"], {"scopes": ["tasks:read"]})["token"]
    raw2 = issue_token(client, admin_token, a2["id"], {"scopes": ["tasks:read"]})["token"]

    hb = client.post(f"/api/mc/agents/{a1['id']}/heartbeat", json={"status": "online"}, headers=auth(raw1))
    assert hb.status_code == 200, hb.text
    assert hb.json()["id"] == a1["id"]
    assert hb.json()["last_seen_at"] is not None
    assert hb.json()["status"] == "online"
    assert client.post(f"/api/mc/agents/{a2['id']}/heartbeat", headers=auth(raw1)).status_code == 403
    assert client.post(f"/api/mc/agents/{a1['id']}/heartbeat", headers=auth(admin_token)).status_code == 200


def test_logout_revokes_server_session_token(client):
    tok = setup_admin(client)["token"]
    assert client.get("/api/auth/me", headers=auth(tok)).status_code == 200
    assert client.post("/api/auth/logout", headers=auth(tok)).status_code == 200
    assert client.get("/api/auth/me", headers=auth(tok)).status_code == 401
