"""Tests for Tier 3.9 Pipelines (templates, DAG validation, runs, hook promotion)."""

from __future__ import annotations

import pytest
from sqlalchemy import select

from app.database import SessionLocal
from app.models import AuditEvent, Task
from app.services_pipelines import StepValidationError, validate_steps

from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    issue_token,
    setup_admin,
)


@pytest.fixture()
def env(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Apollo Pipelines")
    return {"client": client, "token": token, "project_id": project["id"]}


def make_template(client, token, name="Release flow", steps=None, **extra):
    if steps is None:
        steps = [
            {"key": "draft", "title": "Draft release notes"},
            {"key": "review", "title": "Review notes"},
            {"key": "publish", "title": "Publish release"},
        ]
    resp = client.post(
        "/api/mc/pipelines/templates",
        json={"name": name, "steps": steps, **extra},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def start_run(client, token, template_id, project_id, **extra):
    resp = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": template_id, "project_id": project_id, **extra},
        headers=auth(token),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def patch_task(client, token, task_id, payload):
    resp = client.patch(f"/api/mc/tasks/{task_id}", json=payload, headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


def project_tasks(client, token, project_id):
    resp = client.get(f"/api/mc/tasks?project_id={project_id}&limit=500", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


def get_run(client, token, run_id):
    resp = client.get(f"/api/mc/pipeline-runs/{run_id}", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# Pure validation + API 422 validation


def test_validate_steps_sequential_default_and_parallel_root():
    steps = validate_steps(
        [
            {"title": "Draft"},
            {"key": "  review-notes ", "title": "  Review  ", "role_hint": " reviewer "},
            {"key": "qa", "title": "QA", "depends_on": []},
            {"key": "ship", "title": "Ship", "depends_on": ["review-notes", "qa"]},
        ]
    )
    assert [s["key"] for s in steps] == ["step-1", "review-notes", "qa", "ship"]
    assert steps[0]["depends_on"] == []
    assert steps[1]["depends_on"] == ["step-1"]
    assert steps[1]["title"] == "Review"
    assert steps[1]["role_hint"] == "reviewer"
    # Explicit [] overrides sequential default -> parallel root.
    assert steps[2]["depends_on"] == []
    assert steps[3]["depends_on"] == ["review-notes", "qa"]


@pytest.mark.parametrize(
    "steps, fragment",
    [
        ([], "1 to 50"),
        ([{"key": "a", "title": "A"}, {"key": "a", "title": "B"}], "Duplicate"),
        ([{"key": "a", "title": "A", "depends_on": ["a"]}], "itself"),
        ([{"key": "a", "title": "A", "depends_on": ["ghost"]}], "unknown"),
        (
            [
                {"key": "a", "title": "A", "depends_on": ["b"]},
                {"key": "b", "title": "B", "depends_on": ["a"]},
            ],
            "dependency cycle",
        ),
        (
            [
                {"key": "a", "title": "A", "depends_on": ["c"]},
                {"key": "b", "title": "B", "depends_on": ["a"]},
                {"key": "c", "title": "C", "depends_on": ["b"]},
            ],
            "dependency cycle",
        ),
        ([{"key": "a", "title": "   "}], "title"),
        ([{"key": "bad key!", "title": "A"}], "key"),
        ([{"title": "ok", "description": "x" * 4001}], "description"),
    ],
)
def test_validate_steps_rejects_invalid_payloads(steps, fragment):
    with pytest.raises(StepValidationError) as exc:
        validate_steps(steps)
    assert fragment.lower() in str(exc.value).lower()


def test_template_step_validation_http_422(env):
    client, token = env["client"], env["token"]
    too_many = [{"key": f"s{i}", "title": f"Step {i}"} for i in range(51)]
    for bad_steps in (
        [],
        too_many,
        [{"key": "a", "title": "A"}, {"key": "a", "title": "B"}],
        [{"key": "a", "title": "A", "depends_on": ["a"]}],
        [{"key": "a", "title": "A", "depends_on": ["missing"]}],
        [{"title": ""}],
        [
            {"key": "a", "title": "A", "depends_on": ["b"]},
            {"key": "b", "title": "B", "depends_on": ["a"]},
        ],
    ):
        resp = client.post(
            "/api/mc/pipelines/templates",
            json={"name": "Bad", "steps": bad_steps},
            headers=auth(token),
        )
        assert resp.status_code == 422, resp.text


# ---------------------------------------------------------------------------
# Template CRUD, permissions, archive & snapshot isolation


def test_template_crud_and_permissions(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    member = create_member(client)
    member_token = member["token"]

    # Unauthenticated rejected on list/create/get.
    assert client.get("/api/mc/pipelines/templates").status_code == 401
    assert client.post("/api/mc/pipelines/templates", json={"name": "x", "steps": []}).status_code == 401

    # Member cannot create or edit templates, but CAN read library.
    assert (
        client.post(
            "/api/mc/pipelines/templates",
            json={"name": "M", "steps": [{"title": "A"}]},
            headers=auth(member_token),
        ).status_code
        == 403
    )
    tpl = make_template(client, admin_token)
    assert len(tpl["steps"]) == 3
    assert tpl["steps"][1]["depends_on"] == ["draft"]
    assert tpl["archived"] is False

    listing = client.get("/api/mc/pipelines/templates", headers=auth(member_token))
    assert listing.status_code == 200
    assert listing.json()["total"] == 1

    got = client.get(f"/api/mc/pipelines/templates/{tpl['id']}", headers=auth(member_token))
    assert got.status_code == 200 and got.json()["name"] == "Release flow"
    assert (
        client.get("/api/mc/pipelines/templates/does-not-exist", headers=auth(member_token)).status_code
        == 404
    )

    edit_member = client.patch(
        f"/api/mc/pipelines/templates/{tpl['id']}",
        json={"description": "nope"},
        headers=auth(member_token),
    )
    assert edit_member.status_code == 403

    edit_admin = client.patch(
        f"/api/mc/pipelines/templates/{tpl['id']}",
        json={"description": "Updated description", "archived": True},
        headers=auth(admin_token),
    )
    assert edit_admin.status_code == 200
    assert edit_admin.json()["description"] == "Updated description"
    assert edit_admin.json()["archived"] is True

    # Unarchive via PATCH allowed both ways.
    un = client.patch(
        f"/api/mc/pipelines/templates/{tpl['id']}",
        json={"archived": False},
        headers=auth(admin_token),
    )
    assert un.status_code == 200 and un.json()["archived"] is False

    # Invalid steps on PATCH rejected 422.
    bad_patch = client.patch(
        f"/api/mc/pipelines/templates/{tpl['id']}",
        json={"steps": [{"title": "ok"}, {"title": "ok2", "depends_on": ["nope"]}]},
        headers=auth(admin_token),
    )
    assert bad_patch.status_code == 422


def test_archive_and_soft_delete_block_new_runs_and_are_idempotent(env):
    client, token = env["client"], env["token"]
    project_id = env["project_id"]

    tpl = make_template(client, token)
    # Member can start run before archive.
    member_token = create_member(client)["token"]
    run_before = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": tpl["id"], "project_id": project_id},
        headers=auth(member_token),
    )
    assert run_before.status_code == 201, run_before.text

    for _ in range(2):
        resp = client.post(
            f"/api/mc/pipelines/templates/{tpl['id']}/archive", headers=auth(token)
        )
        assert resp.status_code == 200
        assert resp.json()["archived"] is True

    # Archived templates excluded from default list, present in archived=true.
    active_list = client.get("/api/mc/pipelines/templates", headers=auth(token)).json()
    archived_list = client.get(
        "/api/mc/pipelines/templates?archived=true", headers=auth(token)
    ).json()
    assert active_list["total"] == 0
    assert archived_list["total"] == 1

    # Starting run from archived template -> 409 with clear detail.
    blocked = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": tpl["id"], "project_id": project_id},
        headers=auth(token),
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "Template is archived"

    # DELETE soft-archives (204) and preserves existing runs.
    tpl2 = make_template(client, token, name="Second flow")
    dele = client.delete(f"/api/mc/pipelines/templates/{tpl2['id']}", headers=auth(token))
    assert dele.status_code == 204
    assert client.get(f"/api/mc/pipelines/templates/{tpl2['id']}", headers=auth(token)).json()[
        "archived"
    ] is True
    after_delete = get_run(client, token, run_before.json()["id"])
    assert after_delete["steps"][0]["status"] == "ready"

    # Unarchive endpoint re-enables runs.
    client.post(f"/api/mc/pipelines/templates/{tpl2['id']}/unarchive", headers=auth(token))
    ok = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": tpl2["id"], "project_id": project_id},
        headers=auth(token),
    )
    assert ok.status_code == 201


def test_editing_template_does_not_change_existing_run_snapshot(env):
    client, token = env["client"], env["token"]
    tpl = make_template(client, token, description="Original description")
    run = start_run(client, token, tpl["id"], env["project_id"])
    snap_before = run["snapshot"]

    patch_resp = client.patch(
        f"/api/mc/pipelines/templates/{tpl['id']}",
        json={
            "name": "Completely renamed",
            "description": "Brand new description",
            "steps": [{"key": "only", "title": "Only new step"}],
        },
        headers=auth(token),
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["name"] == "Completely renamed"

    after = get_run(client, token, run["id"])
    assert after["template_name"] == "Release flow"
    assert after["snapshot"] == snap_before
    assert after["snapshot"]["name"] == "Release flow"
    assert after["snapshot"]["description"] == "Original description"
    assert [s["title"] for s in after["steps"]] == [
        "Draft release notes",
        "Review notes",
        "Publish release",
    ]
    assert after["steps"][1]["depends_on"] == ["draft"]


# ---------------------------------------------------------------------------
# Sequential lifecycle via real PATCH endpoint + hook idempotency


def test_sequential_run_promotes_one_ready_step_at_a_time(env):
    client, token = env["client"], env["token"]
    pid = env["project_id"]
    agent = create_agent(client, token, name="Worker Bee", scopes=["tasks:read", "tasks:write"])
    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], pid, assignee_agent_id=agent["id"])
    rid = run["id"]

    # Exactly ONE task created; title prefixed and description carries run metadata.
    tasks_resp = project_tasks(client, token, pid)
    assert tasks_resp["total"] == 1
    assert run["steps"][0]["task_id"] is not None
    assert run["steps"][1]["task_id"] is None and run["steps"][2]["task_id"] is None
    t1 = run["steps"][0]
    assert t1["status"] == "ready"
    assert t1["task_status"] == "queued"
    assert t1["task_assignee_agent_id"] == agent["id"]
    task1 = client.get(f"/api/mc/tasks/{t1['task_id']}", headers=auth(token)).json()
    assert task1["title"].startswith("Release flow · Draft release notes")
    assert run["id"] in task1["description"]
    assert run["progress"] == {"done_steps": 0, "total_steps": 3}

    # /sync while queued never materializes step 2.
    synced = client.post(f"/api/mc/pipeline-runs/{rid}/sync", headers=auth(token)).json()
    assert synced["steps"][1]["task_id"] is None
    assert project_tasks(client, token, pid)["total"] == 1

    # in_progress -> running step, still no new task.
    patch_task(client, token, t1["task_id"], {"status": "in_progress"})
    mid = get_run(client, token, rid)
    assert mid["steps"][0]["status"] == "running"
    assert mid["steps"][0]["task_status"] == "in_progress"
    assert mid["steps"][1]["task_id"] is None
    assert mid["progress"]["done_steps"] == 0

    # done -> step 2 materialized immediately with inherited default assignee.
    patch_task(client, token, t1["task_id"], {"status": "done", "result": "Drafted!"})
    after1 = get_run(client, token, rid)
    assert after1["status"] == "active"
    assert after1["progress"] == {"done_steps": 1, "total_steps": 3}
    assert after1["steps"][0]["status"] == "done"
    assert after1["steps"][0]["completed_at"] is not None
    s2_task = after1["steps"][1]["task_id"]
    assert s2_task is not None and after1["steps"][2]["task_id"] is None
    assert after1["steps"][1]["task_status"] == "queued"
    assert after1["steps"][1]["task_assignee_agent_id"] == agent["id"]

    # Idempotency: re-saving done task 1 (title edit or repeated done) spawns NO duplicates.
    total_before = project_tasks(client, token, pid)["total"]
    patch_task(client, token, t1["task_id"], {"title": "Edited after completion"})
    patch_task(client, token, t1["task_id"], {"status": "done", "result": "Drafted v2"})
    after_idem = get_run(client, token, rid)
    assert project_tasks(client, token, pid)["total"] == total_before
    assert after_idem["steps"][1]["task_id"] == s2_task
    assert after_idem["progress"]["done_steps"] == 1

    # Finish step 2 -> step 3 materializes.
    patch_task(client, token, s2_task, {"status": "done"})
    after2 = get_run(client, token, rid)
    s3_task = after2["steps"][2]["task_id"]
    assert s3_task is not None and after2["status"] == "active"

    # Finish final step -> run completed with completed_at.
    patch_task(client, token, s3_task, {"status": "done"})
    final = get_run(client, token, rid)
    assert final["status"] == "completed"
    assert final["completed_at"] is not None
    assert final["progress"] == {"done_steps": 3, "total_steps": 3}
    assert all(s["status"] == "done" for s in final["steps"])
    assert project_tasks(client, token, pid)["total"] == 3

    # Re-saving final task after run completed does NOT reopen or duplicate anything.
    patch_task(client, token, s3_task, {"title": "Final renamed"})
    final_again = get_run(client, token, rid)
    assert final_again["status"] == "completed"
    assert project_tasks(client, token, pid)["total"] == 3


def test_long_titles_truncated_to_300_chars(env):
    client, token = env["client"], env["token"]
    tpl = make_template(
        client,
        token,
        name="X" * 200,
        steps=[{"key": "big", "title": "T" * 300}],
    )
    run = start_run(client, token, tpl["id"], env["project_id"])
    tid = run["steps"][0]["task_id"]
    task = client.get(f"/api/mc/tasks/{tid}", headers=auth(token)).json()
    assert len(task["title"]) == 300
    assert task["title"].startswith("XXX")


def test_parallel_dag_fan_out_and_fan_in(env):
    client, token = env["client"], env["token"]
    pid = env["project_id"]
    tpl = make_template(
        client,
        token,
        name="Fan out",
        steps=[
            {"key": "a", "title": "Root A", "depends_on": []},
            {"key": "b", "title": "Branch B", "depends_on": ["a"]},
            {"key": "c", "title": "Branch C", "depends_on": ["a"]},
            {"key": "d", "title": "Join D", "depends_on": ["b", "c"]},
        ],
    )
    run = start_run(client, token, tpl["id"], pid)
    rid = run["id"]
    by_key = {s["step_key"]: s for s in run["steps"]}
    assert by_key["a"]["task_id"] is not None
    assert by_key["b"]["task_id"] is None
    assert by_key["c"]["task_id"] is None
    assert by_key["d"]["task_id"] is None

    # Complete A -> BOTH B and C materialize simultaneously, D stays waiting.
    patch_task(client, token, by_key["a"]["task_id"], {"status": "done"})
    after_a = {s["step_key"]: s for s in get_run(client, token, rid)["steps"]}
    assert after_a["b"]["task_id"] is not None
    assert after_a["c"]["task_id"] is not None
    assert after_a["d"]["task_id"] is None

    # Complete B only -> D still blocked on C.
    patch_task(client, token, after_a["b"]["task_id"], {"status": "done"})
    after_b = {s["step_key"]: s for s in get_run(client, token, rid)["steps"]}
    assert after_b["d"]["task_id"] is None
    assert after_b["d"]["status"] == "waiting"

    # Complete C -> D materializes; run completes when D done.
    patch_task(client, token, after_a["c"]["task_id"], {"status": "done"})
    after_c = {s["step_key"]: s for s in get_run(client, token, rid)["steps"]}
    assert after_c["d"]["task_id"] is not None
    patch_task(client, token, after_c["d"]["task_id"], {"status": "done"})
    done = get_run(client, token, rid)
    assert done["status"] == "completed"
    assert done["progress"]["done_steps"] == 4


# ---------------------------------------------------------------------------
# Pause, resume, cancel, sync, and failed-step retry


def test_pause_blocks_promotion_until_resume(env):
    client, token = env["client"], env["token"]
    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], env["project_id"])
    rid = run["id"]
    t1 = run["steps"][0]["task_id"]

    paused = client.post(f"/api/mc/pipeline-runs/{rid}/pause", headers=auth(token))
    assert paused.status_code == 200 and paused.json()["status"] == "paused"

    # Completing the current task while paused does NOT create the next task.
    patch_task(client, token, t1, {"status": "done"})
    mid = get_run(client, token, rid)
    assert mid["status"] == "paused"
    assert mid["steps"][0]["status"] == "done"
    assert mid["steps"][1]["task_id"] is None
    assert project_tasks(client, token, env["project_id"])["total"] == 1

    # Resume materializes the newly unblocked step.
    resumed = client.post(f"/api/mc/pipeline-runs/{rid}/resume", headers=auth(token))
    assert resumed.status_code == 200
    body = resumed.json()
    assert body["status"] == "active"
    assert body["steps"][1]["task_id"] is not None
    assert project_tasks(client, token, env["project_id"])["total"] == 2


def test_cancel_run_marks_unstarted_skipped_and_never_promotes(env):
    client, token = env["client"], env["token"]
    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], env["project_id"])
    rid = run["id"]
    t1 = run["steps"][0]["task_id"]

    cancelled = client.post(f"/api/mc/pipeline-runs/{rid}/cancel", headers=auth(token))
    assert cancelled.status_code == 200
    body = cancelled.json()
    assert body["status"] == "cancelled"
    assert body["completed_at"] is not None
    assert body["steps"][1]["status"] == "skipped"
    assert body["steps"][2]["status"] == "skipped"
    # Existing task left alive, but its later completion never promotes steps.
    assert body["steps"][0]["task_id"] == t1

    patch_task(client, token, t1, {"status": "done"})
    after = get_run(client, token, rid)
    assert after["status"] == "cancelled"
    assert after["steps"][1]["task_id"] is None
    assert project_tasks(client, token, env["project_id"])["total"] == 1

    # Pause on cancelled run -> 409.
    assert client.post(f"/api/mc/pipeline-runs/{rid}/pause", headers=auth(token)).status_code == 409


