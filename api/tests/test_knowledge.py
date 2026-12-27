"""Tests for W15 knowledge base, FTS5 search, and relationship graph."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app import services_knowledge
from app.database import SessionLocal
from app.deps import Principal
from app.models_memory_models import MemoryItem
from app.services_knowledge import search_docs

from .helpers import (
    auth,
    create_agent,
    create_project,
    issue_token,
    setup_admin,
)


def _admin(client) -> str:
    return setup_admin(client)["token"]


def _make_agent(client, admin_token: str, name: str, scopes, project_ids):
    agent = create_agent(
        client,
        admin_token,
        name=name,
        scopes=scopes,
        project_ids=project_ids,
    )
    token = issue_token(client, admin_token, agent["id"], {"scopes": scopes})["token"]
    return agent, token


def _create_doc(client, token: str, title: str, body: str, project_id=None, tags=None):
    payload = {"title": title, "body_markdown": body, "tags": tags or []}
    if project_id is not None:
        payload["project_id"] = project_id
    resp = client.post("/api/mc/knowledge", json=payload, headers=auth(token))
    assert resp.status_code == 201, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# CRUD + FTS
# ---------------------------------------------------------------------------


def test_crud_happy_path_and_fts_sync(client):
    token = _admin(client)
    project = create_project(client, token, name="Knowledge Project")

    doc = _create_doc(
        client,
        token,
        "Deployment Runbook",
        "Steps to deploy the quasar service safely to production.",
        project_id=project["id"],
        tags=["ops", "deploy"],
    )
    assert doc["project_id"] == project["id"]
    assert doc["tags"] == ["ops", "deploy"]
    assert doc["created_by_type"] == "user"

    # Global doc visible to human users.
    global_doc = _create_doc(client, token, "Style Guide", "Use concise prose everywhere.")
    assert global_doc["project_id"] is None

    listed = client.get("/api/mc/knowledge", headers=auth(token))
    assert listed.status_code == 200
    body = listed.json()
    assert body["total"] == 2
    assert all("snippet" in item for item in body["items"])

    detail = client.get(f"/api/mc/knowledge/{doc['id']}", headers=auth(token))
    assert detail.status_code == 200
    assert detail.json()["title"] == "Deployment Runbook"

    # Search by prefix token matches indexed title/body.
    found = client.get("/api/mc/knowledge/search", params={"q": "quasar"}, headers=auth(token))
    assert found.status_code == 200
    assert found.json()["total"] == 1
    assert found.json()["items"][0]["id"] == doc["id"]
    assert found.json()["items"][0]["snippet"]
    assert "<mark>" not in found.json()["items"][0]["snippet"]
    assert "<" not in found.json()["items"][0]["snippet"]

    # Update syncs FTS index and removes old term.
    patched = client.patch(
        f"/api/mc/knowledge/{doc['id']}",
        json={"title": "Release Handbook", "body_markdown": "Now about zeppelin launches."},
        headers=auth(token),
    )
    assert patched.status_code == 200
    assert patched.json()["title"] == "Release Handbook"
    old_search = client.get("/api/mc/knowledge/search", params={"q": "quasar"}, headers=auth(token))
    assert old_search.json()["total"] == 0
    new_search = client.get("/api/mc/knowledge/search", params={"q": "zeppelin"}, headers=auth(token))
    assert new_search.json()["total"] == 1

    # GET /api/mc/knowledge?q= uses search_docs too.
    q_list = client.get("/api/mc/knowledge", params={"q": "zeppelin"}, headers=auth(token))
    assert q_list.status_code == 200
    assert q_list.json()["total"] == 1

    # Delete removes row + FTS entry.
    deleted = client.delete(f"/api/mc/knowledge/{doc['id']}", headers=auth(token))
    assert deleted.status_code == 204
    assert client.get(f"/api/mc/knowledge/{doc['id']}", headers=auth(token)).status_code == 404
    gone = client.get("/api/mc/knowledge/search", params={"q": "zeppelin"}, headers=auth(token))
    assert gone.json()["total"] == 0


def test_search_static_routes_not_shadowed(client):
    token = _admin(client)
    _create_doc(client, token, "Orbital Mechanics", "Kepler laws for satellite orbits.")

    resp = client.get("/api/mc/knowledge/search", params={"q": "Kepler"}, headers=auth(token))
    assert resp.status_code == 200
    data = resp.json()
    assert isinstance(data["items"], list) and data["total"] == 1

    graph = client.get("/api/mc/knowledge-graph", headers=auth(token))
    assert graph.status_code == 200
    g = graph.json()
    assert "nodes" in g and "edges" in g
    assert any(n["kind"] == "doc" and n["label"] == "Orbital Mechanics" for n in g["nodes"])
    node_ids = {n["id"] for n in g["nodes"]}
    for edge in g["edges"]:
        assert edge["source"] in node_ids and edge["target"] in node_ids


def test_adversarial_fts_queries_never_500(client):
    token = _admin(client)
    _create_doc(client, token, "Alpha Notes", "Normal body text about testing.")

    adversarial = [
        'x" OR 1=1 -- (*',
        '"',
        '"""',
        "AND OR NOT (*)",
        '" OR ""="',
        "NEAR/0 (a b)",
        "{title}: * ) (",
        "\\' DROP TABLE knowledge_docs; --",
        "colname : value",
        "   ",
        "%%%___^^^",
    ]
    for q in adversarial:
        resp = client.get("/api/mc/knowledge/search", params={"q": q}, headers=auth(token))
        assert resp.status_code == 200, f"{q!r} -> {resp.text}"
        assert "items" in resp.json()
        via_list = client.get("/api/mc/knowledge", params={"q": q}, headers=auth(token))
        assert via_list.status_code == 200

    # Table and rows survived.
    assert client.get("/api/mc/knowledge", headers=auth(token)).json()["total"] == 1


