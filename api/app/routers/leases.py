"""Queue view, worker availability, task leases and resource leases (Tier 2.7)."""

from __future__ import annotations

from datetime import timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import events, models, schemas_leases, services
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db, get_principal, require_scope
from ..models_leases import TERMINAL_TASK_STATUSES, ResourceLease, TaskLease
from ..models import utcnow
from ..redaction import filter_sensitive_data
from ..serializers import effective_agent_status
from ..services_leases import (
    compute_queue_overview,
    enrich_resource_leases,
    enrich_task_leases,
    run_sweep_and_commit,
    serialize_resource_lease,
    serialize_task_lease,
)
from ..services_task_hooks import notify_task_status_changed

router = APIRouter(tags=["leases"])

TERMINAL_OR_COMPLETE_STATUSES = tuple(dict.fromkeys((*TERMINAL_TASK_STATUSES, "completed")))


def _user_principal(user: models.User) -> Principal:
    return Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )


def _project_filter(principal: Principal):
    return TaskLease.project_id.in_(
        select(models.Project.id).where(services.project_visibility(principal))
    )


def _get_holder_agent(db: Session, agent_id: str) -> models.Agent:
    agent = db.get(models.Agent, agent_id)
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    return agent


def _publish_lease_event(lease: TaskLease, task: models.Task, agent: Optional[models.Agent]) -> None:
    data = serialize_task_lease(lease, task=task, agent=agent)
    events.publish("lease.updated", data, agent_id=lease.agent_id)


# ---------------------------------------------------------------------------
# Task leases: claim, release, heartbeat, list, reclaim
# ---------------------------------------------------------------------------


@router.post(
    "/api/mc/tasks/{task_id}/claim",
    response_model=schemas_leases.TaskLeaseOut,
    status_code=status.HTTP_200_OK,
)
def claim_task(
    task_id: str,
    payload: Optional[schemas_leases.TaskClaimRequest] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.TaskLeaseOut:
    """Claim an unleased task for an agent (or renew the caller's active lease).

    Human operators must pass ``agent_id`` to claim on behalf of an agent and may
    reassign a task assigned to someone else. Agents always claim for themselves.
    Claiming a ``queued`` task starts it (``in_progress``) and sets assignee.
    """

    payload = payload or schemas_leases.TaskClaimRequest()
    task = services.get_task_for_principal(db, principal, task_id)
    require_scope(principal, "tasks:write")

    if principal.kind == "agent":
        agent_id = principal.id
        holder_agent = principal.agent or _get_holder_agent(db, agent_id)
    else:
        if not payload.agent_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="agent_id is required when an operator claims a task",
            )
        agent_id = payload.agent_id
        holder_agent = _get_holder_agent(db, agent_id)

    if task.status in TERMINAL_OR_COMPLETE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Cannot claim a terminal task"
        )

    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    active_leases = list(
        db.scalars(
            select(TaskLease)
            .where(
                TaskLease.task_id == task.id,
                TaskLease.status == "active",
                TaskLease.expires_at > now,
            )
            .with_for_update()
        ).all()
    )
    mine = next((lease for lease in active_leases if lease.agent_id == agent_id), None)
    if mine is None and active_leases:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Task is already leased by another agent",
        )

    if principal.kind == "agent" and task.assignee_agent_id not in (None, agent_id):
        if mine is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Task is assigned to another agent",
            )

    ttl = payload.ttl_seconds
    renewed = mine is not None
    if mine is not None:
        lease = mine
        lease.expires_at = now + timedelta(seconds=ttl)
        lease.heartbeat_at = now
        lease.status = "active"
    else:
        lease = TaskLease(
            task_id=task.id,
            agent_id=agent_id,
            project_id=task.project_id,
            leased_at=now,
            heartbeat_at=now,
            expires_at=now + timedelta(seconds=ttl),
            status="active",
        )
        db.add(lease)

    previous_status = task.status
    task.assignee_agent_id = agent_id
    if task.status == "queued":
        task.status = "in_progress"
    task.updated_at = now
    if task.status != previous_status:
        notify_task_status_changed(db, task)

    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Task is already leased by another agent") from None
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="lease.claimed",
        target_type="task",
        target_id=task.id,
        summary=(
            f"Task '{task.title}' {'lease renewed' if renewed else 'claimed'} "
            f"for agent '{holder_agent.name}' ({ttl}s TTL)"
        ),
        metadata={
            "lease_id": lease.id,
            "agent_id": agent_id,
            "ttl_seconds": ttl,
            "renewed": renewed,
            "project_id": task.project_id,
        },
    )
    db.commit()
    db.refresh(lease)
    db.refresh(task)

    enriched = serialize_task_lease(lease, task=task, agent=holder_agent)
    events.publish("lease.updated", enriched, agent_id=agent_id)
    events.emit_task_updated(task)
    return schemas_leases.TaskLeaseOut(**enriched)


