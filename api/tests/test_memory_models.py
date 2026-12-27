"""Tests for Tier 3.11 workspace memory, BYOK provider profiles, and Tier 3.10 model policy."""

from __future__ import annotations

import json

from app.database import SessionLocal
from app.models_memory_models import ProviderProfile

from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    issue_token,
    setup_admin,
)


def _make_agent(client, admin_token: str, name: str = "Scout", project_ids=None, scopes=None, **extra):
    agent = create_agent(
        client,
        admin_token,
        name=name,
        project_ids=project_ids or [],
        scopes=scopes or ["tasks:read", "messages:read", "messages:write"],
        **extra,
    )
    token_payload: dict = {}
    if scopes is not None:
        token_payload["scopes"] = scopes
    tok = issue_token(client, admin_token, agent["id"], token_payload or None)
    return agent, tok["token"]


def _post_memory(client, token: str, content: str = "Use concise answers", **extra):
    payload = {"kind": "preference", "content": content, **extra}
    resp = client.post("/api/mc/memory", json=payload, headers=auth(token))
    assert resp.status_code == 201, resp.text
    return resp.json()


# ===========================================================================
# 1. Workspace memory
# ===========================================================================


def test_memory_create_list_and_context(client):
    setup = setup_admin(client)
    token = setup["token"]
    empty = client.get("/api/mc/memory/context", headers=auth(token))
    assert empty.status_code == 200
    assert empty.json() == {"context_text": "", "items": [], "count": 0}

    created = _post_memory(
        client, token, "  Prefer Python 3.12  ", kind="preference", tags=[" style ", "python"], pinned=True
    )
    assert created["content"] == "Prefer Python 3.12"
    assert created["tags"] == ["style", "python"]
    assert created["pinned"] is True
    assert created["source"] == "user:admin@example.com"

    listing = client.get("/api/mc/memory", headers=auth(token))
    assert listing.status_code == 200
    assert listing.json()["total"] == 1
    assert listing.json()["items"][0]["id"] == created["id"]

    ctx = client.get("/api/mc/memory/context", headers=auth(token)).json()
    assert ctx["context_text"] == "PREFERENCES:\n- Prefer Python 3.12"
    assert ctx["count"] == 1
    assert len(ctx["items"]) == 1


def test_memory_validation_invalid_kind_and_content(client):
    token = setup_admin(client)["token"]
    assert (
        client.post("/api/mc/memory", json={"kind": "note", "content": "hi"}, headers=auth(token)).status_code
        == 422
    )
    assert (
        client.post("/api/mc/memory", json={"kind": "fact", "content": "   \n\t "}, headers=auth(token)).status_code
        == 422
    )
    assert (
        client.post("/api/mc/memory", json={"kind": "fact", "content": "x" * 2001}, headers=auth(token)).status_code
        == 422
    )
    # Boundary 2000 chars succeeds.
    ok = client.post("/api/mc/memory", json={"kind": "fact", "content": "x" * 2000}, headers=auth(token))
    assert ok.status_code == 201


def test_memory_tags_limits(client):
    token = setup_admin(client)["token"]
    assert (
        client.post(
            "/api/mc/memory",
            json={"kind": "fact", "content": "tags", "tags": [f"t{i}" for i in range(11)]},
            headers=auth(token),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/memory",
            json={"kind": "fact", "content": "tag", "tags": ["x" * 41]},
            headers=auth(token),
        ).status_code
        == 422
    )


def test_memory_global_vs_project_scope_and_no_cross_project_leak(client):
    token = setup_admin(client)["token"]
    p1 = create_project(client, token, name="Alpha")
    p2 = create_project(client, token, name="Beta")

    _post_memory(client, token, "Global style rule", kind="preference")
    _post_memory(client, token, "Alpha secret plan", kind="decision", project_id=p1["id"])
    _post_memory(client, token, "Beta secret plan", kind="fact", project_id=p2["id"])

    ctx_p1 = client.get(f"/api/mc/memory/context?project_id={p1['id']}", headers=auth(token)).json()
    assert "Global style rule" in ctx_p1["context_text"]
    assert "Alpha secret plan" in ctx_p1["context_text"]
    assert "Beta secret plan" not in ctx_p1["context_text"]
    assert ctx_p1["count"] == 2

    ctx_p2 = client.get(f"/api/mc/memory/context?project_id={p2['id']}", headers=auth(token)).json()
    assert "Alpha secret plan" not in ctx_p2["context_text"]
    assert "Beta secret plan" in ctx_p2["context_text"]

    ctx_global = client.get("/api/mc/memory/context", headers=auth(token)).json()
    assert "Global style rule" in ctx_global["context_text"]
    assert "Alpha secret plan" not in ctx_global["context_text"]
    assert "Beta secret plan" not in ctx_global["context_text"]


