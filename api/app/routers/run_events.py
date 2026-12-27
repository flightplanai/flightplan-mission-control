"""Task run events and Live multi-session timeline (W1).

Routes use full paths (no router prefix) because main.py mounts this router
without a prefix, before core_router.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_run_events import TaskRunEvent
from ..redaction import filter_sensitive_data
from ..schemas_run_events import (
    RUN_EVENT_TYPES,
    LiveCurrentTask,
    LiveLastMessage,
    LiveResponse,
    LiveSessionItem,
    RunEventCreate,
    RunEventList,
    RunEventOut,
)
from ..serializers import effective_agent_status

router = APIRouter(tags=["run-events"])

OPEN_TASK_STATUSES = ("in_progress", "queued", "blocked")


def serialize_run_event(event: TaskRunEvent) -> Dict[str, Any]:
    return {
        "id": event.id,
        "task_id": event.task_id,
        "agent_id": event.agent_id,
        "project_id": event.project_id,
        "event_type": event.event_type,
        "body": event.body or "",
        "metadata": event.event_metadata if isinstance(event.event_metadata, dict) else {},
        "tokens_in": int(event.tokens_in or 0),
        "tokens_out": int(event.tokens_out or 0),
        "cost_usd": float(event.cost_usd or 0.0),
        "created_at": event.created_at,
    }


def _run_event_out(event: TaskRunEvent) -> RunEventOut:
    return RunEventOut(**serialize_run_event(event))


@router.post(
    "/api/mc/tasks/{task_id}/run-events",
    response_model=RunEventOut,
    status_code=status.HTTP_201_CREATED,
)
def create_task_run_event(
    task_id: str,
    payload: RunEventCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunEventOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        if payload.agent_id is not None and payload.agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only post run events for themselves",
            )
        # Enforces assignee-or-project-member visibility (404 non-disclosure).
        task = services.get_task_for_principal(db, principal, task_id)
        agent_id: Optional[str] = principal.id
    else:
        task = services.get_task_for_principal(db, principal, task_id)
        if payload.agent_id is not None:
            agent = db.get(models.Agent, payload.agent_id)
            if agent is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found"
                )
            agent_id = agent.id
        else:
            agent_id = task.assignee_agent_id

    cleaned_metadata = filter_sensitive_data(payload.metadata or {})
    if not isinstance(cleaned_metadata, dict):
        cleaned_metadata = {}

    row = TaskRunEvent(
        task_id=task.id,
        agent_id=agent_id,
        project_id=task.project_id,
        event_type=payload.event_type,
        body=payload.body or "",
        event_metadata=cleaned_metadata,
        tokens_in=payload.tokens_in,
        tokens_out=payload.tokens_out,
        cost_usd=payload.cost_usd,
    )
    db.add(row)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="run_event.created",
        target_type="task",
        target_id=task.id,
        summary=f"Run event '{row.event_type}' recorded for task {task.id}",
        metadata={"event_type": row.event_type, "task_id": task.id},
    )
    db.commit()
    db.refresh(row)
    out_model = _run_event_out(row)
    out_dict = out_model.model_dump(mode="json")
    events.publish("run_event.created", out_dict, agent_id=out_dict["agent_id"])
    return out_model


@router.get(
    "/api/mc/tasks/{task_id}/run-events",
    response_model=RunEventList,
)
def list_task_run_events(
    task_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunEventList:
    require_scope(principal, "tasks:read")
    task = services.get_task_for_principal(db, principal, task_id)
    condition = TaskRunEvent.task_id == task.id
    total = db.scalar(select(func.count()).select_from(TaskRunEvent).where(condition)) or 0
    rows = db.scalars(
        select(TaskRunEvent)
        .where(condition)
        .order_by(TaskRunEvent.created_at.asc(), TaskRunEvent.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return RunEventList(items=[_run_event_out(row) for row in rows], total=total)


@router.get("/api/mc/run-events", response_model=RunEventList)
def list_run_events(
    task_id: Optional[str] = None,
    agent_id: Optional[str] = None,
    event_type: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> RunEventList:
    require_scope(principal, "tasks:read")
    if event_type is not None and event_type not in RUN_EVENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid event_type; expected one of: {', '.join(RUN_EVENT_TYPES)}",
        )

    conditions = []
    if principal.kind == "agent":
        if agent_id is not None and agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only query their own run events",
            )
        visible_tasks = select(models.Task.id).where(services.task_visibility(principal))
        conditions.append(TaskRunEvent.task_id.in_(visible_tasks))

    if task_id:
        conditions.append(TaskRunEvent.task_id == task_id)
    if agent_id:
        conditions.append(TaskRunEvent.agent_id == agent_id)
    if event_type:
        conditions.append(TaskRunEvent.event_type == event_type)

    total = db.scalar(select(func.count()).select_from(TaskRunEvent).where(*conditions)) or 0
    rows = db.scalars(
        select(TaskRunEvent)
        .where(*conditions)
        .order_by(TaskRunEvent.created_at.desc(), TaskRunEvent.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return RunEventList(items=[_run_event_out(row) for row in rows], total=total)


@router.get("/api/mc/live", response_model=LiveResponse)
def get_live_sessions(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> LiveResponse:
    require_scope(principal, "tasks:read")

    agents = list(
        db.scalars(
            select(models.Agent)
            .where(services.agent_visibility(principal))
            .order_by(models.Agent.name.asc(), models.Agent.id.asc())
            .limit(500)
        ).all()
    )
    task_vis = services.task_visibility(principal)
    visible_task_ids = select(models.Task.id).where(task_vis)
    message_vis = services.message_visibility(principal)

    priority = case(
        (models.Task.status == "in_progress", 0),
        (models.Task.status == "queued", 1),
        else_=2,
    )

    items: list[LiveSessionItem] = []
    for agent in agents:
        active_filter = and_(
            models.Task.assignee_agent_id == agent.id,
            models.Task.status.in_(OPEN_TASK_STATUSES),
            task_vis,
        )
        active_task_count = (
            db.scalar(select(func.count()).select_from(models.Task).where(active_filter)) or 0
        )
        current_task_row = db.scalars(
            select(models.Task)
            .where(active_filter)
            .order_by(priority.asc(), models.Task.updated_at.desc(), models.Task.id.asc())
            .limit(1)
        ).first()
        current_task = (
            LiveCurrentTask(
                id=current_task_row.id,
                title=current_task_row.title,
                status=current_task_row.status,
            )
            if current_task_row is not None
            else None
        )

        last_event_row = db.scalars(
            select(TaskRunEvent)
            .where(
                TaskRunEvent.agent_id == agent.id,
                TaskRunEvent.task_id.in_(visible_task_ids),
            )
            .order_by(TaskRunEvent.created_at.desc(), TaskRunEvent.id.desc())
            .limit(1)
        ).first()
        last_event = _run_event_out(last_event_row) if last_event_row is not None else None

        last_message_row = db.scalars(
            select(models.Message)
            .where(
                message_vis,
                or_(
                    models.Message.agent_id == agent.id,
                    and_(
                        models.Message.sender_type == "agent",
                        models.Message.sender_id == agent.id,
                    ),
                ),
            )
            .order_by(models.Message.created_at.desc(), models.Message.id.desc())
            .limit(1)
        ).first()
        last_message = (
            LiveLastMessage(
                id=last_message_row.id,
                body=last_message_row.body,
                sender_type=last_message_row.sender_type,
                agent_id=last_message_row.agent_id,
                created_at=last_message_row.created_at,
            )
            if last_message_row is not None
            else None
        )

        sums = db.execute(
            select(
                func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
                func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
                func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
            ).where(
                TaskRunEvent.agent_id == agent.id,
                TaskRunEvent.task_id.in_(visible_task_ids),
            )
        ).one()

        items.append(
            LiveSessionItem(
                agent_id=agent.id,
                agent_name=agent.name,
                status=effective_agent_status(agent),
                current_task=current_task,
                active_task_count=int(active_task_count),
                last_event=last_event,
                last_message=last_message,
                tokens_in=int(sums[0] or 0),
                tokens_out=int(sums[1] or 0),
                cost_usd=float(sums[2] or 0.0),
            )
        )

    items.sort(key=lambda item: (0 if item.active_task_count > 0 else 1, item.agent_name.lower(), item.agent_id))
    return LiveResponse(items=items, total=len(items), generated_at=utcnow())