def test_failed_step_sets_run_failed_and_retry_creates_replacement_task(env):
    client, token = env["client"], env["token"]
    pid = env["project_id"]
    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], pid)
    rid = run["id"]
    old_task_id = run["steps"][0]["task_id"]
    step0_id = run["steps"][0]["id"]

    patch_task(client, token, old_task_id, {"status": "failed", "result": "Compiler crashed"})
    failed = get_run(client, token, rid)
    assert failed["status"] == "failed"
    assert failed["steps"][0]["status"] == "failed"
    assert failed["steps"][0]["task_status"] == "failed"
    assert failed["steps"][1]["task_id"] is None

    # Sync is idempotent and does not promote past a failed dependency.
    synced = client.post(f"/api/mc/pipeline-runs/{rid}/sync", headers=auth(token)).json()
    assert synced["status"] == "failed" and synced["steps"][1]["task_id"] is None

    # Retrying a non-failed step is rejected 409.
    assert (
        client.post(
            f"/api/mc/pipeline-runs/{rid}/steps/{run['steps'][1]['id']}/retry", headers=auth(token)
        ).status_code
        == 409
    )

    retried = client.post(
        f"/api/mc/pipeline-runs/{rid}/steps/{step0_id}/retry", headers=auth(token)
    )
    assert retried.status_code == 200, retried.text
    body = retried.json()
    assert body["status"] == "active"
    new_task_id = body["steps"][0]["task_id"]
    assert new_task_id is not None and new_task_id != old_task_id
    assert body["steps"][0]["status"] == "ready"
    assert body["steps"][0]["task_status"] == "queued"

    # Old failed task still exists in task list alongside replacement + step 2 later.
    all_tasks = project_tasks(client, token, pid)
    ids = {t["id"] for t in all_tasks["items"]}
    assert old_task_id in ids and new_task_id in ids and all_tasks["total"] == 2

    # Complete replacement -> pipeline advances to step 2.
    patch_task(client, token, new_task_id, {"status": "done"})
    advanced = get_run(client, token, rid)
    assert advanced["status"] == "active"
    assert advanced["steps"][1]["task_id"] is not None