def test_memory_pinned_and_section_order(client):
    token = setup_admin(client)["token"]
    _post_memory(client, token, "fact unpinned", kind="fact")
    _post_memory(client, token, "context item", kind="context")
    _post_memory(client, token, "decision item", kind="decision")
    _post_memory(client, token, "fact pinned", kind="fact", pinned=True)
    _post_memory(client, token, "preference item", kind="preference")

    data = client.get("/api/mc/memory/context", headers=auth(token)).json()
    text = data["context_text"]
    positions = [text.index(h) for h in ("PREFERENCES:", "DECISIONS:", "FACTS:", "CONTEXT:")]
    assert positions == sorted(positions)
    # Pinned fact appears before unpinned fact inside FACTS section.
    assert text.index("- fact pinned") < text.index("- fact unpinned")


def test_memory_context_budget_and_item_count_match(client):
    token = setup_admin(client)["token"]
    for i in range(30):
        _post_memory(
            client,
            token,
            f"Memory number {i} " + "lorem ipsum dolor sit amet " * 8,
            kind=["fact", "context", "decision", "preference"][i % 4],
        )
    data = client.get("/api/mc/memory/context", headers=auth(token)).json()
    text = data["context_text"]
    assert len(text) <= 2000
    assert 0 < data["count"] < 30
    assert data["count"] == len(data["items"])
    bullet_lines = [line for line in text.splitlines() if line.startswith("- ")]
    assert len(bullet_lines) == data["count"]
    assert len({item["id"] for item in data["items"]}) == data["count"]


def test_memory_archived_excluded_and_restorable(client):
    token = setup_admin(client)["token"]
    mem = _post_memory(client, token, "Archive me", kind="fact")
    patched = client.patch(
        f"/api/mc/memory/{mem['id']}", json={"archived": True}, headers=auth(token)
    )
    assert patched.status_code == 200
    assert patched.json()["archived"] is True

    assert client.get("/api/mc/memory", headers=auth(token)).json()["total"] == 0
    assert client.get("/api/mc/memory/context", headers=auth(token)).json()["count"] == 0

    with_arch = client.get("/api/mc/memory?archived=true", headers=auth(token)).json()
    assert with_arch["total"] == 1

    restored = client.patch(
        f"/api/mc/memory/{mem['id']}", json={"archived": False}, headers=auth(token)
    ).json()
    assert restored["archived"] is False
    assert client.get("/api/mc/memory/context", headers=auth(token)).json()["count"] == 1


def test_memory_search_case_insensitive_and_literal_percent(client):
    token = setup_admin(client)["token"]
    _post_memory(client, token, "50% discount for students", kind="fact")
    _post_memory(client, token, "5050 lottery number", kind="fact")

    r1 = client.get("/api/mc/memory?q=discount", headers=auth(token)).json()
    assert r1["total"] == 1 and r1["items"][0]["content"].startswith("50%")

    r2 = client.get("/api/mc/memory?q=DISCOUNT", headers=auth(token)).json()
    assert r2["total"] == 1

    r3 = client.get("/api/mc/memory", params={"q": "%"}, headers=auth(token)).json()
    assert r3["total"] == 1
    assert r3["items"][0]["content"] == "50% discount for students"

    r4 = client.get("/api/mc/memory", params={"q": "_"}, headers=auth(token)).json()
    assert r4["total"] == 0