@router.post(
    "/api/mc/tasks/{task_id}/release",
    response_model=schemas_leases.TaskReleaseOut,
    status_code=status.HTTP_200_OK,
)
def release_task(
    task_id: str,
    payload: Optional[schemas_leases.TaskReleaseRequest] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.TaskReleaseOut:
    """Release the active lease on a task and return in-progress work to ``queued``."""

    payload = payload or schemas_leases.TaskReleaseRequest()
    task = services.get_task_for_principal(db, principal, task_id)
    require_scope(principal, "tasks:write")

    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    lease = db.scalar(
        select(TaskLease).where(
            TaskLease.task_id == task.id,
            TaskLease.status == "active",
            TaskLease.expires_at > now,
        )
    )
    if lease is None:
        return schemas_leases.TaskReleaseOut(
            released=False, lease=None, task_id=task.id, task_status=task.status
        )

    if principal.kind == "agent" and lease.agent_id != principal.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agents may release only their own task leases",
        )

    lease.status = "released"
    lease.released_at = now
    previous_status = task.status
    if task.status == "in_progress":
        task.status = "queued"
        task.updated_at = now
        notify_task_status_changed(db, task)

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="lease.released",
        target_type="task",
        target_id=task.id,
        summary=f"Task '{task.title}' lease released",
        metadata=filter_sensitive_data(
            {"lease_id": lease.id, "agent_id": lease.agent_id, "reason": payload.reason}
        ),
    )
    db.commit()
    db.refresh(lease)
    db.refresh(task)

    holder_agent = db.get(models.Agent, lease.agent_id)
    _publish_lease_event(lease, task, holder_agent)
    if task.status != previous_status:
        events.emit_task_updated(task)
    return schemas_leases.TaskReleaseOut(
        released=True,
        lease=schemas_leases.TaskLeaseOut(**serialize_task_lease(lease, task=task, agent=holder_agent)),
        task_id=task.id,
        task_status=task.status,
    )


@router.post(
    "/api/mc/leases/{lease_id}/heartbeat",
    response_model=schemas_leases.TaskLeaseOut,
)
def heartbeat_lease(
    lease_id: str,
    payload: Optional[schemas_leases.LeaseHeartbeatRequest] = None,
    ttl_seconds: Optional[int] = Query(default=None, ge=15, le=86400),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.TaskLeaseOut:
    """Extend an active lease's expiry and record a heartbeat timestamp."""

    lease = db.get(TaskLease, lease_id)
    if lease is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lease not found")
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        if lease.agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may heartbeat only their own leases",
            )
    else:
        services.get_task_for_principal(db, principal, lease.task_id)

    now = utcnow()
    run_sweep_and_commit(db, now)
    db.refresh(lease)
    now = utcnow()
    if lease.status != "active" or lease.expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Lease is expired or released"
        )

    ttl = (
        ttl_seconds
        if ttl_seconds is not None
        else (payload.ttl_seconds if payload and payload.ttl_seconds is not None else 300)
    )
    lease.expires_at = now + timedelta(seconds=ttl)
    lease.heartbeat_at = now
    db.commit()
    db.refresh(lease)

    task = db.get(models.Task, lease.task_id)
    holder_agent = db.get(models.Agent, lease.agent_id)
    _publish_lease_event(lease, task, holder_agent)
    return schemas_leases.TaskLeaseOut(**serialize_task_lease(lease, task=task, agent=holder_agent))


