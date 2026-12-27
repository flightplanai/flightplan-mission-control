"""Queue auto-dispatch and atomic task claim service helpers."""

from __future__ import annotations

from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import case, select, update
from sqlalchemy.orm import Session

from . import models, services
from .audit import record_audit
from .models import utcnow

OPEN_TASK_STATUSES = ("queued", "in_progress", "review")


def priority_rank_expr():
    """SQL expression ranking urgent < high < normal < low (unknown -> normal)."""
    return case(
        {"urgent": 0, "high": 1, "normal": 2, "low": 3},
        value=models.Task.priority,
        else_=2,
    )


def claim_next_for_agent(
    db: Session,
    agent: models.Agent,
    project_id: Optional[str] = None,
) -> Optional[models.Task]:
    """Atomically claim the highest-priority queued unassigned task for ``agent``.

    Flushes only (never commits or emits SSE); the caller owns the transaction
    boundary and event publication.
    """
    member_project_ids = services.agent_project_ids(db, agent.id)
    if project_id is not None and project_id not in member_project_ids:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    if not member_project_ids:
        return None

    scope_ids = [project_id] if project_id is not None else list(member_project_ids)
    stmt = (
        select(models.Task)
        .where(
            models.Task.project_id.in_(scope_ids),
            models.Task.status == "queued",
            models.Task.assignee_agent_id.is_(None),
        )
        .order_by(
            priority_rank_expr().asc(),
            models.Task.created_at.asc(),
            models.Task.id.asc(),
        )
        .limit(20)
    )
    candidates = list(db.scalars(stmt).all())

    from .services_guards import is_project_paused

    for candidate in candidates:
        if is_project_paused(db, candidate.project_id):
            continue
        result = db.execute(
            update(models.Task)
            .where(
                models.Task.id == candidate.id,
                models.Task.status == "queued",
                models.Task.assignee_agent_id.is_(None),
            )
            .values(
                status="in_progress",
                assignee_agent_id=agent.id,
                updated_at=utcnow(),
            )
        )
        if result.rowcount == 1:
            db.flush()
            task = db.get(models.Task, candidate.id)
            if task is None:
                db.flush()
                continue
            db.refresh(task)
            record_audit(
                db,
                actor_type="agent",
                actor_id=agent.id,
                action="task.claimed",
                target_type="task",
                target_id=task.id,
                summary=f"Task '{task.title}' claimed by agent '{agent.name}'",
                metadata={"project_id": task.project_id, "agent_id": agent.id},
            )
            db.flush()
            return task
    return None