def test_memory_agent_ownership_edit_and_delete_rules(client):
    token = setup_admin(client)["token"]
    proj = client.post("/api/mc/projects", json={"name": "Memory owners"}, headers=auth(token)).json()
    _, tok_a = _make_agent(client, token, name="AgentA", project_ids=[proj["id"]])
    _, tok_b = _make_agent(client, token, name="AgentB", project_ids=[proj["id"]])

    mem_a = _post_memory(client, tok_a, "Agent A discovered a fact", kind="fact", project_id=proj["id"])
    assert mem_a["source"].startswith("agent:")

    # Spoofed source is ignored on create.
    spoofed = client.post(
        "/api/mc/memory",
        json={"kind": "fact", "content": "spoof check", "source": "user:admin@example.com", "project_id": proj["id"]},
        headers=auth(tok_a),
    ).json()
    assert spoofed["source"].startswith("agent:")

    # Agent B cannot edit or delete Agent A's memory.
    assert (
        client.patch(
            f"/api/mc/memory/{mem_a['id']}", json={"content": "hijack"}, headers=auth(tok_b)
        ).status_code
        == 403
    )
    assert client.delete(f"/api/mc/memory/{mem_a['id']}", headers=auth(tok_b)).status_code == 403

    # Agent A CAN edit its own.
    assert (
        client.patch(
            f"/api/mc/memory/{mem_a['id']}", json={"content": "Agent A updated"}, headers=auth(tok_a)
        ).status_code
        == 200
    )

    # Human operator CAN edit and delete.
    human_patch = client.patch(
        f"/api/mc/memory/{mem_a['id']}", json={"pinned": True}, headers=auth(token)
    )
    assert human_patch.status_code == 200 and human_patch.json()["pinned"] is True
    assert client.delete(f"/api/mc/memory/{mem_a['id']}", headers=auth(token)).status_code == 204


def test_memory_agent_scopes_and_project_visibility(client):
    token = setup_admin(client)["token"]
    p1 = create_project(client, token, name="MemberProj")
    p2 = create_project(client, token, name="ForeignProj")
    _post_memory(client, token, "Foreign project note", kind="fact", project_id=p2["id"])

    _, tok_agent = _make_agent(client, token, name="Scoped", project_ids=[p1["id"]])
    _make_agent(client, token, name="NoWrite", scopes=["tasks:read", "messages:read"])
    agent_no_write = client.get("/api/mc/agents", headers=auth(token)).json()["items"]
    nw = next(a for a in agent_no_write if a["name"] == "NoWrite")
    tok_nw = issue_token(client, token, nw["id"], {"scopes": ["tasks:read", "messages:read"]})["token"]

    # Missing messages:write -> 403 on POST.
    assert (
        client.post(
            "/api/mc/memory", json={"kind": "fact", "content": "nope"}, headers=auth(tok_nw)
        ).status_code
        == 403
    )

    # Foreign project_id -> 404 on POST, list filter, and context.
    assert (
        client.post(
            "/api/mc/memory",
            json={"kind": "fact", "content": "leak", "project_id": p2["id"]},
            headers=auth(tok_agent),
        ).status_code
        == 404
    )
    assert client.get(f"/api/mc/memory?project_id={p2['id']}", headers=auth(tok_agent)).status_code == 404
    assert client.get(f"/api/mc/memory/context?project_id={p2['id']}", headers=auth(tok_agent)).status_code == 404

    # Agent list only sees global + member project memories, never p2's.
    listing = client.get("/api/mc/memory", headers=auth(tok_agent)).json()
    contents = [m["content"] for m in listing["items"]]
    assert "Foreign project note" not in contents

    # Member user CAN create and edit memories.
    member_login = create_member(client)
    member_tok = member_login["token"]
    mem_mem = _post_memory(client, member_tok, "Member project memory", kind="context", project_id=p1["id"])
    assert client.patch(
        f"/api/mc/memory/{mem_mem['id']}", json={"pinned": True}, headers=auth(member_tok)
    ).status_code == 200


def test_memory_audit_events_have_no_full_content_and_unauth_401(client):
    token = setup_admin(client)["token"]
    long_content = "Z" * 1500
    _post_memory(client, token, long_content)

    audit = client.get("/api/mc/audit?limit=100", headers=auth(token))
    assert audit.status_code == 200
    assert "memory.created" in [e["action"] for e in audit.json()["items"]]
    assert long_content not in audit.text

    assert client.get("/api/mc/memory").status_code == 401
    assert client.get("/api/mc/memory/context").status_code == 401
    assert client.post("/api/mc/memory", json={"kind": "fact", "content": "x"}).status_code == 401