@router.post(
    "/api/mc/leases/{lease_id}/reclaim",
    response_model=schemas_leases.TaskLeaseOut,
)
def reclaim_lease(
    lease_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas_leases.TaskLeaseOut:
    """Operator action: force-release a lease and return its in-progress task to the queue."""

    lease = db.get(TaskLease, lease_id)
    if lease is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lease not found")
    principal = _user_principal(user)
    task = services.get_task_for_principal(db, principal, lease.task_id)

    now = utcnow()
    run_sweep_and_commit(db, now)
    db.refresh(lease)

    lease.status = "released"
    lease.released_at = now
    previous_status = task.status
    if task.status == "in_progress":
        task.status = "queued"
        task.updated_at = now
        notify_task_status_changed(db, task)

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="lease.reclaimed",
        target_type="task",
        target_id=task.id,
        summary=f"Operator reclaimed lease {lease.id} for task '{task.title}'",
        metadata={"lease_id": lease.id, "agent_id": lease.agent_id},
    )
    db.commit()
    db.refresh(lease)
    db.refresh(task)

    holder_agent = db.get(models.Agent, lease.agent_id)
    _publish_lease_event(lease, task, holder_agent)
    if task.status != previous_status:
        events.emit_task_updated(task)
    return schemas_leases.TaskLeaseOut(**serialize_task_lease(lease, task=task, agent=holder_agent))


@router.get("/api/mc/leases", response_model=schemas_leases.TaskLeaseListOut)
def list_task_leases(
    status_filter: str = Query(
        default="active", alias="status", pattern="^(active|all|expired|released)$"
    ),
    agent_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.TaskLeaseListOut:
    require_scope(principal, "tasks:read")
    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    conditions = []
    if principal.kind == "agent":
        # Agents can only ever list their own leases, regardless of agent_id query.
        conditions.append(TaskLease.agent_id == principal.id)
    else:
        conditions.append(_project_filter(principal))
        if agent_id:
            conditions.append(TaskLease.agent_id == agent_id)

    if status_filter == "active":
        conditions.extend([TaskLease.status == "active", TaskLease.expires_at > now])
    elif status_filter in ("expired", "released"):
        conditions.append(TaskLease.status == status_filter)

    total = db.scalar(select(func.count()).select_from(TaskLease).where(*conditions)) or 0
    rows = list(
        db.scalars(
            select(TaskLease)
            .where(*conditions)
            .order_by(TaskLease.created_at.desc(), TaskLease.id.desc())
            .offset(offset)
            .limit(limit)
        ).all()
    )
    items = enrich_task_leases(db, rows, now)
    return schemas_leases.TaskLeaseListOut(
        items=[schemas_leases.TaskLeaseOut(**item) for item in items], total=total
    )


# ---------------------------------------------------------------------------
# Resource leases (named mutual-exclusion locks)
# ---------------------------------------------------------------------------


@router.post(
    "/api/mc/resource-leases",
    response_model=schemas_leases.ResourceLeaseOut,
    status_code=status.HTTP_201_CREATED,
)
def acquire_resource_lease(
    payload: schemas_leases.ResourceLeaseCreateRequest,
    response: Response,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.ResourceLeaseOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        agent_id = principal.id
        holder_agent = principal.agent or _get_holder_agent(db, agent_id)
    else:
        if not payload.agent_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="agent_id is required when an operator acquires a resource lease",
            )
        agent_id = payload.agent_id
        holder_agent = _get_holder_agent(db, agent_id)

    if payload.project_id is not None:
        services.get_project_for_principal(db, principal, payload.project_id)

    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    existing = db.scalar(
        select(ResourceLease)
        .where(
            ResourceLease.resource_key == payload.resource_key,
            ResourceLease.status == "active",
            ResourceLease.expires_at > now,
        )
        .with_for_update()
    )
    if existing is not None:
        if existing.agent_id != agent_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Resource already leased by another agent",
            )
        existing.expires_at = now + timedelta(seconds=payload.ttl_seconds)
        if payload.label:
            existing.label = payload.label
        if payload.project_id is not None:
            existing.project_id = payload.project_id
        lease = existing
        renewed = True
        response.status_code = status.HTTP_200_OK
    else:
        lease = ResourceLease(
            resource_key=payload.resource_key,
            label=payload.label or "",
            agent_id=agent_id,
            project_id=payload.project_id,
            acquired_at=now,
            expires_at=now + timedelta(seconds=payload.ttl_seconds),
            status="active",
        )
        db.add(lease)
        renewed = False

    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resource already leased by another agent") from None
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="resource_lease.acquired",
        target_type="resource_lease",
        target_id=lease.id,
        summary=(
            f"Resource '{lease.resource_key}' {'lock renewed' if renewed else 'leased'} "
            f"by agent '{holder_agent.name}'"
        ),
        metadata={
            "lease_id": lease.id,
            "resource_key": lease.resource_key,
            "agent_id": agent_id,
            "ttl_seconds": payload.ttl_seconds,
            "renewed": renewed,
        },
    )
    db.commit()
    db.refresh(lease)
    enriched = serialize_resource_lease(lease, now=utcnow(), agent=holder_agent)
    events.publish("resource_lease.updated", enriched, agent_id=agent_id)
    return schemas_leases.ResourceLeaseOut(**enriched)


