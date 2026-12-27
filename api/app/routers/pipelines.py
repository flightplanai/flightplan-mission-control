"""Reusable workflow pipeline templates & runs (W7).

Mounted by ``main.py`` with no prefix before ``core_router``; all routes use full
``/api/mc/...`` paths. Registers ``on_task_status_changed`` with
``services_task_hooks`` so normal ``PATCH /api/mc/tasks/{id}`` updates promote
pipeline steps inside the caller's transaction.
"""

from __future__ import annotations

import copy
import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..deps import (
    Principal,
    get_current_user,
    get_db,
    get_principal,
    require_admin,
    require_scope,
)
from ..models import utcnow
from ..models_pipelines import PipelineRun, PipelineRunStep, PipelineTemplate
from ..schemas_pipelines import (
    ProgressOut,
    RunCreate,
    RunDetailOut,
    RunListOut,
    RunStepOut,
    RunSummary,
    TemplateCreate,
    TemplateListOut,
    TemplateOut,
    TemplateUpdate,
)
from ..services_task_hooks import register_task_status_hook
from ..services_pipelines import (
    StepValidationError,
    _create_task_for_step,
    materialize_ready_steps,
    reconcile_run,
    validate_steps,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["pipelines"])


def _principal_for_user(user: models.User) -> Principal:
    return Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )


def _validate_or_422(steps: Any) -> List[Dict[str, Any]]:
    try:
        return validate_steps(steps)
    except StepValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


def _template_out(tpl: PipelineTemplate) -> TemplateOut:
    steps = tpl.steps or []
    try:
        steps = validate_steps(steps)
    except StepValidationError:
        steps = list(steps) if isinstance(steps, list) else []
    return TemplateOut(
        id=tpl.id,
        name=tpl.name,
        description=tpl.description or "",
        steps=steps,
        mode=tpl.mode or "sequential",
        archived=bool(tpl.archived),
        created_at=tpl.created_at,
        updated_at=tpl.updated_at,
    )


def _get_template_or_404(db: Session, template_id: str) -> PipelineTemplate:
    tpl = db.get(PipelineTemplate, template_id)
    if tpl is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline template not found")
    return tpl


def _get_accessible_run(db: Session, principal: Principal, run_id: str) -> PipelineRun:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline run not found")
    services.get_project_for_principal(db, principal, run.project_id)
    return run


def _load_steps(db: Session, run_id: str) -> List[PipelineRunStep]:
    return list(
        db.scalars(
            select(PipelineRunStep)
            .where(PipelineRunStep.run_id == run_id)
            .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
        ).all()
    )


def _run_summary(run: PipelineRun, steps: List[PipelineRunStep]) -> RunSummary:
    done_steps = sum(1 for s in steps if s.status == "done")
    current = next(
        (s for s in steps if s.status not in ("done", "skipped", "waiting")),
        None,
    )
    return RunSummary(
        id=run.id,
        template_id=run.template_id,
        template_name=run.template_name,
        project_id=run.project_id,
        status=run.status,
        progress=ProgressOut(done_steps=done_steps, total_steps=len(steps)),
        current_step_title=current.title if current is not None else None,
        created_at=run.created_at,
        completed_at=run.completed_at,
    )