def test_memory_pagination_and_kind_filter(client):
    token = setup_admin(client)["token"]
    for i in range(5):
        _post_memory(client, token, f"fact {i}", kind="fact")
    page = client.get("/api/mc/memory?limit=2&offset=2", headers=auth(token)).json()
    assert page["total"] == 5
    assert len(page["items"]) == 2
    by_kind = client.get("/api/mc/memory?kind=fact", headers=auth(token)).json()
    assert by_kind["total"] == 5
    assert client.get("/api/mc/memory?kind=bogus", headers=auth(token)).status_code == 422


# ===========================================================================
# 2. BYOK provider profiles (write-only secrets)
# ===========================================================================


def test_provider_profile_secret_never_returned_or_audited_or_exported(client):
    token = setup_admin(client)["token"]
    secret = "sk-test-supersecret-1234567890"
    resp = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Production OpenAI", "provider": "openai", "secret": secret},
        headers=auth(token),
    )
    assert resp.status_code == 201
    assert secret not in resp.text
    body = resp.json()
    assert body["has_secret"] is True
    assert body["secret_last_four"] == "7890"
    assert body["base_url"] == "https://api.openai.com/v1"
    assert "secret" not in body and "secret_value" not in body

    # Stored in DB for backend use.
    db = SessionLocal()
    try:
        row = db.get(ProviderProfile, body["id"])
        assert row is not None and row.secret_value == secret
    finally:
        db.close()

    # GET list & detail never expose the secret.
    listing = client.get("/api/mc/provider-profiles", headers=auth(token))
    assert listing.status_code == 200 and listing.json()["total"] == 1
    assert secret not in listing.text and "secret_value" not in listing.text

    detail = client.get(f"/api/mc/provider-profiles/{body['id']}", headers=auth(token))
    assert detail.status_code == 200
    assert secret not in detail.text

    # Audit list and workspace export never contain raw secret.
    audit = client.get("/api/mc/audit?limit=200", headers=auth(token))
    assert audit.status_code == 200
    assert secret not in audit.text

    export = client.get("/api/mc/export", headers=auth(token))
    assert export.status_code == 200
    assert "sk-test-supersecret" not in export.text
    assert secret not in export.text


def test_provider_profile_rotation_and_omitted_secret_keeps_existing(client):
    token = setup_admin(client)["token"]
    created = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Anthropic main", "provider": "anthropic", "secret": "sk-ant-old-111122223333"},
        headers=auth(token),
    ).json()
    assert created["secret_last_four"] == "3333"

    # PATCH label only -> secret untouched, last_four unchanged.
    patched = client.patch(
        f"/api/mc/provider-profiles/{created['id']}",
        json={"label": "Anthropic renamed"},
        headers=auth(token),
    )
    assert patched.status_code == 200
    assert patched.json()["label"] == "Anthropic renamed"
    assert patched.json()["secret_last_four"] == "3333"

    db = SessionLocal()
    try:
        assert db.get(ProviderProfile, created["id"]).secret_value == "sk-ant-old-111122223333"
    finally:
        db.close()

    # Rotate secret -> last_four changes, label kept.
    rotated = client.patch(
        f"/api/mc/provider-profiles/{created['id']}",
        json={"secret": "sk-ant-new-999988887777"},
        headers=auth(token),
    )
    assert rotated.status_code == 200
    assert rotated.json()["label"] == "Anthropic renamed"
    assert rotated.json()["secret_last_four"] == "7777"
    assert "sk-ant-new" not in rotated.text
    db = SessionLocal()
    try:
        assert db.get(ProviderProfile, created["id"]).secret_value == "sk-ant-new-999988887777"
    finally:
        db.close()


def test_provider_profile_permissions_member_vs_admin_and_agent(client):
    admin_tok = setup_admin(client)["token"]
    created = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Admin key", "provider": "openai", "secret": "sk-member-test-1234"},
        headers=auth(admin_tok),
    ).json()

    member_tok = create_member(client)["token"]
    # Member can list & get without secret, cannot create/patch/delete.
    listing = client.get("/api/mc/provider-profiles", headers=auth(member_tok))
    assert listing.status_code == 200
    assert "sk-member-test-1234" not in listing.text
    assert client.get(f"/api/mc/provider-profiles/{created['id']}", headers=auth(member_tok)).status_code == 200

    assert (
        client.post(
            "/api/mc/provider-profiles",
            json={"label": "Nope", "provider": "openai", "secret": "sk-x-123456"},
            headers=auth(member_tok),
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/mc/provider-profiles/{created['id']}", json={"label": "x"}, headers=auth(member_tok)
        ).status_code
        == 403
    )
    assert client.delete(f"/api/mc/provider-profiles/{created['id']}", headers=auth(member_tok)).status_code == 403

    # Agent tokens rejected on profile endpoints.
    _, agent_tok = _make_agent(client, admin_tok)
    assert client.get("/api/mc/provider-profiles", headers=auth(agent_tok)).status_code == 401
    assert client.get("/api/mc/provider-profiles", headers=auth("")).status_code in (401, 403)


