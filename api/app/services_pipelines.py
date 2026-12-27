"""Pure step/DAG validation, snapshot, and run materialization helpers for pipelines."""

from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .audit import record_audit
from .models import utcnow
from .models_pipelines import PipelineRun, PipelineRunStep

STEP_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$")
MAX_STEPS = 50
MAX_STEP_TITLE = 300
MAX_STEP_DESCRIPTION = 4000
MAX_ROLE_HINT = 80

NormalizedStep = Dict[str, Any]


class StepValidationError(ValueError):
    """Raised when a pipeline step definition is invalid."""


def validate_steps(steps: Any) -> List[NormalizedStep]:
    """Validate template steps and return normalized steps with effective ``depends_on``.

    Dependency semantics:
    - ``depends_on`` omitted (or null): depends on the previous step (first step has no deps).
    - ``depends_on: []`` explicitly: parallel root step with no dependencies.
    - ``depends_on: [keys...]``: depends on the given earlier/other step keys (DAG fan-in/out).
    """
    if not isinstance(steps, list) or not (1 <= len(steps) <= MAX_STEPS):
        raise StepValidationError("Pipeline steps must be a list of 1 to 50 steps")

    keys: List[str] = []
    seen: set[str] = set()
    base: List[Tuple[str, Dict[str, Any], Any]] = []

    for idx, item in enumerate(steps):
        if not isinstance(item, dict):
            raise StepValidationError(f"Step {idx + 1} must be an object")

        raw_key = item.get("key")
        if raw_key is None or (isinstance(raw_key, str) and not raw_key.strip()):
            key = f"step-{idx + 1}"
        else:
            if not isinstance(raw_key, str):
                raise StepValidationError(f"Step {idx + 1} key must be a string")
            key = raw_key.strip()
            if not STEP_KEY_RE.match(key):
                raise StepValidationError(
                    f"Invalid step key '{key}': must match ^[A-Za-z0-9][A-Za-z0-9_-]{{0,79}}$"
                )
        if key in seen:
            raise StepValidationError(f"Duplicate pipeline step key: {key}")
        seen.add(key)
        keys.append(key)

        raw_title = item.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            raise StepValidationError(f"Step '{key}' title must not be empty")
        title = raw_title.strip()
        if len(title) > MAX_STEP_TITLE:
            raise StepValidationError(f"Step '{key}' title must be at most {MAX_STEP_TITLE} characters")

        raw_description = item.get("description", "")
        if raw_description is None:
            raw_description = ""
        if not isinstance(raw_description, str) or len(raw_description) > MAX_STEP_DESCRIPTION:
            raise StepValidationError(
                f"Step '{key}' description must be a string of at most {MAX_STEP_DESCRIPTION} characters"
            )

        raw_role = item.get("role_hint", "")
        if raw_role is None:
            raw_role = ""
        if not isinstance(raw_role, str) or len(raw_role.strip()) > MAX_ROLE_HINT:
            raise StepValidationError(
                f"Step '{key}' role_hint must be a string of at most {MAX_ROLE_HINT} characters"
            )

        base.append((key, item, (title, raw_description, raw_role.strip())))

    normalized: List[NormalizedStep] = []
    adjacency: Dict[str, List[str]] = {k: [] for k in keys}

    for idx, (key, item, (title, description, role_hint)) in enumerate(base):
        if "depends_on" not in item or item.get("depends_on") is None:
            deps = [] if idx == 0 else [keys[idx - 1]]
        else:
            raw_deps = item.get("depends_on")
            if not isinstance(raw_deps, list):
                raise StepValidationError(f"Step '{key}' depends_on must be a list of step keys")
            deps = []
            for dep in raw_deps:
                if not isinstance(dep, str) or not dep.strip():
                    raise StepValidationError(f"Step '{key}' depends_on contains an invalid step key")
                dep_key = dep.strip()
                if dep_key == key:
                    raise StepValidationError(f"Step '{key}' cannot depend on itself")
                if dep_key not in seen:
                    raise StepValidationError(
                        f"Step '{key}' depends on unknown step key '{dep_key}'"
                    )
                if dep_key not in deps:
                    deps.append(dep_key)

        normalized.append(
            {
                "key": key,
                "title": title,
                "description": description,
                "role_hint": role_hint,
                "depends_on": deps,
            }
        )
        for dep in deps:
            adjacency[dep].append(key)

    # Kahn's algorithm topological sort for cycle detection.
    indegree = {k: 0 for k in keys}
    for k in keys:
        for target in adjacency[k]:
            indegree[target] += 1
    queue = [k for k in keys if indegree[k] == 0]
    visited = 0
    while queue:
        current = queue.pop(0)
        visited += 1
        for nxt in adjacency[current]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)
    if visited != len(keys):
        raise StepValidationError("Pipeline steps contain a dependency cycle")

    return normalized


def build_task_title(template_name: str, step_title: str) -> str:
    full = f"{template_name} · {step_title}"
    return full if len(full) <= 300 else full[:300]