@router.get("/api/mc/resource-leases", response_model=schemas_leases.ResourceLeaseListOut)
def list_resource_leases(
    status_filter: str = Query(
        default="active", alias="status", pattern="^(active|all|expired|released)$"
    ),
    agent_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.ResourceLeaseListOut:
    require_scope(principal, "tasks:read")
    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    conditions = []
    if principal.kind == "agent":
        # Do not leak other agents' resource lock holdings to agents.
        conditions.append(ResourceLease.agent_id == principal.id)
    elif agent_id:
        conditions.append(ResourceLease.agent_id == agent_id)

    if status_filter == "active":
        conditions.extend([ResourceLease.status == "active", ResourceLease.expires_at > now])
    elif status_filter in ("expired", "released"):
        conditions.append(ResourceLease.status == status_filter)

    total = db.scalar(select(func.count()).select_from(ResourceLease).where(*conditions)) or 0
    rows = list(
        db.scalars(
            select(ResourceLease)
            .where(*conditions)
            .order_by(ResourceLease.acquired_at.desc(), ResourceLease.id.desc())
            .offset(offset)
            .limit(limit)
        ).all()
    )
    items = enrich_resource_leases(db, rows, now)
    return schemas_leases.ResourceLeaseListOut(
        items=[schemas_leases.ResourceLeaseOut(**item) for item in items], total=total
    )


@router.post(
    "/api/mc/resource-leases/{lease_id}/release",
    response_model=schemas_leases.ResourceLeaseReleaseOut,
)
def release_resource_lease(
    lease_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.ResourceLeaseReleaseOut:
    lease = db.get(ResourceLease, lease_id)
    if lease is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource lease not found")

    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        if lease.agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may release only their own resource leases",
            )
    elif lease.project_id is not None:
        services.get_project_for_principal(db, principal, lease.project_id)

    now = utcnow()
    run_sweep_and_commit(db, now)
    db.refresh(lease)
    now = utcnow()

    did_release = False
    if lease.status == "active" and lease.expires_at > now:
        lease.status = "released"
        lease.released_at = now
        did_release = True
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="resource_lease.released",
            target_type="resource_lease",
            target_id=lease.id,
            summary=f"Resource lease '{lease.resource_key}' released",
            metadata={
                "lease_id": lease.id,
                "resource_key": lease.resource_key,
                "agent_id": lease.agent_id,
            },
        )
        db.commit()
        db.refresh(lease)

    holder_agent = db.get(models.Agent, lease.agent_id)
    enriched = serialize_resource_lease(lease, now=now, agent=holder_agent)
    if did_release:
        events.publish("resource_lease.updated", enriched, agent_id=lease.agent_id)
    return schemas_leases.ResourceLeaseReleaseOut(
        released=did_release, lease=schemas_leases.ResourceLeaseOut(**enriched)
    )