def test_search_docs_service_contract_and_validation(client):
    token = _admin(client)
    p1 = create_project(client, token, name="P1")
    doc = _create_doc(client, token, "Findable", "A <b>bold</b> signalword body paragraph.", project_id=p1["id"])
    _create_doc(client, token, "Unrelated", "Nothing relevant here.")

    db = SessionLocal()
    try:
        admin = client.get("/api/auth/me", headers=auth(token)).json()["user"]
        principal = Principal(kind="user", id=admin["id"], display_name="Admin", role="admin")
        results = search_docs(db, principal, "signalword", project_id=p1["id"], limit=10)
        assert len(results) == 1
        row = results[0]
        for key in (
            "id",
            "project_id",
            "title",
            "body_markdown",
            "tags",
            "created_by_type",
            "created_by_id",
            "created_at",
            "updated_at",
            "snippet",
        ):
            assert key in row
        assert row["id"] == doc["id"]
        assert row["snippet"] and "<b>" not in row["snippet"] and "</b>" not in row["snippet"]

        with pytest.raises(HTTPException) as exc:
            search_docs(db, principal, "signalword", project_id="nonexistent-project")
        assert exc.value.status_code == 404

        # limit clamped to 1..50
        assert len(search_docs(db, principal, "", limit=1)) <= 1
    finally:
        db.close()


def test_knowledge_validation(client):
    token = _admin(client)
    bad_tag = client.post(
        "/api/mc/knowledge",
        json={"title": "T", "body_markdown": "B", "tags": ["x" * 41]},
        headers=auth(token),
    )
    assert bad_tag.status_code == 422
    too_many = client.post(
        "/api/mc/knowledge",
        json={"title": "T", "body_markdown": "B", "tags": [f"t{i}" for i in range(11)]},
        headers=auth(token),
    )
    assert too_many.status_code == 422
    blank_title = client.post(
        "/api/mc/knowledge",
        json={"title": "   ", "body_markdown": "B"},
        headers=auth(token),
    )
    assert blank_title.status_code == 422


# ---------------------------------------------------------------------------
# Agent visibility, non-disclosure, and author rules
# ---------------------------------------------------------------------------


