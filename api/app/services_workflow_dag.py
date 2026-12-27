"""Services for the Visual Pipeline DAG canvas (W35).

Wraps the existing pipeline engine (`services_pipelines`) rather than duplicating
run execution: templates save `PipelineTemplate.steps` in `"parallel"` mode with
explicit `depends_on` lists (so `[]` always means parallel root), and runs create
`PipelineRun` / `PipelineRunStep` rows identically to `/api/mc/pipelines/runs`.

DAG-specific behavior layered on top of core reconciliation:
- Approval nodes (`kind == "approval"`) hold freshly materialized task steps in
  `review` until a human completes/approves them (`done`).
- Condition nodes evaluate `contains` / `not_contains` / `equals`
  (case-insensitive; `equals` trims outer whitespace) against the upstream
  source task's `result` (falling back to `status + title`). False conditions
  cancel the fresh task and mark its run step `skipped`.
- Downstream steps materialize once every dependency is `done` OR `skipped`,
  preventing skipped branches from deadlocking fan-in joins.

The module-level task status hook (`on_dag_task_status_changed`) self-heals via
`ensure_hooks_registered()` on import and on every `/workflow-dag` API call, so
even if another test calls `clear_task_status_hooks()` subsequent DAG requests
restore DAG promotion, condition evaluation and approval holding.
"""

from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models, services
from .audit import record_audit
from .models import utcnow
from .models_pipelines import PipelineRun, PipelineRunStep, PipelineTemplate
from .models_workflow_dag import WorkflowDagSpec
from .services_pipelines import (
    MAX_STEPS,
    STEP_KEY_RE,
    StepValidationError,
    _create_task_for_step,
    reconcile_run,
    validate_steps,
)
from .services_task_hooks import _HOOKS, register_task_status_hook

APPROVAL_DESCRIPTION_NOTE = "\n[Human approval gate required before downstream steps]"
CONDITION_OPERATORS = ("contains", "equals", "not_contains")
DAG_TEMPLATE_MODE = "parallel"  # schemas_pipelines allows sequential|parallel only


# ---------------------------------------------------------------------------
# Pure graph analysis and layout


def _as_dict(obj: Any) -> Dict[str, Any]:
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if isinstance(obj, dict):
        return dict(obj)
    return dict(vars(obj))


def _as_condition_dict(cond: Any) -> Optional[Dict[str, Any]]:
    if cond is None:
        return None
    data = _as_dict(cond)
    return {
        "from_step": str(data.get("from_step") or ""),
        "operator": str(data.get("operator") or ""),
        "value": data.get("value") if data.get("value") is not None else "",
    }


def compute_layout(levels: List[List[str]]) -> Dict[str, Dict[str, float]]:
    """Auto-layout wave levels into canvas coordinates."""
    positions: Dict[str, Dict[str, float]] = {}
    for level_idx, wave in enumerate(levels or []):
        for idx, key in enumerate(wave):
            positions[key] = {"x": float(80 + level_idx * 260), "y": float(80 + idx * 150)}
    return positions