def test_sync_reconciles_direct_db_task_updates(env):
    client, token = env["client"], env["token"]
    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], env["project_id"])
    rid = run["id"]
    t1 = run["steps"][0]["task_id"]

    # Bypass PATCH (and thus the hook) by writing directly to the DB.
    db = SessionLocal()
    try:
        task = db.get(Task, t1)
        task.status = "done"
        db.commit()
    finally:
        db.close()

    assert get_run(client, token, rid)["steps"][1]["task_id"] is None
    synced = client.post(f"/api/mc/pipeline-runs/{rid}/sync", headers=auth(token)).json()
    assert synced["steps"][0]["status"] == "done"
    assert synced["steps"][1]["task_id"] is not None
    assert synced["progress"]["done_steps"] == 1


# ---------------------------------------------------------------------------
# Listing filters, visibility/isolation, agent permissions, audit


def test_run_list_filters_totals_and_current_step_title(env):
    client, token = env["client"], env["token"]
    pid = env["project_id"]
    other = create_project(client, token, name="Other project")["id"]
    tpl = make_template(client, token, name="List flow")
    r1 = start_run(client, token, tpl["id"], pid)
    r2 = start_run(client, token, tpl["id"], pid)
    r3 = start_run(client, token, tpl["id"], other)

    listing = client.get(f"/api/mc/pipeline-runs?project_id={pid}", headers=auth(token)).json()
    assert listing["total"] == 2
    ids = {item["id"] for item in listing["items"]}
    assert r1["id"] in ids and r2["id"] in ids and r3["id"] not in ids
    first = next(i for i in listing["items"] if i["id"] == r1["id"])
    assert first["current_step_title"] == "Draft release notes"
    assert first["progress"] == {"done_steps": 0, "total_steps": 3}

    patch_task(client, token, r1["steps"][0]["task_id"], {"status": "in_progress"})
    listing_active_step = client.get(
        f"/api/mc/pipeline-runs?project_id={pid}&limit=10&offset=0", headers=auth(token)
    ).json()
    assert listing_active_step["total"] == 2

    client.post(f"/api/mc/pipeline-runs/{r2['id']}/cancel", headers=auth(token))
    cancelled_only = client.get(
        f"/api/mc/pipeline-runs?project_id={pid}&status=cancelled", headers=auth(token)
    ).json()
    assert cancelled_only["total"] == 1
    assert cancelled_only["items"][0]["id"] == r2["id"]
    active_only = client.get(
        f"/api/mc/pipeline-runs?project_id={pid}&status=active", headers=auth(token)
    ).json()
    assert active_only["total"] == 1

    # Pagination total remains total matching rows.
    paged = client.get(f"/api/mc/pipeline-runs?project_id={pid}&limit=1&offset=1", headers=auth(token)).json()
    assert paged["total"] == 2 and len(paged["items"]) == 1