def test_provider_profile_validation_urls_and_local_secret_optional(client):
    token = setup_admin(client)["token"]
    for bad_url in ("ftp://files.example.com", "http://u:p@example.com/v1", "http://exa mple.com", "javascript:alert(1)"):
        r = client.post(
            "/api/mc/provider-profiles",
            json={"label": "Bad", "provider": "custom", "secret": "abc123", "base_url": bad_url},
            headers=auth(token),
        )
        assert r.status_code == 422, bad_url

    # Non-local secret required.
    assert (
        client.post(
            "/api/mc/provider-profiles", json={"label": "NoKey", "provider": "kimi"}, headers=auth(token)
        ).status_code
        == 422
    )

    # local_models allows empty secret.
    local = client.post(
        "/api/mc/provider-profiles", json={"label": "Ollama local", "provider": "local_models", "secret": ""}, headers=auth(token)
    )
    assert local.status_code == 201
    assert local.json()["has_secret"] is False
    assert local.json()["base_url"] == "http://127.0.0.1:11434/v1"


def test_provider_profile_delete_cleans_policy_refs(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="CleanRefs")
    prof = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Temp profile", "provider": "openrouter", "secret": "sk-or-abcdef123456"},
        headers=auth(token),
    ).json()

    put = client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={
            "default_model": "anthropic/claude-3.5-sonnet",
            "credential_profile_id": prof["id"],
            "role_overrides": {
                "worker": {"model": "openai/gpt-4o-mini", "credential_profile_id": prof["id"]},
                "reviewer": {"model": "openai/o3"},
            },
        },
        headers=auth(token),
    )
    assert put.status_code == 200

    deleted = client.delete(f"/api/mc/provider-profiles/{prof['id']}", headers=auth(token))
    assert deleted.status_code == 204

    pol = client.get(f"/api/mc/projects/{p['id']}/model-policy", headers=auth(token)).json()
    assert pol["credential_profile_id"] is None
    assert pol["role_overrides"]["worker"].get("credential_profile_id") is None
    assert pol["role_overrides"]["worker"]["model"] == "openai/gpt-4o-mini"


# ===========================================================================
# 3. Project model policy & effective resolution
# ===========================================================================


def test_model_policy_get_default_empty_and_put_roundtrip(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="PolicyProj")
    prof = client.post(
        "/api/mc/provider-profiles",
        json={"label": "OpenRouter team", "provider": "openrouter", "secret": "sk-or-99887766"},
        headers=auth(token),
    ).json()

    empty = client.get(f"/api/mc/projects/{p['id']}/model-policy", headers=auth(token))
    assert empty.status_code == 200
    eb = empty.json()
    assert eb["project_id"] == p["id"]
    assert eb["default_provider"] is None and eb["default_model"] is None
    assert eb["role_overrides"] == {}

    put = client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={
            "default_provider": "openai",
            "default_model": "gpt-4.1",
            "credential_profile_id": prof["id"],
            "role_overrides": {
                "worker": {"model": "gpt-4.1-mini"},
                "reviewer": {"provider": "anthropic", "model": "claude-sonnet-4", "base_url": "https://proxy.example.com/v1"},
            },
        },
        headers=auth(token),
    )
    assert put.status_code == 200
    body = put.json()
    assert body["default_model"] == "gpt-4.1"
    assert body["credential_profile_id"] == prof["id"]
    assert body["updated_by"]

    # Effective resolution: role override model + project default provider fallback.
    eff_worker = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker", headers=auth(token)
    ).json()
    assert eff_worker["model"] == "gpt-4.1-mini"
    assert eff_worker["provider"] == "openai"
    assert eff_worker["source"] == "role_override"
    assert eff_worker["credential_profile_id"] == prof["id"]
    assert eff_worker["base_url"] == "https://openrouter.ai/api/v1"
    assert "sk-or-99887766" not in json.dumps(eff_worker)

    # Reviewer full override incl base_url.
    eff_rev = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=reviewer", headers=auth(token)
    ).json()
    assert eff_rev["provider"] == "anthropic"
    assert eff_rev["model"] == "claude-sonnet-4"
    assert eff_rev["base_url"] == "https://proxy.example.com/v1"
    assert eff_rev["source"] == "role_override"

    # Non-overridden role -> project default.
    eff_other = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=coordinator", headers=auth(token)
    ).json()
    assert eff_other["source"] == "project_default"
    assert eff_other["provider"] == "openai" and eff_other["model"] == "gpt-4.1"

    # DELETE resets to defaults.
    reset = client.delete(f"/api/mc/projects/{p['id']}/model-policy", headers=auth(token))
    assert reset.status_code == 200
    assert reset.json()["default_model"] is None and reset.json()["role_overrides"] == {}
    eff_after = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker", headers=auth(token)
    ).json()
    assert eff_after["source"] == "none" and eff_after["model"] is None