def analyze_dag(nodes: List[Any], edges: Optional[List[Any]] = None) -> Dict[str, Any]:
    """Pure DAG validation: keys, titles, dependencies, cycles, conditions, levels."""
    node_dicts = [_as_dict(n) for n in (nodes or [])]
    errors: List[str] = []
    warnings: List[str] = []

    raw_count = len(node_dicts)
    if raw_count == 0:
        errors.append("Graph must have at least 1 node")
    elif raw_count > MAX_STEPS:
        errors.append(f"Graph must have at most {MAX_STEPS} nodes")

    keys: List[str] = []
    seen_keys: set[str] = set()
    deps_by_key: Dict[str, List[str]] = {}
    titles: Dict[str, str] = {}
    conditions: Dict[str, Optional[Dict[str, Any]]] = {}

    for idx, node in enumerate(node_dicts):
        raw_key = node.get("key")
        key = raw_key.strip() if isinstance(raw_key, str) else ""
        if not key:
            errors.append(f"Node {idx + 1} key must not be empty")
        elif not STEP_KEY_RE.match(key):
            errors.append(
                f"Invalid node key '{key}': must match ^[A-Za-z0-9][A-Za-z0-9_-]{{0,79}}$"
            )
        if key in seen_keys:
            errors.append(f"Duplicate node key '{key}'")
            # Merge deps only once per canonical key so indegree counts stay accurate.
        else:
            seen_keys.add(key)
            keys.append(key)
            deps_by_key[key] = []
            titles[key] = node.get("title") if isinstance(node.get("title"), str) else ""
            conditions[key] = _as_condition_dict(node.get("condition"))

        raw_deps = node.get("depends_on")
        deps: List[str] = []
        if isinstance(raw_deps, list):
            for dep in raw_deps:
                if isinstance(dep, str):
                    d = dep.strip()
                    if d and d not in deps:
                        deps.append(d)
        if key:
            for dep in deps:
                if dep not in deps_by_key[key]:
                    deps_by_key[key].append(dep)

        title_val = node.get("title")
        if not isinstance(title_val, str) or not title_val.strip():
            errors.append(f"Node '{key or idx + 1}' title must not be empty")
        elif len(title_val.strip()) > 300:
            errors.append(f"Node '{key}' title must be at most 300 characters")

    # Merge optional explicit edges (`from` -> `to` adds `from` to `to.depends_on`).
    for edge in edges or []:
        e = _as_dict(edge)
        src_raw = e.get("from", e.get("from_"))
        dst_raw = e.get("to")
        src = src_raw.strip() if isinstance(src_raw, str) else ""
        dst = dst_raw.strip() if isinstance(dst_raw, str) else ""
        if src == dst and src:
            errors.append(f"Self-loop edge on '{src}' is not allowed (cannot depend on itself)")
            continue
        if src not in seen_keys:
            errors.append(f"Edge references unknown source node key '{src}'")
        elif dst not in seen_keys:
            errors.append(f"Edge references unknown target node key '{dst}'")
        else:
            if src not in deps_by_key[dst]:
                deps_by_key[dst].append(src)

    # Dependency existence, self-dependency and ancestor closure for conditions.
    for key in keys:
        for dep in list(deps_by_key[key]):
            if dep == key:
                errors.append(f"Node '{key}' cannot depend on itself")
            elif dep not in seen_keys:
                errors.append(f"Node '{key}' depends on unknown step key '{dep}'")

        cond = conditions.get(key)
        if cond is not None:
            from_step = cond.get("from_step", "")
            op = cond.get("operator")
            val = cond.get("value")
            if op not in CONDITION_OPERATORS:
                errors.append(
                    f"Node '{key}' condition operator must be contains, equals or not_contains"
                )
            if len(str(val or "")) > 300:
                errors.append(f"Node '{key}' condition value must be at most 300 characters")
            if not from_step or from_step not in _ancestors_of(key, deps_by_key):
                errors.append(
                    f"Node '{key}' condition from_step '{from_step}' must be an upstream "
                    "dependency ancestor (direct or transitive)"
                )

    # Kahn's algorithm in sorted waves -> deterministic levels + topological_order.
    unique_deps: Dict[str, List[str]] = {}
    for k in keys:
        seen_d: List[str] = []
        for dep in deps_by_key[k]:
            if dep in seen_keys and dep != k and dep not in seen_d:
                seen_d.append(dep)
        unique_deps[k] = seen_d

    indegree = {k: len(unique_deps[k]) for k in keys}
    children: Dict[str, List[str]] = {k: [] for k in keys}
    for k in keys:
        for dep in unique_deps[k]:
            children[dep].append(k)

    current_wave = sorted(k for k in keys if indegree[k] == 0)
    levels: List[List[str]] = []
    while current_wave:
        levels.append(list(current_wave))
        next_wave: List[str] = []
        for k in current_wave:
            for child in sorted(children[k]):
                indegree[child] -= 1
                if indegree[child] == 0:
                    next_wave.append(child)
        current_wave = sorted(next_wave)

    placed = {k for wave in levels for k in wave}
    remaining = sorted(k for k in keys if k not in placed)
    if remaining:
        errors.append(f"Dependency cycle detected involving nodes: {', '.join(remaining)}")

    topological_order = [k for wave in levels for k in wave]
    return {
        "valid": not errors,
        "errors": errors,
        "warnings": warnings,
        "topological_order": topological_order,
        "levels": levels,
    }


def _ancestors_of(key: str, deps_by_key: Dict[str, List[str]]) -> set[str]:
    visited: set[str] = set()
    stack = [d for d in deps_by_key.get(key, []) if d in deps_by_key]
    while stack:
        cur = stack.pop()
        if cur in visited:
            continue
        visited.add(cur)
        stack.extend(d for d in deps_by_key.get(cur, []) if d not in visited)
    return visited


# ---------------------------------------------------------------------------
# Step / metadata conversion and hydration