def _run_detail(db: Session, run: PipelineRun, steps: Optional[List[PipelineRunStep]] = None) -> RunDetailOut:
    steps = steps if steps is not None else _load_steps(db, run.id)
    task_ids = [s.task_id for s in steps if s.task_id]
    tasks_by_id: Dict[str, models.Task] = {}
    if task_ids:
        tasks_by_id = {
            t.id: t for t in db.scalars(select(models.Task).where(models.Task.id.in_(task_ids))).all()
        }
    step_outs: List[RunStepOut] = []
    for s in steps:
        task = tasks_by_id.get(s.task_id) if s.task_id else None
        step_outs.append(
            RunStepOut(
                id=s.id,
                step_key=s.step_key,
                title=s.title,
                description=s.description or "",
                role_hint=s.role_hint or "",
                position=s.position,
                depends_on=list(s.depends_on or []),
                status=s.status,
                task_id=s.task_id,
                task_status=task.status if task is not None else None,
                task_assignee_agent_id=task.assignee_agent_id if task is not None else None,
                started_at=s.started_at,
                completed_at=s.completed_at,
            )
        )
    done_steps = sum(1 for s in steps if s.status == "done")
    return RunDetailOut(
        id=run.id,
        template_id=run.template_id,
        template_name=run.template_name,
        project_id=run.project_id,
        status=run.status,
        created_at=run.created_at,
        completed_at=run.completed_at,
        progress=ProgressOut(done_steps=done_steps, total_steps=len(steps)),
        steps=step_outs,
        snapshot=copy.deepcopy(run.template_snapshot or {}),
    )


def _publish_run_updated(db: Session, run: PipelineRun, created_tasks: Optional[List[models.Task]] = None) -> None:
    """Publish SSE after commit. Never call before db.commit()."""
    steps = _load_steps(db, run.id)
    summary = _run_summary(run, steps).model_dump(mode="json")
    events.publish("pipeline_run.updated", summary)
    for task in created_tasks or []:
        events.emit_task_updated(task)


# ---------------------------------------------------------------------------
# Templates