def test_model_policy_agent_model_and_instance_default_fallback(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="FallbackProj")
    agent, agent_tok = _make_agent(
        client, token, name="ModelAgent", project_ids=[p["id"]], model_provider="anthropic", model_id="claude-3-7"
    )

    eff_agent = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker&agent_id={agent['id']}",
        headers=auth(token),
    ).json()
    assert eff_agent["source"] == "agent_model"
    assert eff_agent["provider"] == "anthropic" and eff_agent["model"] == "claude-3-7"

    # Agent principal querying for itself with no agent_id -> resolves its own model.
    eff_self = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker", headers=auth(agent_tok)
    ).json()
    assert eff_self["source"] == "agent_model" and eff_self["model"] == "claude-3-7"

    # Instance settings fallback when no agent model & no policy.
    p2 = create_project(client, token, name="InstanceProj")
    client.patch(
        "/api/mc/settings",
        json={"default_model_provider": "openai", "default_model_id": "gpt-4.1-nano"},
        headers=auth(token),
    )
    eff_inst = client.get(
        f"/api/mc/projects/{p2['id']}/model-policy/effective?role=worker", headers=auth(token)
    ).json()
    assert eff_inst["source"] == "instance_default"
    assert eff_inst["provider"] == "openai" and eff_inst["model"] == "gpt-4.1-nano"


def test_model_policy_validation_rules(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="ValProj")
    url = f"/api/mc/projects/{p['id']}/model-policy"

    # Invalid role names.
    for bad_role in ("has space", "", "bad!char", "a" * 41, "drop;table"):
        assert client.put(url, json={"role_overrides": {bad_role: {"model": "m"}}}, headers=auth(token)).status_code == 422

    # Unknown nested key rejected via extra='forbid'.
    assert (
        client.put(
            url, json={"role_overrides": {"worker": {"model": "m", "api_key": "sk-leak"}}}, headers=auth(token)
        ).status_code
        == 422
    )

    # Too many roles (>20) -> 422.
    assert (
        client.put(
            url, json={"role_overrides": {f"r{i}": {"model": "m"} for i in range(21)}}, headers=auth(token)
        ).status_code
        == 422
    )

    # Invalid override base_url -> 422.
    assert (
        client.put(
            url, json={"role_overrides": {"worker": {"base_url": "http://u:p@h/v1"}}}, headers=auth(token)
        ).status_code
        == 422
    )

    # Dangling credential_profile_id -> 400.
    assert client.put(url, json={"credential_profile_id": "nonexistent-profile"}, headers=auth(token)).status_code == 400
    assert (
        client.put(
            url, json={"role_overrides": {"worker": {"credential_profile_id": "missing-prof"}}}, headers=auth(token)
        ).status_code
        == 400
    )