def _clean_description(description: Any, kind: str) -> str:
    text = description if isinstance(description, str) else ""
    if kind == "approval":
        text = text.replace(APPROVAL_DESCRIPTION_NOTE, "")
    return text.strip()


def build_template_steps(nodes: List[Any]) -> List[Dict[str, Any]]:
    """Convert DAG nodes into `validate_steps`-normalized core pipeline steps."""
    raw_steps: List[Dict[str, Any]] = []
    for n in nodes:
        nd = _as_dict(n)
        kind = nd.get("kind") or "task"
        deps_raw = nd.get("depends_on")
        deps: List[str] = []
        for dep in deps_raw if isinstance(deps_raw, list) else []:
            if isinstance(dep, str) and dep.strip() and dep.strip() not in deps:
                deps.append(dep.strip())
        description = (nd.get("description") or "").strip()
        if kind == "approval":
            description = f"{description}{APPROVAL_DESCRIPTION_NOTE}".strip()
        raw_steps.append(
            {
                "key": str(nd.get("key") or "").strip(),
                "title": str(nd.get("title") or "").strip(),
                "description": description,
                # ALWAYS explicit list: [] is a parallel root, never "previous step".
                "depends_on": deps,
            }
        )
    return validate_steps(raw_steps)


def build_nodes_meta(
    nodes: List[Any],
    levels: List[List[str]],
    explicit_positions: Optional[List[Any]] = None,
) -> List[Dict[str, Any]]:
    positions = compute_layout(levels)
    if explicit_positions is not None:
        for item in explicit_positions:
            pd = _as_dict(item)
            k = str(pd.get("key") or "")
            if "x" in pd and "y" in pd:
                positions[k] = {"x": float(pd["x"]), "y": float(pd["y"])}
    meta: List[Dict[str, Any]] = []
    for n in nodes:
        nd = _as_dict(n)
        key = str(nd.get("key") or "").strip()
        pos = positions.get(key) or {"x": 80.0, "y": 80.0}
        meta.append(
            {
                "key": key,
                "x": float(pos["x"]),
                "y": float(pos["y"]),
                "kind": nd.get("kind") or "task",
                "condition": _as_condition_dict(nd.get("condition")),
            }
        )
    return meta


