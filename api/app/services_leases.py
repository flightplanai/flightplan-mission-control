"""Lease expiry, sweep, serialization and fleet availability helpers."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models
from .audit import record_audit
from .models_leases import TERMINAL_TASK_STATUSES, ResourceLease, TaskLease
from .serializers import effective_agent_status


def effective_lease_status(stored_status: str, expires_at: datetime, now: Optional[datetime] = None) -> str:
    """Derive truthful lease status from stored status and TTL expiry."""

    now = now or models.utcnow()
    if stored_status == "released":
        return "released"
    if expires_at is not None and expires_at <= now:
        return "expired"
    return stored_status


def remaining_seconds(expires_at: datetime, now: Optional[datetime] = None) -> int:
    now = now or models.utcnow()
    return max(0, int((expires_at - now).total_seconds()))


def _sweep_leases(
    db: Session, now: Optional[datetime] = None
) -> Tuple[int, List[models.Task], List[TaskLease]]:
    """Transition stale/terminal task leases and expired resource leases (no commit).

    Returns ``(changed_count, requeued_tasks, changed_task_leases)``. Mutations are
    flushed so subsequent queries in the same ``autoflush=False`` session see them.
    """

    now = now or models.utcnow()
    changed = 0
    changed_task_leases: List[TaskLease] = []

    expired_leases = list(
        db.scalars(
            select(TaskLease)
            .where(TaskLease.status == "active", TaskLease.expires_at <= now)
            .order_by(TaskLease.expires_at, TaskLease.id)
        ).all()
    )
    affected_task_ids: set[str] = set()
    for lease in expired_leases:
        lease.status = "expired"
        lease.released_at = now
        affected_task_ids.add(lease.task_id)
        changed += 1
        changed_task_leases.append(lease)

    # Auto-release active task leases whose task already reached a terminal state.
    terminal_leases = list(
        db.scalars(
            select(TaskLease)
            .join(models.Task, models.Task.id == TaskLease.task_id)
            .where(
                TaskLease.status == "active",
                models.Task.status.in_(TERMINAL_TASK_STATUSES),
            )
        ).all()
    )
    for lease in terminal_leases:
        lease.status = "released"
        lease.released_at = now
        changed += 1
        changed_task_leases.append(lease)

    # Expire stale resource locks too.
    expired_resources = list(
        db.scalars(
            select(ResourceLease).where(
                ResourceLease.status == "active",
                ResourceLease.expires_at <= now,
            )
        ).all()
    )
    for resource in expired_resources:
        resource.status = "expired"
        resource.released_at = now
        changed += 1

    requeued_tasks: List[models.Task] = []
    if affected_task_ids:
        db.flush()
        still_leased_ids = set(
            db.scalars(
                select(TaskLease.task_id)
                .where(
                    TaskLease.task_id.in_(affected_task_ids),
                    TaskLease.status == "active",
                    TaskLease.expires_at > now,
                )
                .distinct()
            ).all()
        )
        requeue_candidates = {
            lease.task_id: lease for lease in expired_leases if lease.task_id not in still_leased_ids
        }
        if requeue_candidates:
            tasks = db.scalars(
                select(models.Task).where(models.Task.id.in_(list(requeue_candidates)))
            ).all()
            for task in tasks:
                lease = requeue_candidates[task.id]
                if task.status == "in_progress" and task.assignee_agent_id == lease.agent_id:
                    task.status = "queued"
                    task.updated_at = now
                    requeued_tasks.append(task)
                    record_audit(
                        db,
                        actor_type="agent",
                        actor_id=lease.agent_id,
                        action="lease.expired",
                        target_type="task",
                        target_id=task.id,
                        summary=(
                            f"Task '{task.title}' lease {lease.id} expired; "
                            "returned to queued for retry by assigned agent"
                        ),
                        metadata={
                            "lease_id": lease.id,
                            "agent_id": lease.agent_id,
                            "project_id": lease.project_id,
                        },
                    )

    if changed or requeued_tasks:
        db.flush()

    return changed, requeued_tasks, changed_task_leases


def expire_stale_leases(db: Session, now: Optional[datetime] = None) -> int:
    """Mark expired task leases ``expired`` (and terminal-task leases ``released``).

    Tasks still ``in_progress`` with no remaining active unexpired lease are moved
    back to ``queued`` while keeping ``assignee_agent_id`` so the assigned agent
    can re-claim and retry. Also expires stale resource leases. Stages an audit
    event for each expired task transition and flushes; the caller commits.
    Returns the number of lease rows transitioned.
    """

    changed, _, _ = _sweep_leases(db, now)
    return changed


def run_sweep_and_commit(db: Session, now: Optional[datetime] = None) -> List[models.Task]:
    """Run the lease sweep on reads/writes, commit when anything changed, return requeued tasks."""

    now = now or models.utcnow()
    changed, requeued, changed_task_leases = _sweep_leases(db, now)
    if changed or requeued:
        db.commit()
    if requeued or changed_task_leases:
        from . import events

        for task in requeued:
            events.emit_task_updated(task)
        for lease in changed_task_leases:
            events.publish(
                "lease.updated",
                {
                    "id": lease.id,
                    "task_id": lease.task_id,
                    "agent_id": lease.agent_id,
                    "project_id": lease.project_id,
                    "status": lease.status,
                    "effective_status": lease.status,
                    "expires_at": lease.expires_at.isoformat(),
                    "released_at": lease.released_at.isoformat() if lease.released_at else None,
                },
                agent_id=lease.agent_id,
            )
    return requeued


def serialize_task_lease(
    lease: TaskLease,
    *,
    now: Optional[datetime] = None,
    task: Optional[models.Task] = None,
    agent: Optional[models.Agent] = None,
) -> Dict[str, Any]:
    now = now or models.utcnow()
    return {
        "id": lease.id,
        "task_id": lease.task_id,
        "agent_id": lease.agent_id,
        "project_id": lease.project_id,
        "leased_at": lease.leased_at,
        "heartbeat_at": lease.heartbeat_at,
        "expires_at": lease.expires_at,
        "released_at": lease.released_at,
        "status": lease.status,
        "effective_status": effective_lease_status(lease.status, lease.expires_at, now),
        "remaining_seconds": remaining_seconds(lease.expires_at, now),
        "created_at": lease.created_at,
        "task_title": task.title if task is not None else None,
        "task_status": task.status if task is not None else None,
        "agent_name": agent.name if agent is not None else None,
    }


def serialize_resource_lease(
    lease: ResourceLease,
    *,
    now: Optional[datetime] = None,
    agent: Optional[models.Agent] = None,
) -> Dict[str, Any]:
    now = now or models.utcnow()
    return {
        "id": lease.id,
        "resource_key": lease.resource_key,
        "label": lease.label or "",
        "agent_id": lease.agent_id,
        "project_id": lease.project_id,
        "acquired_at": lease.acquired_at,
        "expires_at": lease.expires_at,
        "released_at": lease.released_at,
        "status": lease.status,
        "effective_status": effective_lease_status(lease.status, lease.expires_at, now),
        "remaining_seconds": remaining_seconds(lease.expires_at, now),
        "created_at": lease.created_at,
        "agent_name": agent.name if agent is not None else None,
    }


def enrich_task_leases(db: Session, leases: List[TaskLease], now: datetime) -> List[Dict[str, Any]]:
    if not leases:
        return []
    task_ids = {lease.task_id for lease in leases}
    agent_ids = {lease.agent_id for lease in leases}
    tasks = {
        task.id: task
        for task in db.scalars(select(models.Task).where(models.Task.id.in_(task_ids))).all()
    }
    agents = {
        agent.id: agent
        for agent in db.scalars(select(models.Agent).where(models.Agent.id.in_(agent_ids))).all()
    }
    return [
        serialize_task_lease(
            lease,
            now=now,
            task=tasks.get(lease.task_id),
            agent=agents.get(lease.agent_id),
        )
        for lease in leases
    ]


def enrich_resource_leases(
    db: Session, leases: List[ResourceLease], now: datetime
) -> List[Dict[str, Any]]:
    if not leases:
        return []
    agent_ids = {lease.agent_id for lease in leases}
    agents = {
        agent.id: agent
        for agent in db.scalars(select(models.Agent).where(models.Agent.id.in_(agent_ids))).all()
    }
    return [serialize_resource_lease(lease, now=now, agent=agents.get(lease.agent_id)) for lease in leases]


def compute_queue_overview(
    db: Session, task_visibility_clause: Any, agent_visibility_clause: Any, now: datetime
) -> Dict[str, Any]:
    """Build queue summary, agent workloads and availability counters."""

    ready_conditions = [
        models.Task.status == "queued",
        models.Task.assignee_agent_id.is_(None),
        task_visibility_clause,
    ]
    total_ready = (
        db.scalar(select(func.count()).select_from(models.Task).where(*ready_conditions)) or 0
    )
    ready_tasks = list(
        db.scalars(
            select(models.Task)
            .where(*ready_conditions)
            .order_by(models.Task.created_at.asc(), models.Task.id.asc())
            .limit(100)
        ).all()
    )
    project_ids = {t.project_id for t in ready_tasks}
    projects = (
        {
            p.id: p
            for p in db.scalars(select(models.Project).where(models.Project.id.in_(project_ids))).all()
        }
        if project_ids
        else {}
    )
    ready_items = []
    for task in ready_tasks:
        project = projects.get(task.project_id)
        ready_items.append(
            {
                "id": task.id,
                "project_id": task.project_id,
                "project_name": project.name if project is not None else None,
                "title": task.title,
                "description": task.description or "",
                "status": task.status,
                "assignee_agent_id": task.assignee_agent_id,
                "created_at": task.created_at,
                "updated_at": task.updated_at,
            }
        )

    agents = list(db.scalars(select(models.Agent).where(agent_visibility_clause)).all())
    agent_ids = [agent.id for agent in agents]

    status_counts: Dict[str, Dict[str, int]] = {aid: {} for aid in agent_ids}
    if agent_ids:
        for aid, task_status, count in db.execute(
            select(models.Task.assignee_agent_id, models.Task.status, func.count())
            .where(
                models.Task.assignee_agent_id.in_(agent_ids),
                task_visibility_clause,
            )
            .group_by(models.Task.assignee_agent_id, models.Task.status)
        ).all():
            status_counts.setdefault(aid, {})[task_status] = count

    lease_conditions = [TaskLease.status == "active", TaskLease.expires_at > now]
    if agent_ids:
        # For agent principals, only count leases on tasks visible to that principal.
        lease_counts_by_agent: Dict[str, int] = {aid: 0 for aid in agent_ids}
        visible_tasks_subq = select(models.Task.id).where(task_visibility_clause)
        for aid, count in db.execute(
            select(TaskLease.agent_id, func.count())
            .where(
                *lease_conditions,
                TaskLease.task_id.in_(visible_tasks_subq),
            )
            .group_by(TaskLease.agent_id)
        ).all():
            if aid in lease_counts_by_agent:
                lease_counts_by_agent[aid] = count
        active_leases_total = sum(lease_counts_by_agent.values())
    else:
        lease_counts_by_agent = {}
        active_leases_total = db.scalar(
            select(func.count()).select_from(TaskLease).where(*lease_conditions)
        ) or 0

    workloads: List[Dict[str, Any]] = []
    liveness_counts = {"online": 0, "stale": 0, "offline": 0, "never_connected": 0, "disabled": 0}
    free_agents = 0
    for agent in agents:
        liveness = effective_agent_status(agent, now)
        if liveness in liveness_counts:
            liveness_counts[liveness] += 1
        counts = status_counts.get(agent.id, {})
        queued_count = counts.get("queued", 0)
        in_progress_count = counts.get("in_progress", 0)
        blocked_count = counts.get("blocked", 0)
        leased_count = lease_counts_by_agent.get(agent.id, 0)
        workloads.append(
            {
                "agent_id": agent.id,
                "agent_name": agent.name,
                "status": liveness,
                "queued_count": queued_count,
                "in_progress_count": in_progress_count,
                "blocked_count": blocked_count,
                "leased_task_count": leased_count,
            }
        )
        if liveness in ("online", "stale") and in_progress_count == 0 and agent.status != "disabled":
            free_agents += 1

    workloads.sort(key=lambda item: (item["agent_name"].lower(), item["agent_id"]))

    return {
        "ready_unassigned": ready_items,
        "total_ready_unassigned": total_ready,
        "workloads": workloads,
        "availability": {
            "agents_total": len(agents),
            "online": liveness_counts["online"],
            "stale": liveness_counts["stale"],
            "offline": liveness_counts["offline"],
            "never_connected": liveness_counts["never_connected"],
            "disabled": liveness_counts["disabled"],
            "free_agents": free_agents,
            "ready_unassigned_count": total_ready,
            "active_leases_count": active_leases_total,
        },
        "generated_at": now,
    }