# ---------------------------------------------------------------------------
# Fleet queue & worker availability views
# ---------------------------------------------------------------------------


@router.get("/api/mc/queue", response_model=schemas_leases.QueueOut)
def get_queue(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.QueueOut:
    require_scope(principal, "tasks:read")
    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    overview = compute_queue_overview(
        db, services.task_visibility(principal), services.agent_visibility(principal), now
    )
    return schemas_leases.QueueOut(**overview)


@router.get("/api/mc/workers/availability", response_model=schemas_leases.WorkerAvailabilityListOut)
def get_workers_availability(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas_leases.WorkerAvailabilityListOut:
    require_scope(principal, "tasks:read")
    now = utcnow()
    run_sweep_and_commit(db, now)
    now = utcnow()

    agents = list(db.scalars(select(models.Agent).where(services.agent_visibility(principal))).all())
    agent_ids = [agent.id for agent in agents]
    task_vis = services.task_visibility(principal)

    tasks_by_agent: dict[str, List[models.Task]] = {aid: [] for aid in agent_ids}
    if agent_ids:
        for task in db.scalars(
            select(models.Task)
            .where(
                models.Task.assignee_agent_id.in_(agent_ids),
                models.Task.status == "in_progress",
                task_vis,
            )
            .order_by(models.Task.updated_at.desc(), models.Task.id)
        ).all():
            bucket = tasks_by_agent.setdefault(task.assignee_agent_id or "", [])
            if len(bucket) < 100:
                bucket.append(task)

    queued_counts: dict[str, int] = {aid: 0 for aid in agent_ids}
    lease_counts: dict[str, int] = {aid: 0 for aid in agent_ids}
    if agent_ids:
        for aid, count in db.execute(
            select(models.Task.assignee_agent_id, func.count())
            .where(
                models.Task.assignee_agent_id.in_(agent_ids),
                models.Task.status == "queued",
                task_vis,
            )
            .group_by(models.Task.assignee_agent_id)
        ).all():
            if aid in queued_counts:
                queued_counts[aid] = count

        visible_task_ids = select(models.Task.id).where(task_vis)
        for aid, count in db.execute(
            select(TaskLease.agent_id, func.count())
            .where(
                TaskLease.agent_id.in_(agent_ids),
                TaskLease.status == "active",
                TaskLease.expires_at > now,
                TaskLease.task_id.in_(visible_task_ids),
            )
            .group_by(TaskLease.agent_id)
        ).all():
            if aid in lease_counts:
                lease_counts[aid] = count

    items: List[schemas_leases.WorkerAvailabilityItemOut] = []
    for agent in sorted(agents, key=lambda a: (a.name.lower(), a.id)):
        liveness = effective_agent_status(agent, now)
        in_progress_tasks = tasks_by_agent.get(agent.id, [])
        active_leases_count = lease_counts.get(agent.id, 0)
        if liveness == "disabled":
            availability = "disabled"
        elif liveness in ("offline", "never_connected"):
            availability = "offline"
        elif in_progress_tasks or active_leases_count > 0:
            availability = "busy"
        else:
            availability = "free"

        last_seen = agent.last_seen_at
        age_seconds = max(0, int((now - last_seen).total_seconds())) if last_seen is not None else None
        items.append(
            schemas_leases.WorkerAvailabilityItemOut(
                agent_id=agent.id,
                agent_name=agent.name,
                role=agent.role,
                status=liveness,
                availability=availability,
                in_progress_tasks=[
                    schemas_leases.WorkerTaskRefOut(id=t.id, title=t.title, status=t.status)
                    for t in in_progress_tasks
                ],
                queued_tasks_count=queued_counts.get(agent.id, 0),
                active_leases_count=active_leases_count,
                last_seen_at=last_seen,
                last_heartbeat_age_seconds=age_seconds,
            )
        )

    return schemas_leases.WorkerAvailabilityListOut(items=items, total=len(items))