def test_agent_cross_project_isolation_and_graph_filtering(client):
    admin_token = _admin(client)
    p1 = create_project(client, admin_token, name="Project Alpha")
    p2 = create_project(client, admin_token, name="Project Beta")

    _create_doc(
        client,
        admin_token,
        "P1 Secret Architecture",
        "Unique keyword magnetosphere in P1 confidential design.",
        project_id=p1["id"],
    )
    global_doc = _create_doc(client, admin_token, "Global Handbook", "Unique keyword stardust in global notes.")

    # Memories directly in DB for graph assertions.
    db = SessionLocal()
    try:
        m1 = MemoryItem(project_id=p1["id"], content="P1 memory secret magnetosphere", kind="fact")
        m2 = MemoryItem(project_id=p2["id"], content="P2 memory about launchpads", kind="fact")
        mg = MemoryItem(project_id=None, content="Global memory stardust", kind="fact")
        db.add_all([m1, m2, mg])
        db.commit()
        m1_id, m2_id = m1.id, m2.id
    finally:
        db.close()

    # P1 doc created by user; agent1 in P1 can read it but NOT edit/delete (not author).
    _, agent1_token = _make_agent(
        client, admin_token, "AgentOne", ["tasks:read", "tasks:write"], [p1["id"]]
    )
    _, agent2_token = _make_agent(
        client, admin_token, "AgentTwo", ["tasks:read", "tasks:write"], [p2["id"]]
    )
    p1_doc_id = client.get(
        "/api/mc/knowledge/search", params={"q": "magnetosphere"}, headers=auth(admin_token)
    ).json()["items"][0]["id"]

    # Agent1 sees P1 doc, never global doc.
    assert client.get(f"/api/mc/knowledge/{p1_doc_id}", headers=auth(agent1_token)).status_code == 200
    assert client.get(f"/api/mc/knowledge/{global_doc['id']}", headers=auth(agent1_token)).status_code == 404

    # Agent1 cannot edit/delete a doc it didn't author -> 403.
    assert (
        client.patch(
            f"/api/mc/knowledge/{p1_doc_id}", json={"title": "Hijack"}, headers=auth(agent1_token)
        ).status_code
        == 403
    )
    assert client.delete(f"/api/mc/knowledge/{p1_doc_id}", headers=auth(agent1_token)).status_code == 403

    # Agent2 (P2) cannot GET/PATCH/DELETE P1 doc -> 404 non-disclosure.
    assert client.get(f"/api/mc/knowledge/{p1_doc_id}", headers=auth(agent2_token)).status_code == 404
    assert (
        client.patch(
            f"/api/mc/knowledge/{p1_doc_id}", json={"title": "Nope"}, headers=auth(agent2_token)
        ).status_code
        == 404
    )
    assert client.delete(f"/api/mc/knowledge/{p1_doc_id}", headers=auth(agent2_token)).status_code == 404
    assert client.get(f"/api/mc/knowledge/{global_doc['id']}", headers=auth(agent2_token)).status_code == 404

    # Agent2 list & filtered list never include P1 or global docs.
    listed = client.get("/api/mc/knowledge", headers=auth(agent2_token)).json()
    assert listed["total"] == 0
    assert client.get(
        "/api/mc/knowledge", params={"project_id": p1["id"]}, headers=auth(agent2_token)
    ).status_code == 404

    # Search never leaks P1 or global content to agent2.
    for q in ("magnetosphere", "stardust", "P1", "Global"):
        s = client.get("/api/mc/knowledge/search", params={"q": q}, headers=auth(agent2_token))
        assert s.status_code == 200
        assert s.json()["total"] == 0
        assert s.json()["items"] == []
    # Non-member project filter in search -> 404.
    assert client.get(
        "/api/mc/knowledge/search",
        params={"q": "magnetosphere", "project_id": p1["id"]},
        headers=auth(agent2_token),
    ).status_code == 404

    # Graph excludes P1 project/doc/memory and global memory; includes P2.
    graph = client.get("/api/mc/knowledge-graph", headers=auth(agent2_token)).json()
    node_ids = {n["id"] for n in graph["nodes"]}
    assert f"project:{p2['id']}" in node_ids
    assert f"project:{p1['id']}" not in node_ids
    assert f"doc:{p1_doc_id}" not in node_ids
    assert f"mem:{m1_id}" not in node_ids
    assert f"mem:{m2_id}" in node_ids
    assert "mem:" + mg.id not in node_ids
    for node in graph["nodes"]:
        assert "magnetosphere" not in node["label"].lower() or node["kind"] == "memory" and node["project_id"] == p2["id"]
    for edge in graph["edges"]:
        assert edge["source"] in node_ids and edge["target"] in node_ids

    # Human graph DOES include global memory and global doc nodes.
    human_graph = client.get("/api/mc/knowledge-graph", headers=auth(admin_token)).json()
    human_node_ids = {n["id"] for n in human_graph["nodes"]}
    assert f"doc:{global_doc['id']}" in human_node_ids
    assert f"mem:{mg.id}" in human_node_ids


