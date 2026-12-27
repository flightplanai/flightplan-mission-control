"""Schedule CRUD/preview/run-now and standup digest/briefing endpoints (W14)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_schedules import Schedule
from ..schemas_schedules import (
    ScheduleCreate,
    ScheduleListOut,
    ScheduleOut,
    SchedulePreviewOut,
    SchedulePreviewRequest,
    ScheduleRunOut,
    ScheduleUpdate,
    StandupBriefingOut,
    StandupBriefingRequest,
)
from ..serializers import serialize_task
from ..services_schedules import (
    build_standup_digest,
    compute_next_run,
    generate_standup_briefing,
    materialize_schedule_task,
    next_run_for,
    as_utc_iso,
)

router = APIRouter(tags=["schedules"])

_TIMING_FIELDS = {"cron_expr", "interval_minutes", "timezone"}
_NON_NULLABLE_UPDATE_FIELDS = {"name", "prompt", "timezone", "priority", "enabled"}


def _schedule_out(row: Schedule) -> ScheduleOut:
    return ScheduleOut.model_validate(row)


def _task_out(task: models.Task) -> schemas.TaskOut:
    return schemas.TaskOut(**serialize_task(task))


def _get_visible_schedule(db: Session, principal: Principal, schedule_id: str) -> Schedule:
    row = db.get(Schedule, schedule_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")
    services.get_project_for_principal(db, principal, row.project_id)
    return row


def _validate_next_or_422(
    cron_expr: Optional[str],
    interval_minutes: Optional[int],
    tz_name: str,
):
    try:
        return compute_next_run(cron_expr, interval_minutes, after=utcnow(), tz_name=tz_name)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


# ---------------------------------------------------------------------------
# Schedules — static paths before /{schedule_id}
# ---------------------------------------------------------------------------


@router.get("/api/mc/schedules", response_model=ScheduleListOut)
def list_schedules(
    project_id: Optional[str] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ScheduleListOut:
    require_scope(principal, "tasks:read")
    visible_projects = select(models.Project.id).where(services.project_visibility(principal))
    conditions = [Schedule.project_id.in_(visible_projects)]
    if project_id:
        services.get_project_for_principal(db, principal, project_id)
        conditions.append(Schedule.project_id == project_id)

    rows = list(
        db.scalars(
            select(Schedule)
            .where(*conditions)
            .order_by(Schedule.created_at.desc(), Schedule.id.asc())
        ).all()
    )
    items = [_schedule_out(row) for row in rows]
    return ScheduleListOut(items=items, total=len(items))


@router.post(
    "/api/mc/schedules",
    response_model=ScheduleOut,
    status_code=status.HTTP_201_CREATED,
)
def create_schedule(
    payload: ScheduleCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ScheduleOut:
    require_scope(principal, "tasks:write")
    services.get_project_for_principal(db, principal, payload.project_id)
    next_run_at = _validate_next_or_422(
        payload.cron_expr, payload.interval_minutes, payload.timezone
    )

    row = Schedule(
        project_id=payload.project_id,
        name=payload.name,
        prompt=payload.prompt or "",
        assignee_agent_id=payload.assignee_agent_id,
        cron_expr=payload.cron_expr,
        interval_minutes=payload.interval_minutes,
        timezone=payload.timezone,
        priority=payload.priority or "normal",
        enabled=bool(payload.enabled),
        next_run_at=next_run_at,
        last_run_at=None,
        last_task_id=None,
        created_at=utcnow(),
    )
    db.add(row)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="schedule.created",
        target_type="schedule",
        target_id=row.id,
        summary=f"Schedule '{row.name}' created",
        metadata={"project_id": row.project_id, "priority": row.priority},
    )
    db.commit()
    db.refresh(row)
    return _schedule_out(row)


@router.post("/api/mc/schedules/preview", response_model=SchedulePreviewOut)
def preview_schedule(
    payload: SchedulePreviewRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> SchedulePreviewOut:
    require_scope(principal, "tasks:read")
    # Validate timezone upfront even for interval schedules.
    from zoneinfo import ZoneInfo

    try:
        ZoneInfo(payload.timezone)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid timezone '{payload.timezone}'",
        ) from exc

    runs: list[str] = []
    cursor = utcnow()
    try:
        for _ in range(payload.count):
            nxt = next_run_for(
                payload.cron_expr,
                payload.interval_minutes,
                after=cursor,
                tz_name=payload.timezone,
            )
            runs.append(as_utc_iso(nxt))
            cursor = nxt
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return SchedulePreviewOut(runs=runs)


@router.get("/api/mc/schedules/{schedule_id}", response_model=ScheduleOut)
def get_schedule(
    schedule_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ScheduleOut:
    require_scope(principal, "tasks:read")
    return _schedule_out(_get_visible_schedule(db, principal, schedule_id))


@router.patch("/api/mc/schedules/{schedule_id}", response_model=ScheduleOut)
def update_schedule(
    schedule_id: str,
    payload: ScheduleUpdate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ScheduleOut:
    require_scope(principal, "tasks:write")
    row = _get_visible_schedule(db, principal, schedule_id)
    fields = payload.model_dump(exclude_unset=True)

    for key in _NON_NULLABLE_UPDATE_FIELDS:
        if key in fields and fields[key] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"{key} must not be null",
            )

    candidate_cron = fields["cron_expr"] if "cron_expr" in fields else row.cron_expr
    candidate_interval = (
        fields["interval_minutes"] if "interval_minutes" in fields else row.interval_minutes
    )
    candidate_tz = (
        fields["timezone"] if "timezone" in fields else (row.timezone or "UTC")
    )
    new_next_run = row.next_run_at
    should_recompute = bool(_TIMING_FIELDS.intersection(fields.keys())) or (
        row.next_run_at is None and fields.get("enabled", row.enabled)
    )
    if should_recompute:
        # Validate BEFORE mutating ORM state so invalid updates leave row untouched.
        new_next_run = _validate_next_or_422(candidate_cron, candidate_interval, candidate_tz)

    if "name" in fields:
        row.name = fields["name"]
    if "prompt" in fields:
        row.prompt = fields["prompt"] or ""
    if "assignee_agent_id" in fields:
        row.assignee_agent_id = fields["assignee_agent_id"]
    if "priority" in fields:
        row.priority = fields["priority"]
    if "enabled" in fields:
        row.enabled = bool(fields["enabled"])
    if "cron_expr" in fields:
        row.cron_expr = fields["cron_expr"]
    if "interval_minutes" in fields:
        row.interval_minutes = fields["interval_minutes"]
    if "timezone" in fields:
        row.timezone = fields["timezone"]
    if should_recompute:
        row.next_run_at = new_next_run

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="schedule.updated",
        target_type="schedule",
        target_id=row.id,
        summary=f"Schedule '{row.name}' updated",
        metadata={"fields": sorted(fields.keys()), "project_id": row.project_id},
    )
    db.commit()
    db.refresh(row)
    return _schedule_out(row)


@router.delete("/api/mc/schedules/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_schedule(
    schedule_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Response:
    require_scope(principal, "tasks:write")
    row = _get_visible_schedule(db, principal, schedule_id)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="schedule.deleted",
        target_type="schedule",
        target_id=row.id,
        summary=f"Schedule '{row.name}' deleted",
        metadata={"project_id": row.project_id},
    )
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/api/mc/schedules/{schedule_id}/run-now", response_model=ScheduleRunOut)
def run_schedule_now(
    schedule_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ScheduleRunOut:
    require_scope(principal, "tasks:write")
    row = _get_visible_schedule(db, principal, schedule_id)
    now = utcnow()
    task = materialize_schedule_task(db, row, now=now)
    row.last_run_at = now
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="schedule.run_now",
        target_type="schedule",
        target_id=row.id,
        summary=f"Schedule '{row.name}' triggered manually",
        metadata={"project_id": row.project_id, "task_id": task.id},
    )
    db.commit()
    db.refresh(row)
    db.refresh(task)
    events.emit_task_updated(task)
    return ScheduleRunOut(schedule=_schedule_out(row), task=_task_out(task))


@router.get("/api/mc/schedules/{schedule_id}/tasks")
def list_schedule_tasks(
    schedule_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    row = _get_visible_schedule(db, principal, schedule_id)
    conditions = [
        models.Task.schedule_id == row.id,
        services.task_visibility(principal),
        models.Task.project_id.in_(
            select(models.Project.id).where(services.project_visibility(principal))
        ),
    ]
    tasks = list(
        db.scalars(
            select(models.Task)
            .where(*conditions)
            .order_by(models.Task.created_at.desc(), models.Task.id.desc())
            .limit(50)
        ).all()
    )
    items = [_task_out(t).model_dump(mode="json") for t in tasks]
    return {"items": items, "total": len(items)}


# ---------------------------------------------------------------------------
# Standup digest + briefing
# ---------------------------------------------------------------------------


@router.get("/api/mc/standup")
def get_standup_digest(
    project_id: Optional[str] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    return build_standup_digest(db, principal, project_id=project_id)


@router.post("/api/mc/standup/briefing", response_model=StandupBriefingOut)
def post_standup_briefing(
    payload: StandupBriefingRequest = Body(default_factory=StandupBriefingRequest),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> StandupBriefingOut:
    require_scope(principal, "tasks:read")
    digest = build_standup_digest(db, principal, project_id=payload.project_id)
    briefing_markdown, mode = generate_standup_briefing(digest, language=payload.language)
    return StandupBriefingOut(briefing_markdown=briefing_markdown, mode=mode, digest=digest)
