"""Tests for Wave-3 W35 Visual Pipeline DAG canvas (workflow_dag)."""

from __future__ import annotations

import pytest
from sqlalchemy import func, select

from app import services_task_hooks
from app.database import SessionLocal
from app.models import Task
from app.models_pipelines import PipelineTemplate
from app.models_workflow_dag import WorkflowDagSpec
from app.services_pipelines import validate_steps
from app.services_task_hooks import clear_task_status_hooks
from app.services_workflow_dag import analyze_dag, compute_layout

from tests.helpers import (
    auth,
    create_agent,
    create_project,
    issue_token,
    setup_admin,
)


@pytest.fixture()
def env(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="DAG Project")
    return {"client": client, "token": token, "project_id": project["id"]}


def _save(client, token, nodes, name="Canvas DAG", **extra):
    resp = client.post(
        "/api/mc/workflow-dag/save",
        json={"name": name, "nodes": nodes, **extra},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _patch_task_done(client, token, task_id, result="OK done"):
    resp = client.patch(
        f"/api/mc/tasks/{task_id}",
        json={"status": "done", "result": result},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _get_run(client, token, run_id):
    resp = client.get(f"/api/mc/workflow-dag/runs/{run_id}", headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


def _steps_by_key(run_payload):
    return {s["step_key"]: s for s in run_payload["steps"]}


# ---------------------------------------------------------------------------
# Pure analyze_dag + compute_layout


def test_analyze_linear_dag():
    nodes = [
        {"key": "a", "title": "A", "depends_on": []},
        {"key": "b", "title": "B", "depends_on": ["a"]},
        {"key": "c", "title": "C", "depends_on": ["b"]},
    ]
    result = analyze_dag(nodes)
    assert result["valid"] is True, result
    assert result["errors"] == []
    assert result["topological_order"] == ["a", "b", "c"]
    assert result["levels"] == [["a"], ["b"], ["c"]]
    positions = compute_layout(result["levels"])
    assert positions == {
        "a": {"x": 80.0, "y": 80.0},
        "b": {"x": 340.0, "y": 80.0},
        "c": {"x": 600.0, "y": 80.0},
    }


def test_analyze_diamond_and_parallel_roots():
    diamond = [
        {"key": "root", "title": "Root", "depends_on": []},
        {"key": "a", "title": "A", "depends_on": ["root"]},
        {"key": "b", "title": "B", "depends_on": ["root"]},
        {"key": "join", "title": "Join", "depends_on": ["a", "b"]},
    ]
    result = analyze_dag(diamond)
    assert result["valid"] is True
    assert result["levels"][0] == ["root"]
    assert result["levels"][1] == ["a", "b"]
    assert result["levels"][2] == ["join"]

    two_roots = analyze_dag(
        [
            {"key": "r2", "title": "R2", "depends_on": []},
            {"key": "r1", "title": "R1", "depends_on": []},
        ]
    )
    assert two_roots["levels"] == [["r1", "r2"]]
    assert two_roots["topological_order"] == ["r1", "r2"]


@pytest.mark.parametrize(
    "nodes,edges,fragment",
    [
        ([], None, "Graph must have at least 1 node"),
        (
            [
                {"key": "a", "title": "A", "depends_on": ["b"]},
                {"key": "b", "title": "B", "depends_on": ["c"]},
                {"key": "c", "title": "C", "depends_on": ["a"]},
            ],
            None,
            "cycle",
        ),
        (
            [{"key": "a", "title": "A", "depends_on": []}, {"key": "a", "title": "A2"}],
            None,
            "Duplicate",
        ),
        ([{"key": "a", "title": "A", "depends_on": ["ghost"]}], None, "ghost"),
        (
            [{"key": "a", "title": "A", "depends_on": ["a"]}],
            None,
            "itself",
        ),
        ([{"key": "bad key", "title": "A"}], None, "key"),
        ([{"key": "a", "title": "   "}], None, "title"),
        ([{"key": "a", "title": "x" * 301}], None, "300"),
        (
            [
                {"key": "a", "title": "A"},
                {"key": "b", "title": "B"},
                {
                    "key": "c",
                    "title": "C",
                    "depends_on": ["a"],
                    "condition": {"from_step": "b", "operator": "equals", "value": "x"},
                },
            ],
            None,
            "upstream",
        ),
        (
            [
                {"key": "a", "title": "A"},
                {
                    "key": "b",
                    "title": "B",
                    "depends_on": ["a"],
                    "condition": {"from_step": "a", "operator": "contains", "value": "x" * 301},
                },
            ],
            None,
            "300",
        ),
        (
            [{"key": "a", "title": "A"}],
            [{"from": "a", "to": "a"}],
            "Self-loop",
        ),
    ],
)
def test_analyze_invalid_cases(nodes, edges, fragment):
    result = analyze_dag(nodes, edges)
    assert result["valid"] is False
    assert any(fragment.lower() in e.lower() for e in result["errors"]), result["errors"]


def test_analyze_cycle_via_edges_and_too_many_nodes():
    nodes = [
        {"key": "a", "title": "A"},
        {"key": "b", "title": "B"},
        {"key": "c", "title": "C"},
    ]
    edges = [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}, {"from": "c", "to": "a"}]
    result = analyze_dag(nodes, edges)
    assert result["valid"] is False
    assert any("a" in e and "b" in e and "c" in e for e in result["errors"])

    many = [{"key": f"n{i}", "title": f"N{i}"} for i in range(51)]
    assert analyze_dag(many)["valid"] is False


# ---------------------------------------------------------------------------
# HTTP validate


def test_validate_endpoint_pure_and_edges_merge(env):
    client, token = env["client"], env["token"]
    resp = client.post(
        "/api/mc/workflow-dag/validate",
        json={"nodes": []},
        headers=auth(token),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["valid"] is False
    assert "Graph must have at least 1 node" in body["errors"]

    # edges merge adds dependency from 'from' to 'to' deterministically.
    resp = client.post(
        "/api/mc/workflow-dag/validate",
        json={
            "nodes": [
                {"key": "a", "title": "A", "depends_on": []},
                {"key": "b", "title": "B", "depends_on": []},
            ],
            "edges": [{"from": "a", "to": "b"}],
        },
        headers=auth(token),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["valid"] is True
    assert body["levels"] == [["a"], ["b"]]

    # Transitive ancestor closure allowed for condition from_step.
    resp = client.post(
        "/api/mc/workflow-dag/validate",
        json={
            "nodes": [
                {"key": "root", "title": "Root", "depends_on": []},
                {"key": "mid", "title": "Mid", "depends_on": ["root"]},
                {
                    "key": "leaf",
                    "title": "Leaf",
                    "depends_on": ["mid"],
                    "condition": {
                        "from_step": "root",
                        "operator": "not_contains",
                        "value": "abort",
                    },
                },
            ]
        },
        headers=auth(token),
    )
    assert resp.status_code == 200 and resp.json()["valid"] is True


# ---------------------------------------------------------------------------
# Save, retrieve, update round-trips


def test_save_and_hydrated_roundtrip_preserves_parallel_roots(env):
    client, token = env["client"], env["token"]
    nodes = [
        {"key": "root-a", "title": "Root A", "description": "parallel root", "depends_on": []},
        {"key": "root-b", "title": "Root B", "depends_on": []},
        {"key": "branch", "title": "Branch", "depends_on": ["root-a"]},
        {
            "key": "gate",
            "title": "Human gate",
            "depends_on": ["root-a", "root-b"],
            "kind": "approval",
            "condition": {
                "from_step": "root-a",
                "operator": "equals",
                "value": "pass",
            },
        },
    ]
    saved = _save(client, token, nodes, nodes_meta=[{"key": "root-b", "x": 999, "y": 444}])
    assert saved["created"] is True
    assert saved["mode"] == "parallel"
    tid = saved["template_id"]

    db = SessionLocal()
    try:
        tpl = db.get(PipelineTemplate, tid)
        assert tpl is not None and tpl.mode == "parallel"
        # Core validator must accept stored steps unchanged.
        normalized = validate_steps(tpl.steps)
        deps_by_key = {s["key"]: s["depends_on"] for s in normalized}
        assert deps_by_key["root-a"] == []
        assert deps_by_key["root-b"] == []
        assert deps_by_key["branch"] == ["root-a"]
        assert deps_by_key["gate"] == ["root-a", "root-b"]
        spec_row = db.scalar(select(WorkflowDagSpec).where(WorkflowDagSpec.template_id == tid))
        assert spec_row is not None
    finally:
        db.close()

    # GET list includes has_dag_spec flags and core templates too.
    client.post(
        "/api/mc/pipelines/templates",
        json={"name": "Core only", "steps": [{"key": "one", "title": "One"}]},
        headers=auth(token),
    )
    listing = client.get("/api/mc/workflow-dag/templates", headers=auth(token)).json()
    assert listing["total"] >= 2
    by_id = {i["id"]: i for i in listing["items"]}
    assert by_id[tid]["has_dag_spec"] is True
    assert by_id[tid]["step_count"] == 4
    assert any(v["has_dag_spec"] is False for v in listing["items"] if v["name"] == "Core only")

    detail = client.get(f"/api/mc/workflow-dag/templates/{tid}", headers=auth(token)).json()
    hydrated = {n["key"]: n for n in detail["nodes"]}
    assert hydrated["root-a"]["depends_on"] == []
    assert hydrated["root-b"]["depends_on"] == []
    assert hydrated["branch"]["depends_on"] == ["root-a"]
    assert hydrated["gate"]["depends_on"] == ["root-a", "root-b"]
    assert hydrated["gate"]["kind"] == "approval"
    assert hydrated["gate"]["condition"]["value"] == "pass"
    assert hydrated["root-b"]["x"] == 999 and hydrated["root-b"]["y"] == 444
    assert hydrated["root-a"]["x"] == 80 and hydrated["root-a"]["y"] == 80

    # Update existing template_id -> created False, template count unchanged.
    db = SessionLocal()
    try:
        before_count = db.scalar(select(func.count()).select_from(PipelineTemplate))
    finally:
        db.close()
    updated = _save(client, token, nodes[:3], name="Canvas DAG v2", template_id=tid)
    assert updated["created"] is False
    assert updated["name"] == "Canvas DAG v2"
    assert updated["nodes"][1]["depends_on"] == []
    db = SessionLocal()
    try:
        after_count = db.scalar(select(func.count()).select_from(PipelineTemplate))
    finally:
        db.close()
    assert after_count == before_count

    # Nonexistent template_id -> 404; invalid DAG -> 422 with structured errors.
    resp = client.post(
        "/api/mc/workflow-dag/save",
        json={"name": "X", "template_id": "missing-id", "nodes": nodes},
        headers=auth(token),
    )
    assert resp.status_code == 404
    resp = client.post(
        "/api/mc/workflow-dag/save",
        json={
            "name": "Bad",
            "nodes": [
                {"key": "a", "title": "A", "depends_on": ["b"]},
                {"key": "b", "title": "B", "depends_on": ["a"]},
            ],
        },
        headers=auth(token),
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["message"] == "Invalid DAG"
    assert resp.json()["detail"]["errors"]


# ---------------------------------------------------------------------------
# End-to-end execution


def test_diamond_parallel_fanout_fanin_execution(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    nodes = [
        {"key": "root", "title": "Root build", "depends_on": []},
        {"key": "branch-a", "title": "Branch A", "depends_on": ["root"]},
        {"key": "branch-b", "title": "Branch B", "depends_on": ["root"]},
        {"key": "join", "title": "Join release", "depends_on": ["branch-a", "branch-b"]},
    ]
    saved = _save(client, token, nodes)
    run_resp = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    )
    assert run_resp.status_code == 200, run_resp.text
    started = run_resp.json()
    run_id = started["run_id"]
    steps = _steps_by_key(started)
    assert steps["root"]["task_id"] is not None
    assert steps["branch-a"]["task_id"] is None
    assert steps["branch-b"]["task_id"] is None

    # Complete root via REST PATCH -> parallel branches materialize.
    _patch_task_done(client, token, steps["root"]["task_id"])
    run = _get_run(client, token, run_id)
    s = _steps_by_key(run)
    assert s["branch-a"]["task_id"] is not None
    assert s["branch-b"]["task_id"] is not None
    assert s["branch-a"]["task_id"] != s["branch-b"]["task_id"]
    assert s["join"]["task_id"] is None

    # Join waits for BOTH branches (fan-in).
    _patch_task_done(client, token, s["branch-a"]["task_id"])
    run = _get_run(client, token, run_id)
    assert _steps_by_key(run)["join"]["task_id"] is None
    _patch_task_done(client, token, s["branch-b"]["task_id"])
    run = _get_run(client, token, run_id)
    join_task = _steps_by_key(run)["join"]["task_id"]
    assert join_task is not None

    # Run visible from core /pipelines too (shared engine).
    core_run = client.get(f"/api/mc/pipeline-runs/{run_id}", headers=auth(token))
    assert core_run.status_code == 200
    assert core_run.json()["status"] == "active"

    _patch_task_done(client, token, join_task)
    run = _get_run(client, token, run_id)
    assert run["status"] == "completed"


def test_multiple_parallel_roots_materialize_immediately(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    saved = _save(
        client,
        token,
        [
            {"key": "p1", "title": "Parallel 1", "depends_on": []},
            {"key": "p2", "title": "Parallel 2", "depends_on": []},
        ],
    )
    started = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()
    assert len(started["tasks_created"]) == 2
    assert all(s["task_id"] for s in started["steps"])


def test_condition_false_skips_and_downstream_completes(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    # Case-insensitive contains: value "ship-it" is NOT in result "hold for QA".
    saved = _save(
        client,
        token,
        [
            {"key": "root", "title": "Evaluate", "depends_on": []},
            {
                "key": "cond-node",
                "title": "Conditional deploy",
                "depends_on": ["root"],
                "condition": {
                    "from_step": "root",
                    "operator": "contains",
                    "value": "ship-it",
                },
            },
            {"key": "final-node", "title": "Report outcome", "depends_on": ["cond-node"]},
        ],
    )
    run_id = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()["run_id"]

    root_step = _steps_by_key(_get_run(client, token, run_id))["root"]
    _patch_task_done(client, token, root_step["task_id"], result="hold for QA review")

    run = _get_run(client, token, run_id)
    s = _steps_by_key(run)
    assert s["cond-node"]["status"] == "skipped"
    cond_task = client.get(
        f"/api/mc/tasks/{s['cond-node']['task_id']}", headers=auth(token)
    ).json()
    assert cond_task["status"] == "cancelled"
    assert "Skipped by DAG condition" in cond_task["result"]
    # final-node did NOT deadlock on skipped dependency — it materialized.
    assert s["final-node"]["task_id"] is not None

    _patch_task_done(client, token, s["final-node"]["task_id"], result="reported")
    assert _get_run(client, token, run_id)["status"] == "completed"

    # Positive condition test (equals) also verified.
    saved2 = _save(
        client,
        token,
        [
            {"key": "r", "title": "R", "depends_on": []},
            {
                "key": "c",
                "title": "C",
                "depends_on": ["r"],
                "condition": {"from_step": "r", "operator": "equals", "value": "GREEN-LIGHT"},
            },
        ],
        name="Equals condition",
    )
    run2_id = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved2["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()["run_id"]
    r_step = _steps_by_key(_get_run(client, token, run2_id))["r"]
    _patch_task_done(client, token, r_step["task_id"], result="green-light")
    run2 = _get_run(client, token, run2_id)
    assert _steps_by_key(run2)["c"]["status"] in ("ready", "running", "done")


def test_approval_gate_holds_review_and_blocks_downstream(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    saved = _save(
        client,
        token,
        [
            {"key": "build", "title": "Build artifact", "depends_on": []},
            {
                "key": "approve",
                "title": "Human sign-off",
                "depends_on": ["build"],
                "kind": "approval",
            },
            {"key": "deploy", "title": "Deploy prod", "depends_on": ["approve"]},
        ],
    )
    run_id = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()["run_id"]

    build_step = _steps_by_key(_get_run(client, token, run_id))["build"]
    _patch_task_done(client, token, build_step["task_id"])

    run = _get_run(client, token, run_id)
    s = _steps_by_key(run)
    approve_task = s["approve"]["task_id"]
    assert approve_task is not None
    assert s["approve"]["kind"] == "approval"
    # Approval task held in review and downstream NOT materialized.
    task_payload = client.get(
        f"/api/mc/tasks/{approve_task}", headers=auth(token)
    ).json()
    assert task_payload["status"] == "review"
    assert s["deploy"]["task_id"] is None

    # Reconcile polls keep task in review (no accidental requeue).
    _get_run(client, token, run_id)
    task_payload = client.get(
        f"/api/mc/tasks/{approve_task}", headers=auth(token)
    ).json()
    assert task_payload["status"] == "review"

    _patch_task_done(client, token, approve_task, result="Approved by human")
    run = _get_run(client, token, run_id)
    deploy_task = _steps_by_key(run)["deploy"]["task_id"]
    assert deploy_task is not None
    _patch_task_done(client, token, deploy_task)
    assert _get_run(client, token, run_id)["status"] == "completed"


def test_hook_self_heals_after_clear_task_status_hooks(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    saved = _save(
        client,
        token,
        [
            {"key": "a", "title": "A", "depends_on": []},
            {
                "key": "gate",
                "title": "Gate",
                "depends_on": ["a"],
                "kind": "approval",
            },
        ],
    )
    run_id = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()["run_id"]

    # Simulate another test suite wiping task hooks (restore afterwards so no leak).
    original_hooks = list(services_task_hooks._HOOKS)
    clear_task_status_hooks()
    try:
        assert services_task_hooks._HOOKS == []

        # Next DAG endpoint call re-registers DAG hook idempotently.
        _get_run(client, token, run_id)
        _get_run(client, token, run_id)
        dag_hooks = [
            fn for fn in services_task_hooks._HOOKS if fn.__name__ == "on_dag_task_status_changed"
        ]
        assert len(dag_hooks) == 1

        a_step = _steps_by_key(_get_run(client, token, run_id))["a"]
        _patch_task_done(client, token, a_step["task_id"])
        run = _get_run(client, token, run_id)
        gate = _steps_by_key(run)["gate"]
        assert gate["task_id"] is not None
        assert client.get(f"/api/mc/tasks/{gate['task_id']}", headers=auth(token)).json()["status"] == "review"
    finally:
        clear_task_status_hooks()
        for fn in original_hooks:
            services_task_hooks.register_task_status_hook(fn)
        from app.services_workflow_dag import ensure_hooks_registered
        ensure_hooks_registered()


def test_assignee_agent_membership_and_run_listing(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    member = create_agent(client, token, "Member Bot", project_ids=[project_id])
    other_project = create_project(client, token, name="Other Project")
    outsider = create_agent(
        client, token, "Outsider Bot", project_ids=[other_project["id"]]
    )

    saved = _save(client, token, [{"key": "only", "title": "Only task", "depends_on": []}])

    # Non-member assignee rejected with 400.
    resp = client.post(
        "/api/mc/workflow-dag/run",
        json={
            "template_id": saved["template_id"],
            "project_id": project_id,
            "assignee_agent_id": outsider["id"],
        },
        headers=auth(token),
    )
    assert resp.status_code == 400, resp.text

    # Member assignee assigned onto materialized tasks.
    run = client.post(
        "/api/mc/workflow-dag/run",
        json={
            "template_id": saved["template_id"],
            "project_id": project_id,
            "assignee_agent_id": member["id"],
        },
        headers=auth(token),
    ).json()
    t = client.get(f"/api/mc/tasks/{run['tasks_created'][0]}", headers=auth(token)).json()
    assert t["assignee_agent_id"] == member["id"]

    listing = client.get(
        f"/api/mc/workflow-dag/runs?template_id={saved['template_id']}", headers=auth(token)
    )
    assert listing.status_code == 200
    data = listing.json()
    assert data["total"] == 1
    assert data["items"][0]["run_id"] == run["run_id"]
    assert data["items"][0]["edges"] == []

    # 404s for missing ids
    assert client.get("/api/mc/workflow-dag/templates/nope", headers=auth(token)).status_code == 404
    assert client.get("/api/mc/workflow-dag/runs/nope", headers=auth(token)).status_code == 404


def test_agent_token_forbidden_on_all_workflow_dag_routes(env):
    client, token, project_id = env["client"], env["token"], env["project_id"]
    saved = _save(client, token, [{"key": "one", "title": "One", "depends_on": []}])
    run_id = client.post(
        "/api/mc/workflow-dag/run",
        json={"template_id": saved["template_id"], "project_id": project_id},
        headers=auth(token),
    ).json()["run_id"]

    agent = create_agent(
        client,
        token,
        "Scoped Agent",
        project_ids=[project_id],
        scopes=["tasks:read", "tasks:write"],
    )
    agent_token = issue_token(
        client,
        token,
        agent["id"],
        {"scopes": ["tasks:read", "tasks:write"]},
    )["token"]
    h = auth(agent_token)
    tid = saved["template_id"]

    responses = [
        client.get("/api/mc/workflow-dag/templates", headers=h),
        client.get(f"/api/mc/workflow-dag/templates/{tid}", headers=h),
        client.get("/api/mc/workflow-dag/runs", headers=h),
        client.get(f"/api/mc/workflow-dag/runs/{run_id}", headers=h),
        client.post("/api/mc/workflow-dag/validate", json={"nodes": []}, headers=h),
        client.post(
            "/api/mc/workflow-dag/save",
            json={"name": "Nope", "nodes": [{"key": "one", "title": "One"}]},
            headers=h,
        ),
        client.post(
            "/api/mc/workflow-dag/run",
            json={"template_id": tid, "project_id": project_id},
            headers=h,
        ),
    ]
    assert [r.status_code for r in responses] == [403] * len(responses)