def test_agent_create_rules_and_own_authoring(client):
    admin_token = _admin(client)
    p2 = create_project(client, admin_token, name="Project Two")

    # Global create by agent -> 403.
    _, agent_token = _make_agent(
        client, admin_token, "Writer", ["tasks:read", "tasks:write"], [p2["id"]]
    )
    resp = client.post(
        "/api/mc/knowledge",
        json={"title": "Global attempt", "body_markdown": "Should fail"},
        headers=auth(agent_token),
    )
    assert resp.status_code == 403

    # Non-member project create -> 404 (validated via get_project_for_principal).
    other = create_project(client, admin_token, name="Other Project")
    resp = client.post(
        "/api/mc/knowledge",
        json={"title": "Other", "body_markdown": "Body", "project_id": other["id"]},
        headers=auth(agent_token),
    )
    assert resp.status_code == 404

    # Agent without tasks:write -> 403 on create/PATCH/DELETE, can read with tasks:read.
    _, read_only_token = _make_agent(client, admin_token, "Reader", ["tasks:read"], [p2["id"]])
    own = _create_doc(client, agent_token, "Agent Note", "Written by agent in P2", project_id=p2["id"])
    assert (
        client.post(
            "/api/mc/knowledge",
            json={"title": "RO", "body_markdown": "Body", "project_id": p2["id"]},
            headers=auth(read_only_token),
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/mc/knowledge/{own['id']}", json={"title": "Nope"}, headers=auth(read_only_token)
        ).status_code
        == 403
    )
    assert client.delete(f"/api/mc/knowledge/{own['id']}", headers=auth(read_only_token)).status_code == 403

    # Agent can edit and delete its own doc in its member project.
    patched = client.patch(
        f"/api/mc/knowledge/{own['id']}",
        json={"title": "Agent Note v2", "tags": ["a"]},
        headers=auth(agent_token),
    )
    assert patched.status_code == 200
    assert patched.json()["title"] == "Agent Note v2"
    assert patched.json()["tags"] == ["a"]
    assert client.delete(f"/api/mc/knowledge/{own['id']}", headers=auth(agent_token)).status_code == 204

    # Human user can edit/delete agent's visible doc in that project (recreate).
    own2 = _create_doc(client, agent_token, "Agent Note 2", "More text", project_id=p2["id"])
    assert (
        client.patch(
            f"/api/mc/knowledge/{own2['id']}", json={"title": "Admin Edit"}, headers=auth(admin_token)
        ).status_code
        == 200
    )
    assert client.delete(f"/api/mc/knowledge/{own2['id']}", headers=auth(admin_token)).status_code == 204


def test_agent_without_read_scope_gets_403(client):
    admin_token = _admin(client)
    p = create_project(client, admin_token, name="Scoped")
    doc = _create_doc(client, admin_token, "Doc", "Body", project_id=p["id"])
    _, token = _make_agent(client, admin_token, "NoRead", ["tasks:write"], [p["id"]])
    assert client.get("/api/mc/knowledge", headers=auth(token)).status_code == 403
    assert client.get("/api/mc/knowledge/search", params={"q": "Doc"}, headers=auth(token)).status_code == 403
    assert client.get("/api/mc/knowledge-graph", headers=auth(token)).status_code == 403
    assert client.get(f"/api/mc/knowledge/{doc['id']}", headers=auth(token)).status_code == 403