@router.get("/api/mc/pipelines/templates", response_model=TemplateListOut)
def list_templates(
    archived: bool = False,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> TemplateListOut:
    require_scope(principal, "tasks:read")
    # Project-independent template library for signed-in users. Agent principals
    # with tasks:read (or general bearer access) may also list active templates.
    conditions = [PipelineTemplate.archived == archived]
    total = db.scalar(select(func.count()).select_from(PipelineTemplate).where(*conditions)) or 0
    rows = db.scalars(
        select(PipelineTemplate)
        .where(*conditions)
        .order_by(PipelineTemplate.created_at.desc(), PipelineTemplate.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return TemplateListOut(items=[_template_out(t) for t in rows], total=total)


@router.post(
    "/api/mc/pipelines/templates",
    response_model=TemplateOut,
    status_code=status.HTTP_201_CREATED,
)
def create_template(
    payload: TemplateCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TemplateOut:
    normalized = _validate_or_422(payload.steps)
    now = utcnow()
    tpl = PipelineTemplate(
        name=payload.name.strip(),
        description=payload.description or "",
        steps=normalized,
        mode=payload.mode or "sequential",
        archived=False,
        created_by=admin.id,
        created_at=now,
        updated_at=now,
    )
    db.add(tpl)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="pipeline_template.created",
        target_type="pipeline_template",
        target_id=tpl.id,
        summary=f"Pipeline template '{tpl.name}' created with {len(normalized)} steps",
        metadata={"step_count": len(normalized)},
    )
    db.commit()
    db.refresh(tpl)
    events.publish("pipeline_template.created", {"id": tpl.id, "name": tpl.name})
    return _template_out(tpl)


@router.get("/api/mc/pipelines/templates/{template_id}", response_model=TemplateOut)
def get_template(
    template_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> TemplateOut:
    require_scope(principal, "tasks:read")
    return _template_out(_get_template_or_404(db, template_id))


@router.patch("/api/mc/pipelines/templates/{template_id}", response_model=TemplateOut)
def update_template(
    template_id: str,
    payload: TemplateUpdate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TemplateOut:
    tpl = _get_template_or_404(db, template_id)
    fields = payload.model_dump(exclude_unset=True)
    # Snapshot invariant: only the template row changes; existing runs and their
    # frozen template_snapshot / PipelineRunStep rows are never touched.
    if "name" in fields and fields["name"] is not None:
        tpl.name = fields["name"].strip()
    if "description" in fields and fields["description"] is not None:
        tpl.description = fields["description"]
    if "mode" in fields and fields["mode"] is not None:
        tpl.mode = fields["mode"]
    if "archived" in fields and fields["archived"] is not None:
        tpl.archived = bool(fields["archived"])
    if "steps" in fields and fields["steps"] is not None:
        tpl.steps = _validate_or_422(fields["steps"])
    tpl.updated_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="pipeline_template.updated",
        target_type="pipeline_template",
        target_id=tpl.id,
        summary=f"Pipeline template '{tpl.name}' updated",
        metadata={"fields": sorted(fields.keys())},
    )
    db.commit()
    db.refresh(tpl)
    events.publish("pipeline_template.updated", {"id": tpl.id, "name": tpl.name, "archived": tpl.archived})
    return _template_out(tpl)


def _archive_template(db: Session, admin: models.User, template_id: str, archived: bool) -> PipelineTemplate:
    tpl = _get_template_or_404(db, template_id)
    if bool(tpl.archived) != archived:
        tpl.archived = archived
        tpl.updated_at = utcnow()
        record_audit(
            db,
            actor_type="user",
            actor_id=admin.id,
            action="pipeline_template.archived" if archived else "pipeline_template.unarchived",
            target_type="pipeline_template",
            target_id=tpl.id,
            summary=f"Pipeline template '{tpl.name}' {'archived' if archived else 'unarchived'}",
            metadata={"archived": archived},
        )
        db.commit()
        db.refresh(tpl)
        events.publish(
            "pipeline_template.updated", {"id": tpl.id, "name": tpl.name, "archived": tpl.archived}
        )
    return tpl


@router.post("/api/mc/pipelines/templates/{template_id}/archive", response_model=TemplateOut)
def archive_template(
    template_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TemplateOut:
    return _template_out(_archive_template(db, admin, template_id, True))


@router.post("/api/mc/pipelines/templates/{template_id}/unarchive", response_model=TemplateOut)
def unarchive_template(
    template_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TemplateOut:
    return _template_out(_archive_template(db, admin, template_id, False))


@router.delete("/api/mc/pipelines/templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template(
    template_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    # Soft-archive only so historical runs, tasks, and snapshots stay intact.
    _archive_template(db, admin, template_id, True)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Runs


@router.post("/api/mc/pipelines/runs", response_model=RunDetailOut, status_code=status.HTTP_201_CREATED)
def start_run(
    payload: RunCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
    tpl = _get_template_or_404(db, payload.template_id)
    if tpl.archived:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Template is archived")

    services.get_project_for_principal(db, principal, payload.project_id)
    normalized = _validate_or_422(tpl.steps)

    if payload.assignee_agent_id and db.get(models.Agent, payload.assignee_agent_id) is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Default assignee agent not found")
    assignee_by_step: Dict[str, str] = {}
    if payload.assignee_by_step:
        valid_keys = {s["key"] for s in normalized}
        for key, agent_id in payload.assignee_by_step.items():
            if key not in valid_keys:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"assignee_by_step contains unknown step key '{key}'",
                )
            if agent_id and db.get(models.Agent, agent_id) is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"Assignee agent not found for step '{key}'",
                )
            if agent_id:
                assignee_by_step[key] = agent_id

    snapshot = copy.deepcopy(
        {
            "name": tpl.name,
            "description": tpl.description or "",
            "steps": normalized,
        }
    )
    run = PipelineRun(
        template_id=tpl.id,
        template_name=tpl.name,
        template_snapshot=snapshot,
        project_id=payload.project_id,
        status="active",
        created_by=principal.id,
        created_at=utcnow(),
        completed_at=None,
        default_assignee_agent_id=payload.assignee_agent_id,
        assignee_by_step=assignee_by_step,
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

    created_tasks = reconcile_run(
        db, run, steps=steps, actor_type=principal.kind, actor_id=principal.id
    )
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="pipeline_run.created",
        target_type="pipeline_run",
        target_id=run.id,
        summary=f"Pipeline run started from template '{tpl.name}'",
        metadata={"project_id": run.project_id, "template_id": tpl.id, "task_count": len(created_tasks)},
    )
    db.commit()
    detail = _run_detail(db, run, steps)
    _publish_run_updated(db, run, created_tasks)
    return detail


@router.get("/api/mc/pipeline-runs", response_model=RunListOut)
def list_runs(
    project_id: Optional[str] = None,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunListOut:
    require_scope(principal, "tasks:read")
    visible_projects = select(models.Project.id).where(services.project_visibility(principal))
    conditions = [PipelineRun.project_id.in_(visible_projects)]
    if project_id:
        conditions.append(PipelineRun.project_id == project_id)
    if status_filter:
        conditions.append(PipelineRun.status == status_filter)

    total = db.scalar(select(func.count()).select_from(PipelineRun).where(*conditions)) or 0
    runs = list(
        db.scalars(
            select(PipelineRun)
            .where(*conditions)
            .order_by(PipelineRun.created_at.desc(), PipelineRun.id.asc())
            .offset(offset)
            .limit(limit)
        ).all()
    )
    items: List[RunSummary] = []
    if runs:
        run_ids = [r.id for r in runs]
        all_steps = list(
            db.scalars(
                select(PipelineRunStep)
                .where(PipelineRunStep.run_id.in_(run_ids))
                .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
            ).all()
        )
        by_run: Dict[str, List[PipelineRunStep]] = {}
        for st in all_steps:
            by_run.setdefault(st.run_id, []).append(st)
        items = [_run_summary(r, by_run.get(r.id, [])) for r in runs]
    return RunListOut(items=items, total=total)


@router.get("/api/mc/pipeline-runs/{run_id}", response_model=RunDetailOut)
def get_run(
    run_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    require_scope(principal, "tasks:read")
    run = _get_accessible_run(db, principal, run_id)
    return _run_detail(db, run)


@router.post("/api/mc/pipeline-runs/{run_id}/pause", response_model=RunDetailOut)
def pause_run(
    run_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    principal = _principal_for_user(user)
    run = _get_accessible_run(db, principal, run_id)
    if run.status in ("completed", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=f"Cannot pause a {run.status} run"
        )
    if run.status != "paused":
        run.status = "paused"
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="pipeline_run.paused",
            target_type="pipeline_run",
            target_id=run.id,
            summary=f"Pipeline run '{run.template_name}' paused",
            metadata={"project_id": run.project_id},
        )
        db.commit()
        _publish_run_updated(db, run)
    return _run_detail(db, run)


@router.post("/api/mc/pipeline-runs/{run_id}/resume", response_model=RunDetailOut)
def resume_run(
    run_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    principal = _principal_for_user(user)
    run = _get_accessible_run(db, principal, run_id)
    if run.status in ("completed", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=f"Cannot resume a {run.status} run"
        )
    if run.status != "active":
        run.status = "active"
        steps = _load_steps(db, run.id)
        created = reconcile_run(db, run, steps=steps, actor_type="user", actor_id=user.id)
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="pipeline_run.resumed",
            target_type="pipeline_run",
            target_id=run.id,
            summary=f"Pipeline run '{run.template_name}' resumed",
            metadata={"project_id": run.project_id},
        )
        db.commit()
        _publish_run_updated(db, run, created)
    else:
        # Idempotent resume on an already-active run still materializes any unblocked steps.
        steps = _load_steps(db, run.id)
        created = reconcile_run(db, run, steps=steps, actor_type="user", actor_id=user.id)
        db.commit()
        if created:
            _publish_run_updated(db, run, created)
    return _run_detail(db, run)


@router.post("/api/mc/pipeline-runs/{run_id}/cancel", response_model=RunDetailOut)
def cancel_run(
    run_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    principal = _principal_for_user(user)
    run = _get_accessible_run(db, principal, run_id)
    if run.status == "completed":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cannot cancel a completed run")
    if run.status != "cancelled":
        run.status = "cancelled"
        run.completed_at = utcnow()
        steps = _load_steps(db, run.id)
        # Taskless unstarted steps become skipped. Existing linked tasks are left
        # alone (documented contract: operator manages in-flight tasks directly).
        for s in steps:
            if s.status not in ("done", "skipped") and s.task_id is None:
                s.status = "skipped"
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="pipeline_run.cancelled",
            target_type="pipeline_run",
            target_id=run.id,
            summary=f"Pipeline run '{run.template_name}' cancelled",
            metadata={"project_id": run.project_id},
        )
        db.commit()
        _publish_run_updated(db, run)
    return _run_detail(db, run)


@router.post("/api/mc/pipeline-runs/{run_id}/sync", response_model=RunDetailOut)
def sync_run(
    run_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
    run = _get_accessible_run(db, principal, run_id)
    steps = _load_steps(db, run.id)
    created = reconcile_run(db, run, steps=steps, actor_type=principal.kind, actor_id=principal.id)
    db.commit()
    if created:
        _publish_run_updated(db, run, created)
    return _run_detail(db, run)


@router.post(
    "/api/mc/pipeline-runs/{run_id}/steps/{step_id}/retry", response_model=RunDetailOut
)
def retry_step(
    run_id: str,
    step_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunDetailOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
    run = _get_accessible_run(db, principal, run_id)
    if run.status in ("cancelled", "completed"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=f"Cannot retry a step in a {run.status} run"
        )
    step = db.scalar(
        select(PipelineRunStep).where(
            PipelineRunStep.id == step_id, PipelineRunStep.run_id == run.id
        )
    )
    if step is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline step not found")
    if step.status not in ("failed", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Only failed or cancelled steps can be retried"
        )

    previous_task_id = step.task_id
    step.task_id = None
    step.status = "waiting"
    step.completed_at = None
    step.started_at = None
    run.completed_at = None
    if run.status == "failed":
        run.status = "active"
    new_task = None
    if run.status == "active":
        new_task = _create_task_for_step(
            db, run, step, actor_type=principal.kind, actor_id=principal.id
        )
    steps = _load_steps(db, run.id)
    created_more = materialize_ready_steps(
        db, run, steps, actor_type=principal.kind, actor_id=principal.id
    ) if run.status == "active" else []
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="pipeline.step_retried",
        target_type="pipeline_run",
        target_id=run.id,
        summary=f"Pipeline step '{step.step_key}' retried" + ("" if new_task else " (queued until resume)"),
        metadata={
            "step_key": step.step_key,
            "old_task_id": previous_task_id,
            "new_task_id": new_task.id if new_task else None,
        },
    )
    db.commit()
    publish_tasks = ([new_task] if new_task is not None else []) + created_more
    if publish_tasks:
        _publish_run_updated(db, run, publish_tasks)
    return _run_detail(db, run)


# ---------------------------------------------------------------------------
# Task status hook (called by core.py update_task BEFORE db.commit()).

def on_task_status_changed(db: Session, task: models.Task) -> None:
    """Promote pipeline steps when their linked task changes status.

    Stateless across requests and idempotent: only touches steps whose
    ``task_id == task.id`` and never commits the caller's session.
    """
    if task is None or not getattr(task, "id", None):
        return
    matching_steps = list(
        db.scalars(
            select(PipelineRunStep).where(PipelineRunStep.task_id == task.id)
        ).all()
    )
    if not matching_steps:
        return
    run_ids = {s.run_id for s in matching_steps}
    runs = db.scalars(select(PipelineRun).where(PipelineRun.id.in_(run_ids))).all()
    for run in runs:
        # Materialization guard inside reconcile_run checks run.status == 'active',
        # so paused/cancelled/completed runs never spawn new tasks here.
        reconcile_run(db, run, actor_type="user", actor_id=run.created_by)


register_task_status_hook(on_task_status_changed)