def test_permissions_unauthenticated_member_and_cross_project_agent(client):
    admin = setup_admin(client)
    token = admin["token"]
    pid = create_project(client, token, name="Visible")["id"]
    other_pid = create_project(client, token, name="Hidden")["id"]

    tpl = make_template(client, token)
    run = start_run(client, token, tpl["id"], pid)
    rid = run["id"]

    # Unauthenticated -> 401 on run endpoints.
    assert client.get(f"/api/mc/pipeline-runs/{rid}").status_code == 401
    assert client.get("/api/mc/pipeline-runs").status_code == 401
    assert client.post(f"/api/mc/pipeline-runs/{rid}/pause").status_code == 401

    # Agent token with NO tasks:write scope cannot start runs (403).
    ro_agent = create_agent(client, token, name="ReadOnly", scopes=["tasks:read"])
    ro_token = issue_token(client, token, ro_agent["id"], {"scopes": ["tasks:read"]})["token"]
    resp_no_scope = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": tpl["id"], "project_id": pid},
        headers=auth(ro_token),
    )
    assert resp_no_scope.status_code == 403

    # Agent member of `pid` with tasks:write CAN start runs and list project runs.
    member_agent = create_agent(
        client, token, name="MemberAgent", scopes=["tasks:read", "tasks:write"], project_ids=[pid]
    )
    member_token = issue_token(
        client, token, member_agent["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    started = client.post(
        "/api/mc/pipelines/runs",
        json={"template_id": tpl["id"], "project_id": pid},
        headers=auth(member_token),
    )
    assert started.status_code == 201, started.text
    assert client.get(f"/api/mc/pipeline-runs/{rid}", headers=auth(member_token)).status_code == 200
    assert (
        client.get(f"/api/mc/pipeline-runs/{started.json()['id']}", headers=auth(member_token)).status_code
        == 200
    )

    # Agent belonging ONLY to a different project gets 404 on run detail (non-disclosure).
    outsider = create_agent(
        client,
        token,
        name="Outsider",
        scopes=["tasks:read", "tasks:write"],
        project_ids=[other_pid],
    )
    outsider_token = issue_token(
        client, token, outsider["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    assert client.get(f"/api/mc/pipeline-runs/{rid}", headers=auth(outsider_token)).status_code == 404
    # Outsider cannot start a run in a project it does not belong to either (404).
    assert (
        client.post(
            "/api/mc/pipelines/runs",
            json={"template_id": tpl["id"], "project_id": pid},
            headers=auth(outsider_token),
        ).status_code
        == 404
    )
    # List for outsider excludes run from another project.
    outsider_list = client.get("/api/mc/pipeline-runs", headers=auth(outsider_token)).json()
    assert all(item["project_id"] != pid for item in outsider_list["items"])

    # Cross-template unknown / bad assignee validation.
    assert (
        client.post(
            "/api/mc/pipelines/runs",
            json={"template_id": "missing-template", "project_id": pid},
            headers=auth(token),
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/mc/pipelines/runs",
            json={"template_id": tpl["id"], "project_id": pid, "assignee_agent_id": "no-agent"},
            headers=auth(token),
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/pipelines/runs",
            json={
                "template_id": tpl["id"],
                "project_id": pid,
                "assignee_by_step": {"unknown_step": member_agent["id"]},
            },
            headers=auth(token),
        ).status_code
        == 422
    )


def test_assignee_by_step_mapping_applied(env):
    client, token = env["client"], env["token"]
    a1 = create_agent(client, token, name="Alpha")["id"]
    a2 = create_agent(client, token, name="Beta")["id"]
    tpl = make_template(client, token)
    run = start_run(
        client,
        token,
        tpl["id"],
        env["project_id"],
        assignee_agent_id=a1,
        assignee_by_step={"review": a2},
    )
    assert run["steps"][0]["task_assignee_agent_id"] == a1
    patch_task(client, token, run["steps"][0]["task_id"], {"status": "done"})
    after = get_run(client, token, run["id"])
    assert after["steps"][1]["task_assignee_agent_id"] == a2


def test_audit_events_recorded_without_secrets(env):
    client, token = env["client"], env["token"]
    tpl = make_template(client, token, name="Audited flow")
    run = start_run(client, token, tpl["id"], env["project_id"])
    patch_task(client, token, run["steps"][0]["task_id"], {"status": "done"})
    client.post(f"/api/mc/pipelines/templates/{tpl['id']}/archive", headers=auth(token))

    db = SessionLocal()
    try:
        events = list(db.scalars(select(AuditEvent)).all())
    finally:
        db.close()
    actions = [e.action for e in events]
    assert "pipeline_template.created" in actions
    assert "pipeline_run.created" in actions
    assert "task.created" in actions
    assert "pipeline_template.archived" in actions
    # Summaries never contain raw agent/session tokens.
    for e in events:
        assert token not in (e.summary or "")
        assert token not in str(e.event_metadata or {})