def test_model_policy_agent_permissions_and_scopes(client):
    token = setup_admin(client)["token"]
    p1 = create_project(client, token, name="AgentP1")
    p2 = create_project(client, token, name="AgentP2")
    _, tok1 = _make_agent(client, token, name="A1", project_ids=[p1["id"]], scopes=["tasks:read", "messages:read"])
    _make_agent(client, token, name="A2", project_ids=[p1["id"]], scopes=["tasks:read"])
    agent2 = next(a for a in client.get("/api/mc/agents", headers=auth(token)).json()["items"] if a["name"] == "A2")
    _, tok_no_scope = _make_agent(client, token, name="NoTasksScope", project_ids=[p1["id"]], scopes=["messages:read"])

    # Agent can read its project policy and effective model for itself.
    assert client.get(f"/api/mc/projects/{p1['id']}/model-policy", headers=auth(tok1)).status_code == 200
    assert client.get(f"/api/mc/projects/{p1['id']}/model-policy/effective?role=worker", headers=auth(tok1)).status_code == 200

    # Agent cannot pass another agent_id.
    assert (
        client.get(
            f"/api/mc/projects/{p1['id']}/model-policy/effective?agent_id={agent2['id']}", headers=auth(tok1)
        ).status_code
        == 403
    )

    # Cross-project agent cannot read policy of project it doesn't belong to.
    assert client.get(f"/api/mc/projects/{p2['id']}/model-policy", headers=auth(tok1)).status_code == 404
    assert (
        client.get(f"/api/mc/projects/{p2['id']}/model-policy/effective", headers=auth(tok1)).status_code == 404
    )

    # Agent missing tasks:read scope gets 403 on effective.
    assert (
        client.get(f"/api/mc/projects/{p1['id']}/model-policy/effective", headers=auth(tok_no_scope)).status_code
        == 403
    )

    # Agents cannot PUT policy (human operator only).
    assert (
        client.put(f"/api/mc/projects/{p1['id']}/model-policy", json={"default_model": "x"}, headers=auth(tok1)).status_code
        == 401
    )
    assert client.get(f"/api/mc/projects/{p1['id']}/model-policy").status_code == 401


def test_provider_profile_pagination_and_clear_secret(client):
    token = setup_admin(client)["token"]
    for i, prov in enumerate(("openai", "anthropic", "kimi")):
        client.post(
            "/api/mc/provider-profiles",
            json={"label": f"Key {i}", "provider": prov, "secret": f"sk-key-number-{i}abcd"},
            headers=auth(token),
        )
    page = client.get("/api/mc/provider-profiles?limit=2&offset=1", headers=auth(token)).json()
    assert page["total"] == 3 and len(page["items"]) == 2

    first = client.get("/api/mc/provider-profiles", headers=auth(token)).json()["items"][0]
    cleared = client.patch(
        f"/api/mc/provider-profiles/{first['id']}",
        json={"clear_secret": True},
        headers=auth(token),
    )
    assert cleared.status_code == 200
    assert cleared.json()["has_secret"] is False
    assert cleared.json()["secret_last_four"] == ""


def test_provider_profile_patch_base_url_and_invalid_patch_atomic(client):
    token = setup_admin(client)["token"]
    created = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Custom ep", "provider": "custom", "secret": "sk-custom-abcdefgh"},
        headers=auth(token),
    ).json()
    assert created["base_url"] == "http://127.0.0.1:8000/v1"

    ok = client.patch(
        f"/api/mc/provider-profiles/{created['id']}",
        json={"base_url": "https://llm.internal.example/v1", "model_id": "my-model", "provider": "custom"},
        headers=auth(token),
    )
    assert ok.status_code == 200
    assert ok.json()["base_url"] == "https://llm.internal.example/v1"
    assert ok.json()["model_id"] == "my-model"
    assert ok.json()["secret_last_four"] == "efgh"

    bad = client.patch(
        f"/api/mc/provider-profiles/{created['id']}",
        json={"label": "Should not stick", "base_url": "ftp://bad"},
        headers=auth(token),
    )
    assert bad.status_code == 422
    after = client.get(f"/api/mc/provider-profiles/{created['id']}", headers=auth(token)).json()
    assert after["label"] == "Custom ep"

    # Empty secret string without clear_secret leaves secret untouched.
    unchanged = client.patch(
        f"/api/mc/provider-profiles/{created['id']}", json={"secret": ""}, headers=auth(token)
    )
    assert unchanged.json()["has_secret"] is True
    assert unchanged.json()["secret_last_four"] == "efgh"


def test_provider_profile_404_and_unauth(client):
    token = setup_admin(client)["token"]
    assert client.get("/api/mc/provider-profiles/nope", headers=auth(token)).status_code == 404
    assert client.patch("/api/mc/provider-profiles/nope", json={"label": "x"}, headers=auth(token)).status_code == 404
    assert client.delete("/api/mc/provider-profiles/nope", headers=auth(token)).status_code == 404
    assert client.get("/api/mc/provider-profiles").status_code == 401
    assert client.post("/api/mc/provider-profiles", json={"label": "a", "provider": "openai", "secret": "s"}).status_code == 401