def hydrate_nodes(
    steps: List[Dict[str, Any]],
    nodes_meta: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    meta_by_key = {str(m.get("key")): m for m in (nodes_meta or []) if isinstance(m, dict)}
    try:
        normalized = validate_steps(steps)
    except StepValidationError:
        normalized = list(steps or [])
    layout = compute_layout(analyze_dag(normalized)["levels"]) if normalized else {}
    hydrated: List[Dict[str, Any]] = []
    for s in normalized:
        key = s["key"]
        m = meta_by_key.get(key) or {}
        kind = m.get("kind") if m.get("kind") in ("task", "approval") else "task"
        default_pos = layout.get(key) or {"x": 80.0, "y": 80.0}
        x = float(m.get("x", default_pos["x"]))
        y = float(m.get("y", default_pos["y"]))
        hydrated.append(
            {
                "key": key,
                "title": s.get("title") or key,
                "description": _clean_description(s.get("description"), kind),
                "depends_on": list(s.get("depends_on") or []),
                "kind": kind,
                "condition": _as_condition_dict(m.get("condition")) if m.get("condition") else None,
                "x": x,
                "y": y,
            }
        )
    return hydrated


def meta_map_from_rows(rows: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    return {str(r.get("key")): r for r in rows or [] if isinstance(r, dict) and r.get("key")}


# ---------------------------------------------------------------------------
# Conditions


def evaluate_condition(condition: Dict[str, Any], source_text: str) -> bool:
    op = condition.get("operator")
    expected = str(condition.get("value") or "").lower()
    hay = (source_text or "").lower()
    if op == "contains":
        return expected in hay
    if op == "not_contains":
        return expected not in hay
    if op == "equals":
        return hay.strip() == expected.strip()
    return True


# ---------------------------------------------------------------------------
# Hook registration & DAG-aware reconciliation


def on_dag_task_status_changed(db: Session, task: Any) -> None:
    """Advance active DAG runs when one of their linked tasks changes status.

    Stateless and idempotent; never commits the caller's session.
    """
    if task is None or not getattr(task, "id", None):
        return
    matching = list(
        db.scalars(select(PipelineRunStep).where(PipelineRunStep.task_id == task.id)).all()
    )
    if not matching:
        return
    run_ids = {s.run_id for s in matching}
    runs = list(
        db.scalars(
            select(PipelineRun).where(
                PipelineRun.id.in_(run_ids), PipelineRun.status == "active"
            )
        ).all()
    )
    for run in runs:
        reconcile_dag_run_conditions(
            db, run, actor_type="user", actor_id=run.created_by
        )


def ensure_hooks_registered() -> None:
    """Idempotently re-register pipeline/DAG hooks (self-heals after test clears)."""
    # Core pipeline promotion hook is registered by routers.pipelines at startup;
    # restore it too if a test's clear_task_status_hooks() wiped shared hooks.
    from .routers.pipelines import on_task_status_changed as pipeline_hook

    if pipeline_hook not in _HOOKS:
        register_task_status_hook(pipeline_hook)
    if on_dag_task_status_changed not in _HOOKS:
        register_task_status_hook(on_dag_task_status_changed)


def _load_run_steps(db: Session, run_id: str) -> List[PipelineRunStep]:
    return list(
        db.scalars(
            select(PipelineRunStep)
            .where(PipelineRunStep.run_id == run_id)
            .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
        ).all()
    )


def _meta_for_run(db: Session, run: PipelineRun) -> Dict[str, Dict[str, Any]]:
    snapshot_meta = (run.template_snapshot or {}).get("workflow_dag_nodes_meta")
    if isinstance(snapshot_meta, list):
        return meta_map_from_rows(snapshot_meta)
    spec = db.scalar(
        select(WorkflowDagSpec).where(WorkflowDagSpec.template_id == run.template_id)
    )
    if spec is not None and isinstance(spec.nodes_meta, list):
        return meta_map_from_rows(spec.nodes_meta)
    return {}


def reconcile_dag_run_conditions(
    db: Session,
    run: PipelineRun,
    *,
    meta_by_key: Optional[Dict[str, Dict[str, Any]]] = None,
    actor_type: str = "user",
    actor_id: Optional[str] = None,
) -> List[models.Task]:
    """Reconcile core pipeline steps + DAG conditions, approvals and skip-safe fan-in.

    Returns all newly materialized tasks created during this call. Never commits.
    """
    if run.status != "active":
        return []
    if meta_by_key is None:
        meta_by_key = _meta_for_run(db, run)
    steps = _load_run_steps(db, run.id)
    if not steps:
        return []

    actor_id = actor_id if actor_id is not None else run.created_by
    created_all: List[models.Task] = []
    seen_task_ids: set[str] = set()

    def _track_created(tasks: List[models.Task]) -> None:
        for t in tasks:
            if t.id not in seen_task_ids:
                seen_task_ids.add(t.id)
                created_all.append(t)

    max_passes = len(steps) + 3
    for _ in range(max_passes):
        _track_created(
            reconcile_run(
                db, run, steps=steps, actor_type=actor_type, actor_id=actor_id
            )
        )
        task_ids = [s.task_id for s in steps if s.task_id]
        tasks_by_id: Dict[str, models.Task] = {}
        if task_ids:
            tasks_by_id = {
                t.id: t
                for t in db.scalars(
                    select(models.Task).where(models.Task.id.in_(task_ids))
                ).all()
            }
        by_key = {s.step_key: s for s in steps}
        now = utcnow()
        actions = 0

        # 1. Hold approval tasks in human review until approved/completed.
        for s in steps:
            m = meta_by_key.get(s.step_key) or {}
            if m.get("kind") != "approval" or not s.task_id:
                continue
            task = tasks_by_id.get(s.task_id)
            if task is not None and task.status == "queued":
                task.status = "review"
                task.updated_at = now
                actions += 1

        # 2. Evaluate conditions for materialized steps whose source finished.
        for s in steps:
            m = meta_by_key.get(s.step_key) or {}
            cond = m.get("condition")
            if not cond or s.status not in ("waiting", "ready", "running"):
                continue
            if not s.task_id:
                continue
            task = tasks_by_id.get(s.task_id)
            if task is None or task.status in ("done", "completed", "cancelled", "failed"):
                continue
            src_step = by_key.get(cond.get("from_step", ""))
            if src_step is None or src_step.status not in ("done", "skipped"):
                continue
            src_task = tasks_by_id.get(src_step.task_id) if src_step.task_id else None
            if src_task is None:
                src_text = src_step.status
            else:
                src_text = (
                    src_task.result
                    if isinstance(src_task.result, str) and src_task.result
                    else f"{src_task.status or ''} {src_task.title or ''}"
                )
            if not evaluate_condition(cond, src_text):
                task.status = "cancelled"
                task.result = (
                    f"Skipped by DAG condition: {cond.get('operator')} "
                    f"'{cond.get('value')}' from {cond.get('from_step')}"
                )
                task.updated_at = now
                s.status = "skipped"
                s.completed_at = now
                actions += 1

        # 3. Materialize waiting steps whose deps are all done OR skipped so
        # skipped conditional branches never deadlock downstream fan-in joins.
        if run.status == "active" and not any(s.status == "failed" for s in steps):
            done_or_skipped = {s.step_key for s in steps if s.status in ("done", "skipped")}
            for s in sorted(steps, key=lambda st: (st.position, st.step_key)):
                if s.status != "waiting" or s.task_id is not None:
                    continue
                deps = list(s.depends_on or [])
                if all(dep in done_or_skipped for dep in deps):
                    created_task = _create_task_for_step(
                        db, run, s, actor_type=actor_type, actor_id=actor_id
                    )
                    tasks_by_id[created_task.id] = created_task
                    _track_created([created_task])
                    actions += 1

        if actions == 0:
            break

    _track_created(
        reconcile_run(
            db, run, steps=steps, actor_type=actor_type, actor_id=actor_id
        )
    )
    db.flush()
    return created_all


# ---------------------------------------------------------------------------
# Run creation (mirrors routers/pipelines.py start_run + DAG spec snapshot)


def create_dag_run(
    db: Session,
    *,
    template: PipelineTemplate,
    project_id: str,
    principal: Any,
    assignee_agent_id: Optional[str] = None,
) -> tuple[PipelineRun, List[models.Task]]:
    project = services.get_project_for_principal(db, principal, project_id)
    if assignee_agent_id:
        agent = db.get(models.Agent, assignee_agent_id)
        if agent is None:
            raise HTTPException(status_code=400, detail="Default assignee agent not found")
        member_ids = {p.id for p in (agent.projects or [])}
        if project.id not in member_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Assignee agent '{agent.name}' is not a member of project '{project.name}'",
            )

    try:
        normalized = validate_steps(template.steps)
    except StepValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    snapshot = copy.deepcopy(
        {
            "name": template.name,
            "description": template.description or "",
            "steps": normalized,
        }
    )
    spec = db.scalar(
        select(WorkflowDagSpec).where(WorkflowDagSpec.template_id == template.id)
    )
    nodes_meta = list(spec.nodes_meta or []) if spec is not None else []
    snapshot["workflow_dag_nodes_meta"] = copy.deepcopy(nodes_meta)

    run = PipelineRun(
        template_id=template.id,
        template_name=template.name,
        template_snapshot=snapshot,
        project_id=project.id,
        status="active",
        created_by=principal.id,
        created_at=utcnow(),
        completed_at=None,
        default_assignee_agent_id=assignee_agent_id,
        assignee_by_step={},
    )
    db.add(run)
    db.flush()

    steps: List[PipelineRunStep] = []
    for idx, s in enumerate(normalized):
        step = PipelineRunStep(
            run_id=run.id,
            step_key=s["key"],
            title=s["title"],
            description=s["description"],
            role_hint=s["role_hint"],
            position=idx,
            depends_on=list(s["depends_on"]),
            status="waiting",
            task_id=None,
        )
        db.add(step)
        steps.append(step)
    db.flush()

    # Materialize root tasks via core reconcile, then apply DAG holds/skips/fan-in.
    created_tasks = reconcile_run(
        db, run, steps=steps, actor_type=principal.kind, actor_id=principal.id
    )
    extra_tasks = reconcile_dag_run_conditions(
        db,
        run,
        meta_by_key=meta_map_from_rows(nodes_meta),
        actor_type=principal.kind,
        actor_id=principal.id,
    )
    all_ids = {t.id for t in created_tasks}
    for t in extra_tasks:
        if t.id not in all_ids:
            created_tasks.append(t)
            all_ids.add(t.id)

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="pipeline_run.created",
        target_type="pipeline_run",
        target_id=run.id,
        summary=f"Pipeline run started from template '{template.name}'",
        metadata={
            "project_id": run.project_id,
            "template_id": template.id,
            "task_count": len(created_tasks),
            "workflow_dag": True,
        },
    )
    return run, created_tasks


# Register on module import (endpoints also call ensure_hooks_registered()).
ensure_hooks_registered()
