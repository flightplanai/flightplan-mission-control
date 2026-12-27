"""Tests for W36 hybrid local memory & knowledge retrieval."""

from __future__ import annotations

import math

from app.database import SessionLocal
from app.models import AuditEvent
from app.models_knowledge import KnowledgeDoc
from app.models_memory_models import MemoryItem
from app.models_vector_memory import VectorEmbedding
from app.services_vector_memory import (
    cosine_sim,
    embed_text,
    pack_vector,
    unpack_vector,
    vectorize_text,
)
from sqlalchemy import select

from .helpers import (
    auth,
    create_agent,
    create_project,
    issue_token,
    setup_admin,
)

BASE = "/api/mc/memory/vector"


def _seed_workspace(client):
    admin_token = setup_admin(client)["token"]
    p1 = create_project(client, admin_token, "Helios Ops")
    p2 = create_project(client, admin_token, "Mercury Vault")

    a1 = create_agent(
        client, admin_token, "AgentP1", project_ids=[p1["id"]], scopes=["tasks:read"]
    )
    a1_token = issue_token(client, admin_token, a1["id"], {"scopes": ["tasks:read"]})["token"]
    a2 = create_agent(
        client, admin_token, "AgentP2", project_ids=[p2["id"]], scopes=["tasks:read"]
    )
    a2_token = issue_token(client, admin_token, a2["id"], {"scopes": ["tasks:read"]})["token"]

    r = client.post(
        "/api/mc/knowledge",
        json={
            "title": "Hyperion Canary Runbook",
            "body_markdown": (
                "HeliosCanary BlueGreen deployment checklist for canary tokens, "
                "rollout verification, and progressive traffic shifting."
            ),
            "project_id": p1["id"],
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    p1_doc = r.json()

    r = client.post(
        "/api/mc/knowledge",
        json={
            "title": "Rogue Vault Secret",
            "body_markdown": "Confidential MercuryVaultSecret blueprint for offsite escrow keys.",
            "project_id": p2["id"],
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    p2_doc = r.json()

    r = client.post(
        "/api/mc/knowledge",
        json={
            "title": "Workspace Global Handbook",
            "body_markdown": "WorkspaceGlobalOnlyToken onboarding guidelines for all staff.",
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    global_doc = r.json()

    r = client.post(
        "/api/mc/memory",
        json={
            "kind": "context",
            "content": "HeliosCanary rollout preference: verify canary metrics before full promotion.",
            "project_id": p1["id"],
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    p1_mem = r.json()

    r = client.post(
        "/api/mc/memory",
        json={
            "kind": "preference",
            "content": "MercuryVaultSecret memory note about escrow rotation cadence.",
            "project_id": p2["id"],
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    p2_mem = r.json()

    r = client.post(
        "/api/mc/memory",
        json={
            "kind": "preference",
            "content": "WorkspaceGlobalOnlyToken global rule: every deploy requires a change ticket.",
        },
        headers=auth(admin_token),
    )
    assert r.status_code == 201, r.text
    global_mem = r.json()

    return {
        "admin_token": admin_token,
        "p1": p1,
        "p2": p2,
        "a1": a1,
        "a1_token": a1_token,
        "a2": a2,
        "a2_token": a2_token,
        "p1_doc": p1_doc,
        "p2_doc": p2_doc,
        "global_doc": global_doc,
        "p1_mem": p1_mem,
        "p2_mem": p2_mem,
        "global_mem": global_mem,
    }


# ---------------------------------------------------------------------------
# Pure vectorizer & FTS unit tests
# ---------------------------------------------------------------------------


def test_pack_unpack_roundtrip_and_l2_norm():
    vec = embed_text("blue-green canary rollout verification")
    assert len(vec) == 256
    norm = math.sqrt(sum(v * v for v in vec))
    assert abs(norm - 1.0) < 1e-9

    packed = pack_vector(vec)
    assert isinstance(packed, bytes) and len(packed) == 256 * 4
    unpacked = unpack_vector(packed)
    assert max(abs(a - b) for a, b in zip(vec, unpacked)) < 1e-5

    # Deterministic across calls
    assert embed_text("blue-green canary rollout verification") == vec
    assert vectorize_text("canary deployment") == embed_text("canary deployment")


def test_vectorizer_semantic_similarity_sanity():
    target = embed_text("blue-green canary rollout")
    related = embed_text("canary deployment rollout")
    unrelated = embed_text("banana bread sourdough recipe")
    assert cosine_sim(target, related) > cosine_sim(target, unrelated)
    assert cosine_sim(target, related) > 0.1


# ---------------------------------------------------------------------------
# Endpoints, auth, and project isolation
# ---------------------------------------------------------------------------


def test_reindex_human_only_dedupe_and_audit(client):
    env = _seed_workspace(client)
    admin = auth(env["admin_token"])
    a1 = auth(env["a1_token"])

    r = client.post(f"{BASE}/reindex", json={}, headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["backend"] == "local-hash"
    assert body["dim"] == 256
    assert body["indexed"] >= 5
    assert body["removed"] == 0

    # Unchanged text_hash means second run skips recomputation.
    r2 = client.post(f"{BASE}/reindex", headers=admin)
    assert r2.status_code == 200
    assert r2.json()["updated"] == 0
    assert r2.json()["unchanged"] >= 5

    # Optional body and source filter + extra field rejection
    r3 = client.post(f"{BASE}/reindex", json={"source": "knowledge"}, headers=admin)
    assert r3.status_code == 200
    r4 = client.post(f"{BASE}/reindex", json={"source": "bogus"}, headers=admin)
    assert r4.status_code == 422
    r5 = client.post(f"{BASE}/reindex", json={"base_url": "http://evil"}, headers=admin)
    assert r5.status_code == 422

    # Agents forbidden (even admin-like scopes)
    assert client.post(f"{BASE}/reindex", json={}, headers=a1).status_code == 403

    db = SessionLocal()
    try:
        audits = db.scalars(select(AuditEvent).where(AuditEvent.action == "vector.reindexed")).all()
        assert audits
        assert all("MercuryVaultSecret" not in (a.summary or "") for a in audits)
        assert all("MercuryVaultSecret" not in str(a.event_metadata or "") for a in audits)
    finally:
        db.close()


def test_human_search_global_visibility_and_excerpt(client):
    env = _seed_workspace(client)
    admin = auth(env["admin_token"])

    r = client.get(f"{BASE}/search", params={"q": "Helios canary", "mode": "hybrid"}, headers=admin)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["total"] >= 1
    assert all(item["score"] > 0 for item in data["results"])
    ids = {item["id"] for item in data["results"]}
    assert env["p1_doc"]["id"] in ids or env["p1_mem"]["id"] in ids
    for item in data["results"]:
        assert set(item.keys()) == {
            "source_type", "id", "title", "excerpt", "project_id",
            "project_name", "score", "fts_score", "vector_score", "kind",
        }
        assert len(item["excerpt"]) <= 240

    # Global memory visible to human with project_name == "Workspace"
    rg = client.get(f"{BASE}/search", params={"q": "WorkspaceGlobalOnlyToken"}, headers=admin)
    assert rg.status_code == 200
    g_results = rg.json()["results"]
    assert any(i["id"] == env["global_mem"]["id"] and i["project_name"] == "Workspace" for i in g_results)
    assert any(i["id"] == env["global_doc"]["id"] for i in g_results)


def test_agent_cross_project_and_global_isolation(client):
    env = _seed_workspace(client)
    a1 = auth(env["a1_token"])
    admin = auth(env["admin_token"])

    # Human pre-indexes everything (populates P2 + global embeddings too).
    assert client.post(f"{BASE}/reindex", json={}, headers=admin).status_code == 200

    r = client.get(f"{BASE}/search", params={"q": "MercuryVaultSecret"}, headers=a1)
    assert r.status_code == 200
    assert r.json()["total"] == 0
    assert "Rogue Vault Secret" not in r.text
    assert "blueprint" not in r.text

    # Non-member project_id query param -> 404 (never 200 empty or leak).
    r404 = client.get(
        f"{BASE}/search",
        params={"q": "MercuryVaultSecret", "project_id": env["p2"]["id"]},
        headers=a1,
    )
    assert r404.status_code == 404
    # Nonexistent project_id -> 404 for both agent and human
    assert client.get(
        f"{BASE}/search", params={"q": "canary", "project_id": "no-such-project"}, headers=a1
    ).status_code == 404
    assert client.get(
        f"{BASE}/search", params={"q": "canary", "project_id": "no-such-project"}, headers=admin
    ).status_code == 404

    # Agent A1 CAN find own project's items via agent bearer token.
    own = client.get(f"{BASE}/search", params={"q": "HeliosCanary", "mode": "hybrid"}, headers=a1)
    assert own.status_code == 200
    own_ids = {i["id"] for i in own.json()["results"]}
    assert env["p1_doc"]["id"] in own_ids or env["p1_mem"]["id"] in own_ids
    assert all(i["project_id"] == env["p1"]["id"] for i in own.json()["results"])

    # Agent NEVER sees global memory OR global knowledge docs (even after reindex).
    for q in ("WorkspaceGlobalOnlyToken", "onboarding guidelines", "change ticket"):
        gr = client.get(f"{BASE}/search", params={"q": q, "mode": "fts"}, headers=a1)
        assert gr.status_code == 200
        assert gr.json()["total"] == 0, gr.text
        gv = client.get(f"{BASE}/search", params={"q": q, "mode": "vector"}, headers=a1)
        assert gv.status_code == 200
        assert all(i["project_id"] is not None for i in gv.json()["results"])

    # Status count scoped to agent's visible items only
    st_human = client.get(f"{BASE}/status", headers=admin).json()
    st_agent = client.get(f"{BASE}/status", headers=a1).json()
    assert st_agent["backend"] == "local-hash"
    assert st_agent["dim"] == 256
    assert st_agent["mode_weights"] == {"fts": 0.5, "vector": 0.5}
    assert 0 < st_agent["indexed_count"] < st_human["indexed_count"]

    # Agent status without reindex on fresh DB still 200 with zero count
    st_fresh = client.get(f"{BASE}/status", headers=auth(env["a2_token"]))
    assert st_fresh.status_code == 200


def test_auto_index_new_and_stale_rows_without_cross_project_deletion(client):
    env = _seed_workspace(client)
    a1 = auth(env["a1_token"])
    admin = auth(env["admin_token"])

    # Human reindex populates P2 embeddings.
    client.post(f"{BASE}/reindex", json={}, headers=admin)

    db = SessionLocal()
    try:
        p2_doc_count_before = db.query(VectorEmbedding).filter_by(source_type="knowledge").count()
        mem = MemoryItem(
            kind="context",
            project_id=env["p1"]["id"],
            content="ZephyrQuartzPilot emergency rollback procedure for orbital relays.",
            tags=[],
            archived=False,
            created_by=env["admin_token"][:8],
        )
        db.add(mem)
        db.commit()
        mid = mem.id
    finally:
        db.close()

    # Brand-new ORM memory found WITHOUT calling /reindex.
    r = client.get(f"{BASE}/search", params={"q": "ZephyrQuartzPilot rollback"}, headers=a1)
    assert r.status_code == 200
    assert any(i["id"] == mid for i in r.json()["results"]), r.text

    # Stale text_hash recomputed automatically on next search.
    db = SessionLocal()
    try:
        m = db.get(MemoryItem, mid)
        m.content = "NebulaTungstenHalo revised playbook replaces prior protocol."
        db.commit()
        p2_count_after_a1 = db.query(VectorEmbedding).filter_by(source_type="knowledge").count()
        # A1 search never deletes other projects' embeddings.
        assert p2_count_after_a1 >= p2_doc_count_before
    finally:
        db.close()

    r2 = client.get(f"{BASE}/search", params={"q": "NebulaTungstenHalo"}, headers=a1)
    assert r2.status_code == 200
    matches = [i for i in r2.json()["results"] if i["id"] == mid]
    assert matches and "NebulaTungstenHalo" in matches[0]["excerpt"]

    # Confirm A1 never deleted P2 embeddings during its searches.
    db = SessionLocal()
    try:
        p2_emb = db.scalars(
            select(VectorEmbedding).where(VectorEmbedding.project_id == env["p2"]["id"])
        ).all()
        assert len(p2_emb) >= 2
    finally:
        db.close()


def test_modes_weights_thresholds_and_validation(client):
    env = _seed_workspace(client)
    admin = auth(env["admin_token"])

    q = "HeliosCanary canary rollout"
    r_fts = client.get(f"{BASE}/search", params={"q": q, "mode": "fts"}, headers=admin)
    r_vec = client.get(f"{BASE}/search", params={"q": q, "mode": "vector"}, headers=admin)
    r_h0 = client.get(
        f"{BASE}/search", params={"q": q, "mode": "hybrid", "vector_weight": 0.0}, headers=admin
    )
    r_h1 = client.get(
        f"{BASE}/search", params={"q": q, "mode": "hybrid", "vector_weight": 1.0}, headers=admin
    )
    for r in (r_fts, r_vec, r_h0, r_h1):
        assert r.status_code == 200, r.text
        assert r.json()["total"] >= 1

    assert r_fts.json()["results"][0]["id"] == r_h0.json()["results"][0]["id"]
    assert r_vec.json()["results"][0]["id"] == r_h1.json()["results"][0]["id"]

    # Source filter
    r_k = client.get(
        f"{BASE}/search", params={"q": q, "source": "knowledge"}, headers=admin
    )
    assert r_k.status_code == 200
    assert all(i["source_type"] == "knowledge" for i in r_k.json()["results"])

    # Parameter validation -> 422
    assert client.get(f"{BASE}/search", params={"q": ""}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "vector_weight": 1.5}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "vector_weight": -0.1}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "mode": "magic"}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "source": "files"}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "limit": 0}, headers=admin).status_code == 422
    assert client.get(f"{BASE}/search", params={"q": "ok", "limit": 51}, headers=admin).status_code == 422

    # Malformed / adversarial FTS input never raises 500.
    for bad_q in ['""" OR ( NEAR / *', "(((", 'foo" AND "bar', "***", "😀🔥✨", "x" * 300]:
        for mode in ("hybrid", "fts", "vector"):
            rb = client.get(
                f"{BASE}/search", params={"q": bad_q, "mode": mode}, headers=admin
            )
            assert rb.status_code == 200, f"{bad_q!r} {mode}: {rb.text}"


def test_archived_and_deleted_cleanup_via_reindex(client):
    env = _seed_workspace(client)
    admin = auth(env["admin_token"])
    a1 = auth(env["a1_token"])

    client.post(f"{BASE}/reindex", json={}, headers=admin)
    mid = env["p1_mem"]["id"]

    r = client.get(f"{BASE}/search", params={"q": "HeliosCanary rollout preference"}, headers=a1)
    assert any(i["id"] == mid for i in r.json()["results"])

    db = SessionLocal()
    try:
        m = db.get(MemoryItem, mid)
        m.archived = True
        db.commit()
    finally:
        db.close()

    # Not returned by search even before reindex (SQL archived filter).
    r2 = client.get(f"{BASE}/search", params={"q": "HeliosCanary rollout preference"}, headers=a1)
    assert not any(i["id"] == mid for i in r2.json()["results"])

    # /reindex deletes stale embedding of archived row; leaves P2 untouched.
    rr = client.post(f"{BASE}/reindex", json={"source": "memory"}, headers=admin)
    assert rr.status_code == 200
    assert rr.json()["removed"] >= 1
    db = SessionLocal()
    try:
        assert db.scalars(
            select(VectorEmbedding).where(
                VectorEmbedding.source_type == "memory",
                VectorEmbedding.entity_id == mid,
            )
        ).first() is None
        assert db.scalars(
            select(VectorEmbedding).where(VectorEmbedding.project_id == env["p2"]["id"])
        ).first() is not None
    finally:
        db.close()

    # Deleted knowledge doc cleaned up by reindex source=knowledge
    did = env["p1_doc"]["id"]
    db = SessionLocal()
    try:
        d = db.get(KnowledgeDoc, did)
        db.delete(d)
        db.commit()
    finally:
        db.close()
    rk = client.post(f"{BASE}/reindex", json={"source": "knowledge"}, headers=admin)
    assert rk.status_code == 200
    assert rk.json()["removed"] >= 1