def test_provider_profile_provider_defaults_map(client):
    token = setup_admin(client)["token"]
    expected = {
        "kimi": "https://api.moonshot.ai/v1",
        "openrouter": "https://openrouter.ai/api/v1",
    }
    for prov, url in expected.items():
        r = client.post(
            "/api/mc/provider-profiles",
            json={"label": prov, "provider": prov, "secret": "key-123456789"},
            headers=auth(token),
        )
        assert r.status_code == 201
        assert r.json()["base_url"] == url
        assert "key-123456789" not in r.text


def test_model_policy_partial_base_url_only_and_role_profile_precedence(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="PartialProj")
    prof_a = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Profile A", "provider": "openai", "secret": "sk-prof-a-123456789"},
        headers=auth(token),
    ).json()
    prof_b = client.post(
        "/api/mc/provider-profiles",
        json={"label": "Profile B", "provider": "kimi", "base_url": "https://kimi.custom.internal/v1", "secret": "sk-prof-b-123456789"},
        headers=auth(token),
    ).json()

    client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={
            "default_provider": "openai",
            "default_model": "gpt-4o",
            "credential_profile_id": prof_a["id"],
            "role_overrides": {
                "worker": {"credential_profile_id": prof_b["id"]},
                "reviewer": {"base_url": "https://override-only.example/v1"},
            },
        },
        headers=auth(token),
    )
    eff_w = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker", headers=auth(token)
    ).json()
    assert eff_w["source"] == "project_default"
    assert eff_w["model"] == "gpt-4o"
    assert eff_w["credential_profile_id"] == prof_b["id"]
    assert eff_w["base_url"] == "https://kimi.custom.internal/v1"
    assert "sk-prof-b" not in json.dumps(eff_w)

    eff_r = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=reviewer", headers=auth(token)
    ).json()
    assert eff_r["base_url"] == "https://override-only.example/v1"
    assert eff_r["credential_profile_id"] == prof_a["id"]


def test_model_policy_project_default_beats_agent_and_role_beats_project(client):
    token = setup_admin(client)["token"]
    p = create_project(client, token, name="PrecedenceProj")
    agent, _ = _make_agent(
        client, token, name="PAgent", project_ids=[p["id"]], model_provider="anthropic", model_id="claude-agent"
    )
    client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={"default_provider": "openai", "default_model": "gpt-project"},
        headers=auth(token),
    )
    eff = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker&agent_id={agent['id']}",
        headers=auth(token),
    ).json()
    assert eff["source"] == "project_default"
    assert eff["provider"] == "openai" and eff["model"] == "gpt-project"

    # Without role param, role overrides do not apply and role is ''.
    client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={"default_model": "gpt-project", "role_overrides": {"worker": {"model": "gpt-role"}}},
        headers=auth(token),
    )
    eff_no_role = client.get(f"/api/mc/projects/{p['id']}/model-policy/effective", headers=auth(token)).json()
    assert eff_no_role["role"] == "" and eff_no_role["model"] == "gpt-project"
    eff_worker = client.get(
        f"/api/mc/projects/{p['id']}/model-policy/effective?role=worker&agent_id={agent['id']}",
        headers=auth(token),
    ).json()
    assert eff_worker["model"] == "gpt-role" and eff_worker["source"] == "role_override"


def test_model_policy_member_edit_and_404_project(client):
    admin_tok = setup_admin(client)["token"]
    p = create_project(client, admin_tok, name="MemberPolicy")
    member_tok = create_member(client)["token"]
    put = client.put(
        f"/api/mc/projects/{p['id']}/model-policy",
        json={"default_provider": "openai", "default_model": "gpt-4o-mini"},
        headers=auth(member_tok),
    )
    assert put.status_code == 200
    assert client.delete(f"/api/mc/projects/{p['id']}/model-policy", headers=auth(member_tok)).status_code == 200
    assert client.get("/api/mc/projects/does-not-exist/model-policy", headers=auth(admin_tok)).status_code == 404
    assert client.put("/api/mc/projects/does-not-exist/model-policy", json={}, headers=auth(admin_tok)).status_code == 404
    assert client.put(f"/api/mc/projects/{p['id']}/model-policy", json={}).status_code == 401
