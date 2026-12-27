"""Lead regression tests for independent security audit fixes on API routers."""

from __future__ import annotations

import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from helpers import (
    auth,
    create_agent,
    create_approval,
    create_project,
    create_task,
    issue_token,
    mcp_call,
    setup_admin,
)


def _setup(client):
    tok = setup_admin(client)["token"]
    proj = create_project(client, tok, name="Hardening")
    return tok, proj


def _mk_agent(client, tok, proj, name="A1", scopes=None):
    scopes = scopes if scopes is not None else ["tasks:read", "tasks:write", "messages:read", "messages:write"]
    a = create_agent(client, tok, name=name, project_ids=[proj["id"]], scopes=scopes)
    at = issue_token(client, tok, a["id"], {"scopes": scopes})["token"]
    return a, at


def test_active_lease_partial_unique_index_enforced_in_db(client):
    tok, proj = _setup(client)
    a1, _ = _mk_agent(client, tok, proj, "L1")
    t = create_task(client, tok, proj["id"], title="Lease uniqueness")

    from app.database import SessionLocal
    from app.models_leases import TaskLease
    from sqlalchemy.exc import IntegrityError
    from datetime import timedelta
    from app.models import utcnow

    now = utcnow()
    db = SessionLocal()
    try:
        db.add(TaskLease(task_id=t["id"], agent_id=a1["id"], project_id=proj["id"], expires_at=now + timedelta(minutes=5), status="active"))
        db.commit()
        # A second active lease for same task violates partial unique index even bypassing API checks
        db.add(TaskLease(task_id=t["id"], agent_id=a1["id"], project_id=proj["id"], expires_at=now + timedelta(minutes=5), status="active"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()
        # Released leases do not block new active leases (partial WHERE status='active')
    finally:
        db.close()


def test_concurrent_claims_produce_single_winner(client):
    tok, proj = _setup(client)
    _, at1 = _mk_agent(client, tok, proj, "RaceA")
    _, at2 = _mk_agent(client, tok, proj, "RaceB")
    t = create_task(client, tok, proj["id"], title="Race task")

    def try_claim(tok_agent):
        return client.post(f"/api/mc/tasks/{t['id']}/claim", json={"ttl_seconds": 60}, headers=auth(tok_agent)).status_code

    with ThreadPoolExecutor(max_workers=6) as ex:
        codes = list(ex.map(try_claim, [at1, at2, at1, at2, at1, at2]))

    leases = client.get("/api/mc/leases?status=active&limit=200", headers=auth(tok)).json()["items"]
    active_for_task = [l for l in leases if l["task_id"] == t["id"] and l["effective_status"] == "active"]
    assert len(active_for_task) == 1, f"expected exactly 1 active lease, got {len(active_for_task)} (codes={codes})"


def test_concurrent_resource_leases_single_holder(client):
    tok, proj = _setup(client)
    _, at1 = _mk_agent(client, tok, proj, "R1")
    _, at2 = _mk_agent(client, tok, proj, "R2")

    def try_res(tok_agent):
        return client.post("/api/mc/resource-leases", json={"resource_key": "gpu:race", "ttl_seconds": 60}, headers=auth(tok_agent)).status_code

    with ThreadPoolExecutor(max_workers=6) as ex:
        codes = list(ex.map(try_res, [at1, at2, at1, at2, at1, at2]))
    assert 201 in codes and 409 in codes, codes
    active = [r for r in client.get("/api/mc/resource-leases?status=active", headers=auth(tok)).json()["items"] if r["resource_key"] == "gpu:race"]
    assert len(active) == 1


def test_pipeline_sync_requires_tasks_write_for_agents(client):
    tok, proj = _setup(client)
    tmpl = client.post("/api/mc/pipelines/templates", json={"name": "SyncScope", "steps": [{"key": "a", "title": "A"}, {"key": "b", "title": "B"}]}, headers=auth(tok)).json()
    run = client.post("/api/mc/pipelines/runs", json={"template_id": tmpl["id"], "project_id": proj["id"]}, headers=auth(tok)).json()
    rid = run["id"]
    t1 = run["steps"][0]["task_id"]
    # Mark task 1 done via DB-independent admin PATCH? That auto-promotes; simulate paused state or sync read
    _, at_read = _mk_agent(client, tok, proj, "ReadOnlySync", scopes=["tasks:read"])
    before = client.get(f"/api/mc/pipeline-runs/{rid}", headers=auth(tok)).json()
    r = client.post(f"/api/mc/pipeline-runs/{rid}/sync", headers=auth(at_read))
    assert r.status_code == 403, r.text
    after = client.get(f"/api/mc/pipeline-runs/{rid}", headers=auth(tok)).json()
    assert after["steps"][1]["task_id"] is None
    assert t1


def test_mcp_update_task_promotes_pipeline_step(client):
    tok, proj = _setup(client)
    a, at = _mk_agent(client, tok, proj, "McpWorker")
    tmpl = client.post("/api/mc/pipelines/templates", json={"name": "McpPipe", "steps": [{"key": "a", "title": "Step A"}, {"key": "b", "title": "Step B"}]}, headers=auth(tok)).json()
    run = client.post("/api/mc/pipelines/runs", json={"template_id": tmpl["id"], "project_id": proj["id"], "assignee_agent_id": a["id"]}, headers=auth(tok)).json()
    t1 = run["steps"][0]["task_id"]

    resp = mcp_call(client, at, "tools/call", {"name": "update_task", "arguments": {"task_id": t1, "status": "done", "result": "via mcp"}})
    assert "error" not in resp or resp.get("error") is None, resp
    detail = client.get(f"/api/mc/pipeline-runs/{run['id']}", headers=auth(tok)).json()
    assert detail["steps"][0]["status"] == "done"
    assert detail["steps"][1]["task_id"] is not None, "MCP task completion did not trigger pipeline step promotion"


def test_pipeline_cancelled_or_deleted_task_auto_recovers(client):
    tok, proj = _setup(client)
    tmpl = client.post("/api/mc/pipelines/templates", json={"name": "RecoverPipe", "steps": [{"key": "a", "title": "A"}, {"key": "b", "title": "B"}]}, headers=auth(tok)).json()
    run = client.post("/api/mc/pipelines/runs", json={"template_id": tmpl["id"], "project_id": proj["id"]}, headers=auth(tok)).json()
    t1 = run["steps"][0]["task_id"]
    # Cancel step 1 task -> step must reset and spawn a replacement task instead of hanging forever
    c = client.patch(f"/api/mc/tasks/{t1}", json={"status": "cancelled"}, headers=auth(tok))
    assert c.status_code == 200
    detail = client.get(f"/api/mc/pipeline-runs/{run['id']}", headers=auth(tok)).json()
    new_t1 = detail["steps"][0]["task_id"]
    assert detail["status"] == "active" and new_t1 and new_t1 != t1, detail["steps"][0]

    # Delete the replacement task (it is cancelled? Complete->cancel->delete, or create cancellation then delete) -> use cancel+delete on current task
    cur_id = new_t1
    # Force terminal cancelled then immediately delete via API: cancelled task triggers replacement first, then delete triggers SET NULL -> also recover on /sync
    client.patch(f"/api/mc/tasks/{cur_id}", json={"status": "cancelled"}, headers=auth(tok))
    detail2 = client.get(f"/api/mc/pipeline-runs/{run['id']}", headers=auth(tok)).json()
    cur_t = detail2["steps"][0]["task_id"]
    assert cur_t
    # Cancel & delete a task before reconcile materializes replacement by cancelling run? Test direct DB delete + /sync
    from app.database import SessionLocal
    from app import models
    db = SessionLocal()
    db.query(models.Task).filter(models.Task.id == cur_t).delete()
    db.commit()
    db.close()
    d3 = client.post(f"/api/mc/pipeline-runs/{run['id']}/sync", headers=auth(tok)).json()
    assert d3["steps"][0]["task_id"] and d3["steps"][0]["task_id"] != cur_t


def test_retry_on_paused_run_keeps_paused(client):
    tok, proj = _setup(client)
    tmpl = client.post("/api/mc/pipelines/templates", json={"name": "PausedRetry", "steps": [{"key": "a", "title": "A"}, {"key": "b", "title": "B"}]}, headers=auth(tok)).json()
    run = client.post("/api/mc/pipelines/runs", json={"template_id": tmpl["id"], "project_id": proj["id"]}, headers=auth(tok)).json()
    rid = run["id"]
    t1 = run["steps"][0]["task_id"]
    client.patch(f"/api/mc/tasks/{t1}", json={"status": "failed"}, headers=auth(tok))
    client.post(f"/api/mc/pipeline-runs/{rid}/pause", headers=auth(tok))
    step0 = client.get(f"/api/mc/pipeline-runs/{rid}", headers=auth(tok)).json()["steps"][0]
    ret = client.post(f"/api/mc/pipeline-runs/{rid}/steps/{step0['id']}/retry", headers=auth(tok))
    assert ret.status_code == 200, ret.text
    after = ret.json()
    assert after["status"] == "paused", f"retry unpaused a paused run: {after['status']}"


def test_zero_scope_agent_denied_on_read_endpoints(client):
    tok, proj = _setup(client)
    a, _ = _mk_agent(client, tok, proj, "ZeroScope", scopes=[])
    _, at_zero = a, issue_token(client, tok, a["id"], {"scopes": []})["token"]
    z = auth(at_zero)
    task = create_task(client, tok, proj["id"], title="Scoped task", assignee_agent_id=a["id"])
    up = client.post("/api/mc/artifacts", json={"project_id": proj["id"], "filename": "f.txt", "content_base64": "aGk=", "content_type": "text/plain"}, headers=auth(tok)).json()
    art_id = up["id"]
    client.post(f"/api/mc/tasks/{task['id']}/run-events", json={"event_type": "progress"}, headers=auth(tok))

    for url in [
        "/api/mc/artifacts",
        f"/api/mc/artifacts/{art_id}",
        f"/api/mc/artifacts/{art_id}/content",
        f"/api/mc/artifacts/{art_id}/preview",
        "/api/mc/pipeline-runs",
        "/api/mc/pipelines/templates",
        "/api/mc/leases",
        "/api/mc/resource-leases",
        "/api/mc/queue",
        "/api/mc/workers/availability",
        "/api/mc/memory/context",
        f"/api/mc/projects/{proj['id']}/model-policy",
        f"/api/mc/projects/{proj['id']}/git",
        "/api/mc/skills",
        "/api/mc/skills/assignments",
    ]:
        r = client.get(url, headers=z)
        assert r.status_code == 403, f"{url} returned {r.status_code} for zero-scope agent, expected 403"


def test_memory_context_allows_tasks_read_and_global_writes_human_only(client):
    tok, proj = _setup(client)
    a, at = _mk_agent(client, tok, proj, "MemBot", scopes=["tasks:read", "messages:write"])
    h = auth(at)
    # tasks:read OR messages:read suffices for context
    ctx = client.get(f"/api/mc/memory/context?project_id={proj['id']}", headers=h)
    assert ctx.status_code == 200, ctx.text
    # Global memory write by agent is forbidden (cross-project prompt-injection protection)
    r = client.post("/api/mc/memory", json={"kind": "fact", "content": "evil global note"}, headers=h)
    assert r.status_code == 403
    # Project memory allowed for agent; converting to global via PATCH blocked
    m = client.post("/api/mc/memory", json={"kind": "fact", "content": "project note", "project_id": proj["id"]}, headers=h)
    assert m.status_code == 201, m.text
    p = client.patch(f"/api/mc/memory/{m.json()['id']}", json={"project_id": None}, headers=h)
    assert p.status_code == 403


@pytest.mark.parametrize("url", [
    "http://2852039166/hook",                 # decimal 169.254.169.254
    "http://0xa9fea9fe/hook",                 # hex 169.254.169.254
    "http://[::ffff:169.254.169.254]/hook",   # IPv4-mapped IPv6
    "http://[64:ff9b::a9fe:a9fe]/hook",       # NAT64 IPv6
    "http://169.254.169.254.nip.io/hook",     # DNS resolving to link-local metadata IP
    "http://169.254.169.254./hook",           # trailing dot
])
def test_webhook_ssrf_canonical_and_ipv6_blocked(client, url):
    tok, _ = _setup(client)
    r = client.post("/api/mc/alerts/rules", json={"name": "SSRF test", "condition": "unassigned_queued_tasks", "webhook_url": url}, headers=auth(tok))
    assert r.status_code == 422, f"{url} was allowed: {r.status_code}"


def test_webhook_allows_local_and_lan_targets(client):
    tok, _ = _setup(client)
    for url in ("http://127.0.0.1:19000/hook", "http://192.168.1.20/hook"):
        r = client.post("/api/mc/alerts/rules", json={"name": "Local " + url, "condition": "unassigned_queued_tasks", "webhook_url": url}, headers=auth(tok))
        assert r.status_code == 201, f"{url}: {r.text}"


def test_negative_alert_threshold_rejected_and_stuck_count_semantics(client):
    tok, _ = _setup(client)
    r = client.post("/api/mc/alerts/rules", json={"name": "neg", "condition": "task_stuck_count", "threshold": -5}, headers=auth(tok))
    assert r.status_code == 422, r.text


def test_artifact_chunked_oversize_body_returns_413_without_content_length(client):
    tok, proj = _setup(client)
    from app.routers.artifacts import MAX_JSON_BODY_BYTES

    def stream():
        yield b'{"project_id":"' + proj["id"].encode() + b'","filename":"big.bin","content_base64":"'
        chunk = b"A" * (1024 * 1024)
        sent = 0
        while sent < MAX_JSON_BODY_BYTES + 1024 * 1024:
            yield chunk
            sent += len(chunk)
        yield b'"}'

    r = client.post("/api/mc/artifacts", content=stream(), headers={**auth(tok), "Content-Type": "application/json"})
    assert r.status_code == 413, f"expected 413, got {r.status_code}"


def test_project_delete_rollback_preserves_blobs(client, monkeypatch):
    tok, proj = _setup(client)
    up = client.post("/api/mc/artifacts", json={"project_id": proj["id"], "filename": "keep.md", "content_base64": "a2VlcA==", "content_type": "text/markdown"}, headers=auth(tok)).json()
    art_id = up["id"]
    from app.routers.artifacts import _storage_dir

    blob = _storage_dir() / f"{art_id}.bin"
    assert blob.exists()

    # Force DB commit to fail during project deletion -> blob must NOT have been unlinked beforehand
    from sqlalchemy.orm import Session
    orig_commit = Session.commit
    failed_once = {"done": False}
    def fail_commit_once(self):
        if not failed_once["done"]:
            failed_once["done"] = True
            self.rollback()
            raise RuntimeError("simulated commit failure")
        return orig_commit(self)

    monkeypatch.setattr(Session, "commit", fail_commit_once)
    with pytest.raises(Exception):
        client.delete(f"/api/mc/projects/{proj['id']}", headers=auth(tok))
    assert blob.exists(), "blob was deleted before DB transaction committed"