def build_task_description(run: PipelineRun, step: PipelineRunStep) -> str:
    return (
        f"{step.description or ''}\n\n---\n"
        f"Pipeline run: {run.id}\n"
        f"Step: {step.step_key}\n"
        "Template snapshot frozen at start."
    )


def _create_task_for_step(
    db: Session,
    run: PipelineRun,
    step: PipelineRunStep,
    *,
    actor_type: str,
    actor_id: Optional[str],
) -> models.Task:
    mapping = run.assignee_by_step or {}
    assignee_id = mapping.get(step.step_key) or run.default_assignee_agent_id
    task = models.Task(
        project_id=run.project_id,
        title=build_task_title(run.template_name, step.title),
        description=build_task_description(run, step),
        status="queued",
        assignee_agent_id=assignee_id,
        created_by=actor_id or run.created_by,
    )
    db.add(task)
    db.flush()
    step.task_id = task.id
    step.status = "ready"
    record_audit(
        db,
        actor_type=actor_type,
        actor_id=actor_id or run.created_by,
        action="task.created",
        target_type="task",
        target_id=task.id,
        summary=f"Pipeline step '{step.title}' created task '{task.title}'",
        metadata={
            "project_id": run.project_id,
            "pipeline_run_id": run.id,
            "step_key": step.step_key,
        },
    )
    return task


def materialize_ready_steps(
    db: Session,
    run: PipelineRun,
    steps: List[PipelineRunStep],
    *,
    actor_type: str = "user",
    actor_id: Optional[str] = None,
) -> List[models.Task]:
    """Create real tasks for waiting steps whose dependencies are all done.

    Guard: a step is materialized ONLY when ``step.status == 'waiting'`` AND
    ``step.task_id is None`` AND all of its ``depends_on`` steps have status ``done``.
    This makes materialization idempotent (never spawns duplicates).
    """
    if run.status != "active":
        return []
    if any(s.status == "failed" for s in steps):
        return []

    done_keys = {s.step_key for s in steps if s.status == "done"}
    created: List[models.Task] = []
    for step in sorted(steps, key=lambda s: (s.position, s.step_key)):
        if step.status != "waiting" or step.task_id is not None:
            continue
        deps = list(step.depends_on or [])
        if all(dep in done_keys for dep in deps):
            created.append(
                _create_task_for_step(db, run, step, actor_type=actor_type, actor_id=actor_id)
            )
    return created


def reconcile_run(
    db: Session,
    run: PipelineRun,
    *,
    steps: Optional[List[PipelineRunStep]] = None,
    actor_type: str = "user",
    actor_id: Optional[str] = None,
) -> List[models.Task]:
    """Sync step statuses from linked Tasks, promote ready steps, and finish runs.

    Shared by the task status hook, ``/sync``, ``/resume``, and run creation.
    Never commits (caller owns the transaction); safe to run repeatedly.
    """
    locked_run = db.scalar(select(PipelineRun).where(PipelineRun.id == run.id).with_for_update())
    if locked_run is not None:
        run = locked_run
    if steps is None:
        steps = list(
            db.scalars(
                select(PipelineRunStep)
                .where(PipelineRunStep.run_id == run.id)
                .order_by(PipelineRunStep.position.asc())
            ).all()
        )

    task_ids = [s.task_id for s in steps if s.task_id]
    tasks_by_id: Dict[str, models.Task] = {}
    if task_ids:
        tasks_by_id = {
            t.id: t
            for t in db.scalars(select(models.Task).where(models.Task.id.in_(task_ids))).all()
        }

    now = utcnow()
    for step in steps:
        if not step.task_id:
            continue
        task = tasks_by_id.get(step.task_id)
        if task is None or task.status == "cancelled":
            if step.status not in ("done", "skipped"):
                step.status = "waiting"
                step.task_id = None
                step.completed_at = None
                step.started_at = None
            continue
        ts = task.status
        if ts in ("done", "completed"):
            step.status = "done"
            step.completed_at = step.completed_at or now
        elif ts == "in_progress":
            if step.status != "done":
                step.status = "running"
                step.started_at = step.started_at or now
        elif ts in ("queued", "blocked"):
            if step.status not in ("done", "failed"):
                step.status = "ready"
        elif ts == "failed":
            if step.status != "done":
                step.status = "failed"
                step.completed_at = step.completed_at or now

    for step in steps:
        if step.status == "ready" and step.task_id is None:
            step.status = "waiting"

    created: List[models.Task] = []
    if run.status == "active":
        if any(s.status == "failed" for s in steps):
            run.status = "failed"
        else:
            created = materialize_ready_steps(
                db, run, steps, actor_type=actor_type, actor_id=actor_id
            )
            if steps and all(s.status in ("done", "skipped") for s in steps):
                run.status = "completed"
                run.completed_at = run.completed_at or now

    db.flush()
    return created
