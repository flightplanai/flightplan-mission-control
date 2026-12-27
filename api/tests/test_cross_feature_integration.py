"""Lead-owned cross-feature integration tests spanning multiple tier worker domains."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


def _setup(client):
    tok = setup_admin(client)["token"]
    proj = create_project(client, tok, name="CrossFeature")
    return tok, proj


def _agent_with_project(client, tok, proj, name="Worker", scopes=None, **extra):
    scopes = scopes or ["tasks:read", "tasks:write", "messages:read", "messages:write"]
    payload = {
        "name": name,
        "role": "worker",
        "project_ids": [proj["id"]],
        "scopes": scopes,
        **extra,
    }
    agent = create_agent(client, tok, **payload)
    tinfo = issue_token(client, tok, agent["id"], {"scopes": scopes})
    return agent, tinfo["token"]


def test_static_extension_routes_not_shadowed(client):
    tok, proj = _setup(client)
    h = auth(tok)

    r = client.get("/api/mc/skills/assignments", headers=h)
    assert r.status_code == 200 and "items" in r.json(), r.text

    r = client.get("/api/mc/approvals/history", headers=h)
    assert r.status_code == 200 and "items" in r.json(), r.text

    r = client.get("/api/mc/approvals/summary/lifecycle", headers=h)
    assert r.status_code == 200, r.text

    r = client.get("/api/mc/alerts/conditions", headers=h)
    assert r.status_code == 200 and r.json()["total"] >= 5, r.text

    r = client.get("/api/mc/memory/context", headers=h)
    assert r.status_code == 200 and "context_text" in r.json(), r.text

    r = client.get(f"/api/mc/projects/{proj['id']}/model-policy/effective", headers=h)
    assert r.status_code == 200 and "source" in r.json(), r.text

    r = client.get("/api/mc/workers/availability", headers=h)
    assert r.status_code == 200 and "items" in r.json(), r.text


def test_pipeline_hook_registered_exactly_once():
    from app.services_task_hooks import _HOOKS
    from app.routers import pipelines

    matching = [fn for fn in _HOOKS if fn is pipelines.on_task_status_changed or getattr(fn, "__name__", "") == "on_task_status_changed"]
    assert len(matching) == 1, f"pipeline hook registered {len(matching)} times"


def test_pairing_to_agent_features_chain(client):
    tok, proj = _setup(client)
    h = auth(tok)
    other_proj = create_project(client, tok, name="OtherProject")
    _agent_with_project(client, tok, proj, name="Existing")
    mem_other, _ = _agent_with_project(client, tok, other_proj, name="OtherAgent")

    # Admin creates memories, skills, git binding
    m1 = client.post("/api/mc/memory", json={"kind": "preference", "content": "Always use conventional commits", "pinned": True, "tags": ["style"]}, headers=h)
    assert m1.status_code == 201, m1.text
    m2 = client.post("/api/mc/memory", json={"kind": "fact", "content": "Deploy branch is release", "project_id": proj["id"]}, headers=h)
    assert m2.status_code == 201

    sk = client.post("/api/mc/skills", json={"name": "release-runbook", "version": "1.0.0", "body": "# Release\nRun health check after deploy."}, headers=h)
    assert sk.status_code == 201 and sk.json()["review_state"] == "clean", sk.text
    svid = sk.json()["id"]
    pkid = sk.json()["package_id"]
    dec = client.post(f"/api/mc/skills/versions/{svid}/decision", json={"decision": "publish"}, headers=h)
    assert dec.status_code == 200 and dec.json()["published"] is True, dec.text

    gb = client.put(f"/api/mc/projects/{proj['id']}/git", json={"repo_url": "https://git.example.com/fleet/panel.git"}, headers=h)
    assert gb.status_code == 200, gb.text

    # Mint pairing code bound to project and claim via public endpoint
    mint = client.post("/api/mc/enrollment-codes", json={
        "label": "paired-scout",
        "name": "Paired Scout",
        "project_ids": [proj["id"]],
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write"],
        "ttl_minutes": 30,
    }, headers=h)
    assert mint.status_code == 201, mint.text
    code = mint.json()["code"]
    claim = client.post("/api/mc/enrollment-codes/claim", json={"code": code})
    assert claim.status_code == 200, claim.text
    raw = claim.json()
    ah = auth(raw["token"])
    agent_id = raw["agent_id"]

    me = client.get("/api/mc/agents/me", headers=ah)
    assert me.status_code == 200, me.text

    # Run event on task in project via claimed token
    task = create_task(client, tok, proj["id"], title="Paired task", assignee_agent_id=agent_id)
    ev = client.post(f"/api/mc/tasks/{task['id']}/run-events", json={"event_type": "started", "body": "boot"}, headers=ah)
    assert ev.status_code == 201, ev.text
    assert ev.json()["agent_id"] == agent_id

    # Memory context visible to agent (global + own project, not other project's memory)
    ctx = client.get(f"/api/mc/memory/context?project_id={proj['id']}", headers=ah)
    assert ctx.status_code == 200, ctx.text
    assert "Always use conventional commits" in ctx.json()["context_text"]
    assert "Deploy branch is release" in ctx.json()["context_text"]

    # Skills assignments: assign published skill to paired agent, agent reads own only
    ass = client.post(f"/api/mc/skills/versions/{svid}/assign", json={"agent_id": agent_id}, headers=h)
    assert ass.status_code in (200, 201), ass.text
    mine = client.get("/api/mc/skills/assignments", headers=ah)
    assert mine.status_code == 200, mine.text
    assert any(item["skill_name"] == "release-runbook" for item in mine.json()["items"])
    cross = client.get(f"/api/mc/skills/assignments?agent_id={mem_other['id']}", headers=ah)
    assert cross.status_code == 403

    # Git report from agent updates project binding
    gr = client.post("/api/mc/git/report", json={"project_id": proj["id"], "branch": "feat/x", "commit_sha": "abc1234deadbeef", "commit_subject": "wire feature", "dirty": False}, headers=ah)
    assert gr.status_code == 200, gr.text
    assert gr.json()["last_branch"] == "feat/x" and gr.json()["status"] == "reporting"

    # Refusal created by agent visible to operator
    rf = client.post("/api/mc/refusals", json={"action": "git.push", "reason": "policy_denied", "detail": "token sk-1234567890abcdefgh blocked"}, headers=ah)
    assert rf.status_code == 201, rf.text
    assert "sk-1234567890abcdefgh" not in rf.text
    rl = client.get("/api/mc/refusals?reason=policy_denied", headers=h)
    assert rl.status_code == 200 and rl.json()["total"] >= 1


def test_pipeline_hook_with_leases_and_worker_availability(client):
    tok, proj = _setup(client)
    h = auth(tok)
    agent, atok = _agent_with_project(client, tok, proj, name="Runner")

    tmpl = client.post("/api/mc/pipelines/templates", json={
        "name": "Two stage",
        "steps": [
            {"key": "draft", "title": "Draft notes"},
            {"key": "review", "title": "Review notes"},
        ],
    }, headers=h)
    assert tmpl.status_code == 201, tmpl.text

    run = client.post("/api/mc/pipelines/runs", json={
        "template_id": tmpl.json()["id"],
        "project_id": proj["id"],
        "assignee_agent_id": agent["id"],
    }, headers=h)
    assert run.status_code == 201, run.text
    steps = run.json()["steps"]
    assert steps[0]["task_id"] and steps[1]["task_id"] is None

    t1 = steps[0]["task_id"]
    claim = client.post(f"/api/mc/tasks/{t1}/claim", json={"ttl_seconds": 120}, headers=auth(atok))
    assert claim.status_code in (200, 201), claim.text
    assert claim.json()["effective_status"] == "active"

    avail = client.get("/api/mc/workers/availability", headers=h).json()["items"]
    entry = next(i for i in avail if i["agent_id"] == agent["id"])
    assert entry["availability"] == "busy"

    # Complete task 1 via normal PATCH -> hook creates task 2 with same default assignee
    patch = client.patch(f"/api/mc/tasks/{t1}", json={"status": "done", "result": "draft done"}, headers=auth(atok))
    assert patch.status_code == 200, patch.text

    detail = client.get(f"/api/mc/pipeline-runs/{run.json()['id']}", headers=h).json()
    assert detail["steps"][0]["status"] == "done"
    assert detail["steps"][1]["task_id"] is not None
    assert detail["status"] == "active"

    # Terminal task's lease must be released by lease sweep (visible on GET /leases)
    leases = client.get("/api/mc/leases?status=active", headers=h).json()
    assert all(item["task_id"] != t1 for item in leases["items"]), "completed task still shows an active lease"

    # Complete task 2 -> whole run completes
    t2 = detail["steps"][1]["task_id"]
    p2 = client.patch(f"/api/mc/tasks/{t2}", json={"status": "done", "result": "approved"}, headers=auth(atok))
    assert p2.status_code == 200, p2.text
    final = client.get(f"/api/mc/pipeline-runs/{run.json()['id']}", headers=h).json()
    assert final["status"] == "completed" and final["progress"]["done_steps"] == 2, final


def test_voice_to_chat_to_live_roundtrip(client):
    tok, proj = _setup(client)
    h = auth(tok)
    agent, atok = _agent_with_project(client, tok, proj, name="EchoBot")

    vs = client.post("/api/mc/voice/sessions", json={"agent_id": agent["id"], "project_id": proj["id"], "speak_replies": False}, headers=h)
    assert vs.status_code == 201, vs.text
    sid = vs.json()["id"]
    t = client.post(f"/api/mc/voice/sessions/{sid}/turns", json={"text": "What is on our plate?", "source": "speech"}, headers=h)
    assert t.status_code == 201 and t.json()["message_id"], t.text

    # Message delivered to agent over standard message API
    amsgs = client.get(f"/api/mc/messages?agent_id={agent['id']}", headers=auth(atok))
    assert amsgs.status_code == 200, amsgs.text
    items = amsgs.json()["items"] if isinstance(amsgs.json(), dict) else amsgs.json()
    assert any(m["body"] == "What is on our plate?" for m in items)

    # Agent reply syncs into voice session exactly once
    rep = client.post("/api/mc/messages", json={"agent_id": agent["id"], "body": "We have 2 tasks open."}, headers=auth(atok))
    assert rep.status_code in (200, 201), rep.text
    s1 = client.post(f"/api/mc/voice/sessions/{sid}/sync", headers=h)
    assert s1.status_code == 200 and s1.json()["added"] == 1, s1.text
    s2 = client.post(f"/api/mc/voice/sessions/{sid}/sync", headers=h)
    assert s2.json()["added"] == 0
    roles = [x["role"] for x in s2.json()["turns"]]
    assert roles == ["operator", "agent"]


def test_approvals_cancel_expiry_history_consistency(client):
    tok, _ = _setup(client)
    h = auth(tok)
    ap1 = create_approval(client, tok, title="Manual cancel")
    ap2 = create_approval(client, tok, title="Expires quickly")
    ap3 = create_approval(client, tok, title="Normal approve")

    c = client.post(f"/api/mc/approvals/{ap1['id']}/cancel", json={"reason": "Not needed anymore"}, headers=h)
    assert c.status_code == 200 and c.json()["status"] == "cancelled", c.text

    ex = client.post(f"/api/mc/approvals/{ap2['id']}/expiry", json={"ttl_minutes": 5}, headers=h)
    assert ex.status_code == 200 and ex.json()["expires_at"], ex.text

    # Cannot cancel already cancelled with non-idempotent error? idempotent returns 200; decided approved -> 409
    dec = client.post(f"/api/mc/approvals/{ap3['id']}/decide", json={"decision": "approve"}, headers=h)
    assert dec.status_code == 200, dec.text
    c2 = client.post(f"/api/mc/approvals/{ap3['id']}/cancel", json={"reason": "too late"}, headers=h)
    assert c2.status_code == 409

    hist = client.get("/api/mc/approvals/history", headers=h).json()
    statuses = {x["id"]: x["status"] for x in hist["items"]}
    assert statuses.get(ap1["id"]) == "cancelled"
    assert statuses.get(ap3["id"]) == "approved"


def test_cascade_cleanup_with_all_extension_tables_populated(client):
    """Deleting tasks, agents and projects must not 500 with extension tables populated."""
    tok, proj = _setup(client)
    h = auth(tok)
    pid = proj["id"]
    agent, atok = _agent_with_project(client, tok, proj, name="CleanupBot")
    ah = auth(atok)

    task = create_task(client, tok, pid, title="Linked task", assignee_agent_id=agent["id"])
    tid = task["id"]

    # Populate every domain against this project/task/agent
    assert client.post(f"/api/mc/tasks/{tid}/run-events", json={"event_type": "progress", "body": "working"}, headers=ah).status_code == 201
    ap = create_approval(client, tok, title="Linked approval", task_id=tid, project_id=pid)
    assert client.post(f"/api/mc/approvals/{ap['id']}/expiry", json={"ttl_minutes": 10}, headers=h).status_code == 200
    assert client.post(f"/api/mc/approvals/{ap['id']}/cancel", json={"reason": "cleanup test"}, headers=h).status_code == 200
    assert client.post("/api/mc/enrollment-codes", json={"label": "c", "agent_id": agent["id"], "ttl_minutes": 10}, headers=h).status_code == 201

    up = client.post(f"/api/mc/artifacts", json={"project_id": pid, "task_id": tid, "filename": "note.md", "content_base64": "aGVsbG8=", "content_type": "text/markdown"}, headers=h)
    assert up.status_code == 201, up.text
    art_id = up.json()["id"]

    rule = client.post("/api/mc/alerts/rules", json={"name": "r1", "condition": "unassigned_queued_tasks", "operator": "gte", "threshold": 1}, headers=h)
    assert rule.status_code == 201, rule.text
    assert client.post("/api/mc/alerts/evaluate", json={}, headers=h).status_code == 200

    claim = client.post(f"/api/mc/tasks/{tid}/claim", json={"ttl_seconds": 120}, headers=ah)
    assert claim.status_code in (200, 201), claim.text
    rl = client.post("/api/mc/resource-leases", json={"resource_key": "gpu:0", "agent_id": agent["id"], "project_id": pid, "ttl_seconds": 120}, headers=h)
    assert rl.status_code in (200, 201), rl.text
    rlid = rl.json()["id"]

    tmpl = client.post("/api/mc/pipelines/templates", json={"name": "Cascade T", "steps": [{"key": "s1", "title": "One"}]}, headers=h).json()
    run = client.post("/api/mc/pipelines/runs", json={"template_id": tmpl["id"], "project_id": pid, "assignee_agent_id": agent["id"]}, headers=h)
    assert run.status_code == 201, run.text
    run_id = run.json()["id"]

    assert client.post("/api/mc/memory", json={"kind": "fact", "content": "project fact", "project_id": pid}, headers=h).status_code == 201
    assert client.put(f"/api/mc/projects/{pid}/model-policy", json={"default_model": "gpt-test"}, headers=h).status_code == 200

    sk = client.post("/api/mc/skills", json={"name": "cleanup-skill", "body": "Read docs."}, headers=h).json()
    client.post(f"/api/mc/skills/versions/{sk['id']}/decision", json={"decision": "publish"}, headers=h)
    assert client.post(f"/api/mc/skills/versions/{sk['id']}/assign", json={"agent_id": agent["id"]}, headers=h).status_code in (200, 201)
    assert client.post("/api/mc/refusals", json={"action": "x", "reason": "y"}, headers=h).status_code == 201

    assert client.put(f"/api/mc/projects/{pid}/git", json={"repo_url": "https://git.example.com/a/b.git"}, headers=h).status_code == 200

    vs = client.post("/api/mc/voice/sessions", json={"agent_id": agent["id"], "project_id": pid}, headers=h).json()
    assert client.post(f"/api/mc/voice/sessions/{vs['id']}/turns", json={"text": "hi"}, headers=h).status_code == 201

    # Complete all open tasks in project first (non-terminal tasks are protected from delete by design)
    for t in client.get(f"/api/mc/tasks?project_id={pid}&limit=200", headers=h).json()["items"]:
        if t["status"] not in ("done", "failed", "cancelled"):
            rr = client.patch(f"/api/mc/tasks/{t['id']}", json={"status": "done"}, headers=h)
            assert rr.status_code == 200, rr.text

    # Delete task while artifacts/pipeline steps/leases/run events reference it
    dt = client.delete(f"/api/mc/tasks/{tid}", headers=h)
    assert dt.status_code in (200, 204), f"delete task failed: {dt.status_code} {dt.text}"
    assert client.get(f"/api/mc/artifacts/{art_id}", headers=h).status_code == 200
    assert client.get(f"/api/mc/artifacts/{art_id}", headers=h).json()["task_id"] is None

    # Delete agent while tokens/leases/assignments/voice/refusals reference it
    da = client.delete(f"/api/mc/agents/{agent['id']}", headers=h)
    assert da.status_code in (200, 204), f"delete agent failed: {da.status_code} {da.text}"

    # Release resource lease (or ensure no 500 on release endpoints after agent removed)
    client.post(f"/api/mc/resource-leases/{rlid}/release", headers=h)

    # Delete project while memories/model policy/git/pipeline run/voice sessions reference it
    dp = client.delete(f"/api/mc/projects/{pid}", headers=h)
    assert dp.status_code in (200, 204), f"delete project failed: {dp.status_code} {dp.text}"

    # Project deletion must cascade-remove artifact rows AND their local blob files
    assert client.get(f"/api/mc/artifacts/{art_id}", headers=h).status_code == 404
    from app.routers.artifacts import _storage_dir
    assert not (_storage_dir() / f"{art_id}.bin").exists(), "orphan artifact blob left on disk after project delete"
    rd = client.delete(f"/api/mc/pipelines/templates/{tmpl['id']}", headers=h)
    assert rd.status_code in (200, 204)
