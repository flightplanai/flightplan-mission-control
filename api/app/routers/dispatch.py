"""Queue auto-dispatch and atomic task claim endpoints."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, schemas, schemas_dispatch, serializers, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..services_dispatch import OPEN_TASK_STATUSES, claim_next_for_agent, priority_rank_expr

router = APIRouter(tags=["dispatch"])


@router.post(
    "/api/mc/tasks/claim-next",
    response_model=schemas.TaskOut,
    status_code=status.HTTP_200_OK,
)
def claim_next_task(
    payload: Optional[schemas_dispatch.ClaimNextRequest] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.TaskOut:
    require_scope(principal, "tasks:write")
    project_id = payload.project_id if payload is not None else None

    if principal.kind == "agent":
        agent_id = principal.id
    else:
        requested_agent_id = payload.agent_id if payload is not None else None
        if not requested_agent_id:
            raise HTTPException(
                detail="agent_id is required for human users",
                status_code=422,
            )
        agent_id = requested_agent_id

    agent = db.get(models.Agent, agent_id)
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")

    task = claim_next_for_agent(db, agent, project_id=project_id)
    if task is None:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No eligible queued task available",
        )
    db.commit()
    db.refresh(task)
    events.emit_task_updated(task)
    return schemas.TaskOut(**serializers.serialize_task(task))


@router.post("/api/mc/dispatch/run", status_code=status.HTTP_200_OK)
def run_dispatch(
    payload: Optional[schemas_dispatch.DispatchRunRequest] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    project_id = payload.project_id if payload is not None else None
    limit = payload.limit if payload is not None else 20

    if principal.kind == "user":
        scope_project_ids: Optional[list[str]] = None
        if project_id is not None:
            project = db.get(models.Project, project_id)
            if project is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
            scope_project_ids = [project_id]
    else:
        require_scope(principal, "tasks:write")
        if not services._is_manager(principal):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only coordinator or manager agents may run dispatch",
            )
        member_ids = services.agent_project_ids(db, principal.id)
        if project_id is not None:
            services.get_project_for_principal(db, principal, project_id)
            scope_project_ids = [project_id]
        else:
            scope_project_ids = list(member_ids)

    if scope_project_ids is not None and not scope_project_ids:
        return {"assigned": [], "count": 0}

    task_stmt = (
        select(models.Task)
        .where(
            models.Task.status == "queued",
            models.Task.assignee_agent_id.is_(None),
        )
        .order_by(
            priority_rank_expr().asc(),
            models.Task.created_at.asc(),
            models.Task.id.asc(),
        )
        .limit(limit)
    )
    if scope_project_ids is not None:
        task_stmt = task_stmt.where(models.Task.project_id.in_(scope_project_ids))
    tasks = list(db.scalars(task_stmt).all())
    if tasks:
        from ..services_guards import is_project_paused

        tasks = [t for t in tasks if not is_project_paused(db, t.project_id)]
    if not tasks:
        return {"assigned": [], "count": 0}

    task_project_ids = {task.project_id for task in tasks}
    agent_project_rows = db.execute(
        select(models.project_agents.c.project_id, models.Agent)
        .join(models.Agent, models.Agent.id == models.project_agents.c.agent_id)
        .where(models.project_agents.c.project_id.in_(task_project_ids))
    ).all()

    online_by_project: dict[str, dict[str, models.Agent]] = {}
    all_online_agent_ids: set[str] = set()
    for pid, agent in agent_project_rows:
        if serializers.effective_agent_status(agent) == "online":
            online_by_project.setdefault(pid, {})[agent.id] = agent
            all_online_agent_ids.add(agent.id)

    if not all_online_agent_ids:
        return {"assigned": [], "count": 0}

    open_counts: dict[str, int] = {aid: 0 for aid in all_online_agent_ids}
    count_rows = db.execute(
        select(models.Task.assignee_agent_id, func.count(models.Task.id))
        .where(
            models.Task.assignee_agent_id.in_(all_online_agent_ids),
            models.Task.status.in_(OPEN_TASK_STATUSES),
        )
        .group_by(models.Task.assignee_agent_id)
    ).all()
    for agent_id, cnt in count_rows:
        if agent_id in open_counts:
            open_counts[agent_id] = int(cnt)

    assigned: list[models.Task] = []
    for task in tasks:
        online_members = online_by_project.get(task.project_id, {})
        if not online_members:
            continue
        best_agent = min(
            online_members.values(),
            key=lambda a: (open_counts[a.id], (a.name or "").lower(), a.id),
        )
        task.assignee_agent_id = best_agent.id
        task.updated_at = utcnow()
        open_counts[best_agent.id] += 1
        assigned.append(task)
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="task.dispatched",
            target_type="task",
            target_id=task.id,
            summary=f"Task '{task.title}' auto-dispatched to agent '{best_agent.name}'",
            metadata={
                "project_id": task.project_id,
                "agent_id": best_agent.id,
                "assigned_by": principal.id,
            },
        )

    if not assigned:
        db.rollback()
        return {"assigned": [], "count": 0}

    db.commit()
    out_items: list[schemas.TaskOut] = []
    for task in assigned:
        db.refresh(task)
        out_items.append(schemas.TaskOut(**serializers.serialize_task(task)))
    for task in assigned:
        events.emit_task_updated(task)
    return {"assigned": out_items, "count": len(assigned)}
