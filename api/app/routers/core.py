"""Mission Control core routes: overview, projects, agents, tasks, chat,
approvals, audit, usage and settings. All routes require a bearer token.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session

from .. import events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db, get_principal, require_admin, require_scope
from ..models import utcnow
from ..redaction import filter_sensitive_data
from ..security import hash_token, new_agent_token, token_last_four
from ..serializers import (
    effective_agent_status,
    serialize_agent,
    serialize_approval,
    serialize_audit,
    serialize_message,
    serialize_project,
    serialize_settings,
    serialize_task,
    serialize_token,
    serialize_usage_event,
)

router = APIRouter(prefix="/api/mc", tags=["mission-control"])

OPEN_TASK_STATUSES = ("queued", "in_progress", "blocked")


# ---------------------------------------------------------------------------
# helpers


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "project"


def _unique_slug(db: Session, base: str, exclude_id: Optional[str] = None) -> str:
    base = _slugify(base)
    candidate = base
    suffix = 2
    while True:
        stmt = select(models.Project).where(models.Project.slug == candidate)
        if exclude_id:
            stmt = stmt.where(models.Project.id != exclude_id)
        existing = db.scalar(stmt)
        if existing is None:
            return candidate
        candidate = f"{base}-{suffix}"
        suffix += 1


def _get_project_or_404(db: Session, project_id: str) -> models.Project:
    project = db.get(models.Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def _get_agent_or_404(db: Session, agent_id: str) -> models.Agent:
    agent = db.get(models.Agent, agent_id)
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    return agent


def _get_task_or_404(db: Session, task_id: str) -> models.Task:
    task = db.get(models.Task, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    return task


def _get_approval_or_404(db: Session, approval_id: str) -> models.Approval:
    approval = db.get(models.Approval, approval_id)
    if approval is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found")
    return approval


def _get_settings_row(db: Session) -> models.InstanceSettings:
    row = db.get(models.InstanceSettings, 1)
    if row is None:
        row = models.InstanceSettings(id=1, instance_name="Mission Control", features={})
        db.add(row)
        db.flush()
    return row


def _audit_actor(principal: Principal) -> Dict[str, Any]:
    return {"actor_type": principal.kind, "actor_id": principal.id}


# ---------------------------------------------------------------------------
# overview


@router.get("/overview", response_model=schemas.OverviewOut)
def get_overview(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.OverviewOut:
    require_scope(principal, "tasks:read")
    projects = (
        db.scalar(select(func.count()).select_from(models.Project).where(services.project_visibility(principal))) or 0
    )
    agents = db.scalar(select(func.count()).select_from(models.Agent).where(services.agent_visibility(principal))) or 0
    tasks_open = (
        db.scalar(
            select(func.count())
            .select_from(models.Task)
            .where(models.Task.status.in_(OPEN_TASK_STATUSES), services.task_visibility(principal))
        )
        or 0
    )
    approvals_pending = (
        db.scalar(
            select(func.count())
            .select_from(models.Approval)
            .where(models.Approval.status == "pending", services.approval_visibility(principal))
        )
        or 0
    )
    # There is no per-user read state in v0.1; messages authored by agents or
    # the system count as unread for the dashboard.
    unread_messages = (
        db.scalar(
            select(func.count())
            .select_from(models.Message)
            .where(models.Message.sender_type != "user", services.message_visibility(principal))
        )
        or 0
    )
    recent = []
    if principal.kind == "user":
        recent = db.scalars(
            select(models.AuditEvent).order_by(models.AuditEvent.created_at.desc()).limit(10)
        ).all()
    return schemas.OverviewOut(
        projects=projects,
        agents=agents,
        tasks_open=tasks_open,
        approvals_pending=approvals_pending,
        unread_messages=unread_messages,
        recent_audit=[schemas.AuditOut(**serialize_audit(event)) for event in recent],
    )


# ---------------------------------------------------------------------------
# admin export


@router.get("/export")
def export_panel(
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    projects = db.scalars(select(models.Project).order_by(models.Project.created_at, models.Project.id)).all()
    agents = db.scalars(select(models.Agent).order_by(models.Agent.created_at, models.Agent.id)).all()
    tasks = db.scalars(select(models.Task).order_by(models.Task.created_at, models.Task.id)).all()
    messages = db.scalars(select(models.Message).order_by(models.Message.created_at, models.Message.id)).all()
    approvals = db.scalars(select(models.Approval).order_by(models.Approval.created_at, models.Approval.id)).all()
    audit_events = db.scalars(select(models.AuditEvent).order_by(models.AuditEvent.created_at, models.AuditEvent.id)).all()
    usage_events = db.scalars(select(models.UsageEvent).order_by(models.UsageEvent.created_at, models.UsageEvent.id)).all()
    settings_row = _get_settings_row(db)
    settings_data = serialize_settings(settings_row)
    settings_data["features"] = filter_sensitive_data(settings_data.get("features") or {})

    # Build the payload before recording this export, so an export never
    # recursively includes its own audit event.
    payload = {
        "format": "flightplan-oss-mission-control-export",
        "version": 1,
        "exported_at": utcnow().isoformat(),
        "projects": [schemas.ProjectOut(**serialize_project(row)).model_dump(mode="json") for row in projects],
        "agents": [schemas.AgentOut(**serialize_agent(row)).model_dump(mode="json") for row in agents],
        "tasks": [schemas.TaskOut(**serialize_task(row)).model_dump(mode="json") for row in tasks],
        "messages": [schemas.MessageOut(**serialize_message(row)).model_dump(mode="json") for row in messages],
        "approvals": [schemas.ApprovalOut(**serialize_approval(row)).model_dump(mode="json") for row in approvals],
        "audit_events": [schemas.AuditOut(**serialize_audit(row)).model_dump(mode="json") for row in audit_events],
        "usage_events": [
            schemas.UsageEventOut(**serialize_usage_event(row)).model_dump(mode="json") for row in usage_events
        ],
        "settings": schemas.SettingsOut(**settings_data).model_dump(mode="json"),
    }
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="export.created",
        target_type="export",
        target_id="instance",
        summary="Mission Control data exported",
    )
    db.commit()
    return payload


# ---------------------------------------------------------------------------
# panel notifications


def _notification(
    identifier: str,
    kind: str,
    severity: str,
    title: str,
    body: str,
    href: str,
    created_at: datetime,
) -> Dict[str, Any]:
    return {
        "id": identifier,
        "kind": kind,
        "severity": severity,
        "title": title,
        "body": body,
        "href": href,
        "created_at": created_at.astimezone(timezone.utc).isoformat(),
    }


@router.get("/notifications")
def list_notifications(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = []
    approvals = db.scalars(select(models.Approval).where(models.Approval.status == "pending")).all()
    for approval in approvals:
        items.append(
            _notification(
                f"approval:{approval.id}",
                "approval",
                "warning",
                f"Approval required: {approval.title}",
                "A pending approval needs a human decision.",
                "/approvals",
                approval.created_at,
            )
        )

    assigned = db.execute(
        select(models.Agent, func.count(models.Task.id))
        .join(models.Task, models.Task.assignee_agent_id == models.Agent.id)
        .where(models.Task.status.in_(OPEN_TASK_STATUSES))
        .group_by(models.Agent.id)
    ).all()
    for agent, open_count in assigned:
        agent_status = effective_agent_status(agent)
        if agent_status not in {"offline", "disabled", "stale", "never_connected"}:
            continue
        severity = "critical" if agent_status in {"offline", "disabled"} else "warning"
        items.append(
            _notification(
                f"agent_offline:{agent.id}",
                "agent_offline",
                severity,
                f"{agent.name} is {agent_status.replace('_', ' ')}",
                f"{open_count} open task{'s' if open_count != 1 else ''} assigned to this agent.",
                f"/agents/{agent.id}",
                agent.last_seen_at or agent.created_at,
            )
        )

    stale_before = utcnow() - timedelta(hours=24)
    stale_tasks = db.scalars(
        select(models.Task).where(
            models.Task.status == "in_progress",
            models.Task.updated_at < stale_before,
        )
    ).all()
    for task in stale_tasks:
        items.append(
            _notification(
                f"task_stale:{task.id}",
                "task_stale",
                "warning",
                f"Task may be stale: {task.title}",
                "This in-progress task has not been updated for 24 hours.",
                f"/projects/{task.project_id}",
                task.updated_at,
            )
        )

    items.sort(key=lambda item: (item["created_at"], item["id"]), reverse=True)
    return {"items": items[:100], "total": len(items)}


# ---------------------------------------------------------------------------
# panel search


def _like_pattern(query: str) -> str:
    """Build an escaped, case-insensitive substring LIKE pattern."""
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped.lower()}%"


@router.get("/search")
def search_panel(
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=12, ge=1, le=50),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    query = (q or "").strip()
    if not query:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="q must not be empty")
    if len(query) > 120:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="q must be at most 120 characters",
        )
    pattern = _like_pattern(query)

    project_match = or_(
        func.lower(models.Project.name).like(pattern, escape="\\"),
        func.lower(models.Project.slug).like(pattern, escape="\\"),
        func.lower(models.Project.description).like(pattern, escape="\\"),
    )
    task_match = or_(
        func.lower(models.Task.title).like(pattern, escape="\\"),
        func.lower(models.Task.description).like(pattern, escape="\\"),
    )
    agent_match = or_(
        func.lower(models.Agent.name).like(pattern, escape="\\"),
        func.lower(models.Agent.role).like(pattern, escape="\\"),
        func.lower(models.Agent.description).like(pattern, escape="\\"),
    )
    message_match = func.lower(models.Message.body).like(pattern, escape="\\")

    projects = db.scalars(
        select(models.Project)
        .where(project_match)
        .order_by(models.Project.created_at.desc(), models.Project.id)
        .limit(limit)
    ).all()
    tasks = db.scalars(
        select(models.Task)
        .where(task_match)
        .order_by(models.Task.created_at.desc(), models.Task.id)
        .limit(limit)
    ).all()
    agents = db.scalars(
        select(models.Agent)
        .where(agent_match)
        .order_by(models.Agent.created_at.desc(), models.Agent.id)
        .limit(limit)
    ).all()
    messages = db.scalars(
        select(models.Message)
        .where(message_match)
        .order_by(models.Message.created_at.desc(), models.Message.id)
        .limit(limit)
    ).all()
    return {
        "query": query,
        "projects": [schemas.ProjectOut(**serialize_project(row)).model_dump(mode="json") for row in projects],
        "tasks": [schemas.TaskOut(**serialize_task(row)).model_dump(mode="json") for row in tasks],
        "agents": [schemas.AgentOut(**serialize_agent(row)).model_dump(mode="json") for row in agents],
        "messages": [schemas.MessageOut(**serialize_message(row)).model_dump(mode="json") for row in messages],
    }


# ---------------------------------------------------------------------------
# projects


@router.get("/projects", response_model=schemas.ProjectList)
def list_projects(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.ProjectList:
    require_scope(principal, "tasks:read")
    visibility = services.project_visibility(principal)
    total = db.scalar(select(func.count()).select_from(models.Project).where(visibility)) or 0
    projects = db.scalars(
        select(models.Project)
        .where(visibility)
        .order_by(models.Project.created_at.desc(), models.Project.id)
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.ProjectList(
        items=[schemas.ProjectOut(**serialize_project(project)) for project in projects],
        total=total,
    )


@router.post("/projects", response_model=schemas.ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: schemas.ProjectCreate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.ProjectOut:
    agents = services.resolve_agents(db, payload.agent_ids)
    if payload.slug is not None:
        slug = _slugify(payload.slug)
        if not payload.slug.strip() or slug == "project" and not re.search(r"[a-z0-9]", payload.slug.lower()):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Invalid slug")
        if db.scalar(select(models.Project).where(models.Project.slug == slug)) is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Project slug already in use")
    else:
        slug = _unique_slug(db, payload.name)

    project = models.Project(
        name=payload.name,
        slug=slug,
        description=payload.description or "",
        status=payload.status,
        require_review=payload.require_review,
        auto_dispatch=payload.auto_dispatch,
    )
    project.agents = agents
    db.add(project)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="project.created",
        target_type="project",
        target_id=project.id,
        summary=f"Project '{project.name}' created",
    )
    db.commit()
    db.refresh(project)
    return schemas.ProjectOut(**serialize_project(project))


@router.get("/projects/{project_id}", response_model=schemas.ProjectOut)
def get_project(
    project_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.ProjectOut:
    require_scope(principal, "tasks:read")
    project = services.get_project_for_principal(db, principal, project_id)
    return schemas.ProjectOut(**serialize_project(project))


@router.patch("/projects/{project_id}", response_model=schemas.ProjectOut)
def update_project(
    project_id: str,
    payload: schemas.ProjectUpdate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.ProjectOut:
    project = _get_project_or_404(db, project_id)
    data = payload.model_dump(exclude_unset=True)

    if "name" in data:
        if data["name"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="name must not be empty")
        project.name = data["name"]
    if "description" in data:
        project.description = data["description"] or ""
    if "status" in data:
        if data["status"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="status must not be empty")
        project.status = data["status"]
    if "require_review" in data and data["require_review"] is not None:
        project.require_review = bool(data["require_review"])
    if "auto_dispatch" in data and data["auto_dispatch"] is not None:
        project.auto_dispatch = bool(data["auto_dispatch"])
    if "slug" in data and data["slug"] is not None:
        slug = _slugify(data["slug"])
        conflict = db.scalar(
            select(models.Project).where(models.Project.slug == slug, models.Project.id != project.id)
        )
        if conflict is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Project slug already in use")
        project.slug = slug
    if "agent_ids" in data and data["agent_ids"] is not None:
        project.agents = services.resolve_agents(db, data["agent_ids"])

    project.updated_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="project.updated",
        target_type="project",
        target_id=project.id,
        summary=f"Project '{project.name}' updated",
        metadata={"fields": sorted(data.keys())},
    )
    db.commit()
    db.refresh(project)
    return schemas.ProjectOut(**serialize_project(project))


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    project = _get_project_or_404(db, project_id)
    task_ids = list(db.scalars(select(models.Task.id).where(models.Task.project_id == project.id)).all())

    approval_conditions = [models.Approval.project_id == project.id]
    if task_ids:
        approval_conditions.append(models.Approval.task_id.in_(task_ids))
    db.execute(
        update(models.Approval)
        .where(or_(*approval_conditions))
        .values(project_id=None, task_id=None)
    )

    message_conditions = [models.Message.project_id == project.id]
    if task_ids:
        message_conditions.append(models.Message.task_id.in_(task_ids))
    db.execute(delete(models.Message).where(or_(*message_conditions)))
    db.execute(
        update(models.Directive)
        .where(models.Directive.project_id == project.id)
        .values(project_id=None)
    )
    if task_ids:
        db.execute(delete(models.Task).where(models.Task.id.in_(task_ids)))

    # Remove local artifact blobs for artifacts in this project before DB cascades remove rows
    artifact_paths: list = []
    try:
        from app.models_artifacts import Artifact
        from .artifacts import _storage_dir

        storage_dir = _storage_dir().resolve()
        for (key,) in db.execute(select(Artifact.storage_key).where(Artifact.project_id == project.id)).all():
            candidate = (storage_dir / str(key)).resolve()
            if candidate.parent == storage_dir:
                artifact_paths.append(candidate)
    except Exception:
        artifact_paths = []

    name = project.name
    project.agents = []
    db.flush()
    db.delete(project)
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="project.deleted",
        target_type="project",
        target_id=project_id,
        summary=f"Project '{name}' deleted",
    )
    db.commit()
    for blob_path in artifact_paths:
        try:
            blob_path.unlink(missing_ok=True)
        except OSError:
            pass
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# agents and agent tokens


def _visible_agent_out(db: Session, principal: Principal, agent: models.Agent) -> schemas.AgentOut:
    allowed = services.agent_project_ids(db, principal.id) if principal.kind == "agent" else None
    return schemas.AgentOut(**serialize_agent(agent, allowed_project_ids=allowed))


@router.get("/agents", response_model=schemas.AgentList)
def list_agents(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.AgentList:
    require_scope(principal, "tasks:read")
    visibility = services.agent_visibility(principal)
    total = db.scalar(select(func.count()).select_from(models.Agent).where(visibility)) or 0
    agents = db.scalars(
        select(models.Agent).where(visibility).order_by(models.Agent.created_at.desc(), models.Agent.id).offset(offset).limit(limit)
    ).all()
    return schemas.AgentList(
        items=[_visible_agent_out(db, principal, agent) for agent in agents],
        total=total,
    )


@router.post("/agents", response_model=schemas.AgentOut, status_code=status.HTTP_201_CREATED)
def create_agent(
    payload: schemas.AgentCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.AgentOut:
    projects = services.resolve_projects(db, payload.project_ids)
    agent = models.Agent(
        name=payload.name,
        role=payload.role,
        description=payload.description,
        status=payload.status,
        model_provider=payload.model_provider,
        model_id=payload.model_id,
        scopes=list(payload.scopes or []),
    )
    agent.projects = projects
    db.add(agent)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent.created",
        target_type="agent",
        target_id=agent.id,
        summary=f"Agent '{agent.name}' created",
        metadata={"project_ids": [project.id for project in projects]},
    )
    db.commit()
    db.refresh(agent)
    return schemas.AgentOut(**serialize_agent(agent))


@router.get("/agents/me", response_model=schemas.AgentOut)
def get_current_agent_identity(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.AgentOut:
    if principal.kind != "agent" or not principal.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Agent token required")
    require_scope(principal, "tasks:read")
    agent = services.get_agent_for_principal(db, principal, principal.id)
    return _visible_agent_out(db, principal, agent)


@router.get("/agents/{agent_id}", response_model=schemas.AgentOut)
def get_agent(
    agent_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.AgentOut:
    require_scope(principal, "tasks:read")
    agent = services.get_agent_for_principal(db, principal, agent_id)
    return _visible_agent_out(db, principal, agent)


@router.post("/agents/{agent_id}/heartbeat", response_model=schemas.AgentOut)
def heartbeat_agent(
    agent_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.AgentOut:
    agent = _get_agent_or_404(db, agent_id)
    if principal.kind == "agent" and principal.id != agent.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Agents may only heartbeat for themselves")
    agent.last_seen_at = utcnow()
    if agent.status != "disabled":
        agent.status = "online"
    db.commit()
    db.refresh(agent)
    return _visible_agent_out(db, principal, agent)


@router.patch("/agents/{agent_id}", response_model=schemas.AgentOut)
def update_agent(
    agent_id: str,
    payload: schemas.AgentUpdate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.AgentOut:
    agent = _get_agent_or_404(db, agent_id)
    data = payload.model_dump(exclude_unset=True)

    if "name" in data:
        if data["name"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="name must not be empty")
        agent.name = data["name"]
    if "status" in data:
        if data["status"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="status must not be empty")
        agent.status = data["status"]
    for field in ("role", "description", "model_provider", "model_id"):
        if field in data:
            setattr(agent, field, data[field])
    if "scopes" in data and data["scopes"] is not None:
        agent.scopes = list(data["scopes"])
    if "project_ids" in data and data["project_ids"] is not None:
        agent.projects = services.resolve_projects(db, data["project_ids"])

    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent.updated",
        target_type="agent",
        target_id=agent.id,
        summary=f"Agent '{agent.name}' updated",
        metadata={"fields": sorted(data.keys())},
    )
    db.commit()
    db.refresh(agent)
    return schemas.AgentOut(**serialize_agent(agent))


@router.delete("/agents/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_agent(
    agent_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    agent = _get_agent_or_404(db, agent_id)
    name = agent.name
    db.execute(update(models.Task).where(models.Task.assignee_agent_id == agent.id).values(assignee_agent_id=None))
    db.execute(update(models.Message).where(models.Message.agent_id == agent.id).values(agent_id=None))
    db.execute(update(models.UsageEvent).where(models.UsageEvent.agent_id == agent.id).values(agent_id=None))
    db.execute(delete(models.Directive).where(models.Directive.agent_id == agent.id))
    agent.projects = []
    # Tokens are removed via the relationship cascade.
    db.flush()
    db.delete(agent)
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent.deleted",
        target_type="agent",
        target_id=agent_id,
        summary=f"Agent '{name}' deleted",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/agents/{agent_id}/tokens", response_model=schemas.TokenList)
def list_agent_tokens(
    agent_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.TokenList:
    agent = _get_agent_or_404(db, agent_id)
    tokens = sorted(agent.tokens, key=lambda token: (token.created_at, token.id), reverse=True)
    return schemas.TokenList(
        items=[schemas.TokenOut(**serialize_token(token)) for token in tokens],
        total=len(tokens),
    )


@router.post(
    "/agents/{agent_id}/tokens",
    response_model=schemas.TokenCreated,
    status_code=status.HTTP_201_CREATED,
)
def issue_agent_token(
    agent_id: str,
    payload: Optional[schemas.TokenCreateRequest] = None,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.TokenCreated:
    agent = _get_agent_or_404(db, agent_id)
    payload = payload or schemas.TokenCreateRequest()
    raw_token = new_agent_token()
    last_four = token_last_four(raw_token)
    scopes = payload.scopes if payload.scopes is not None else list(agent.scopes or [])
    token = models.AgentToken(
        agent_id=agent.id,
        label=(payload.label or "").strip(),
        token_hash=hash_token(raw_token),
        token_last_four=last_four,
        scopes=list(scopes or []),
    )
    db.add(token)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent_token.issued",
        target_type="agent_token",
        target_id=token.id,
        summary=f"Token ending {last_four} issued for agent '{agent.name}'",
        metadata={"agent_id": agent.id, "token_last_four": last_four},
    )
    db.commit()
    db.refresh(token)
    db.expire(agent, ["tokens"])
    return schemas.TokenCreated(token=raw_token, **serialize_token(token))


@router.post(
    "/agents/{agent_id}/tokens/{token_id}/rotate",
    response_model=schemas.TokenCreated,
)
def rotate_agent_token(
    agent_id: str,
    token_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.TokenCreated:
    agent = _get_agent_or_404(db, agent_id)
    token = db.scalar(
        select(models.AgentToken).where(
            models.AgentToken.id == token_id, models.AgentToken.agent_id == agent.id
        )
    )
    if token is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")

    raw_token = new_agent_token()
    last_four = token_last_four(raw_token)
    token.token_hash = hash_token(raw_token)
    token.token_last_four = last_four
    token.last_used_at = None
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent_token.rotated",
        target_type="agent_token",
        target_id=token.id,
        summary=f"Token ending {last_four} rotated for agent '{agent.name}'",
        metadata={"agent_id": agent.id, "token_last_four": last_four},
    )
    db.commit()
    db.refresh(token)
    db.expire(agent, ["tokens"])
    return schemas.TokenCreated(token=raw_token, **serialize_token(token))


@router.delete("/agents/{agent_id}/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_agent_token(
    agent_id: str,
    token_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    agent = _get_agent_or_404(db, agent_id)
    token = db.scalar(
        select(models.AgentToken).where(
            models.AgentToken.id == token_id, models.AgentToken.agent_id == agent.id
        )
    )
    if token is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")

    last_four = token.token_last_four
    db.delete(token)
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="agent_token.revoked",
        target_type="agent_token",
        target_id=token_id,
        summary=f"Token ending {last_four} revoked for agent '{agent.name}'",
        metadata={"agent_id": agent.id, "token_last_four": last_four},
    )
    db.commit()
    db.expire(agent, ["tokens"])
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# tasks


@router.get("/tasks", response_model=schemas.TaskList)
def list_tasks(
    project_id: Optional[str] = None,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    assignee_agent_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.TaskList:
    require_scope(principal, "tasks:read")
    conditions = [services.task_visibility(principal)]
    if project_id:
        conditions.append(models.Task.project_id == project_id)
    if status_filter:
        conditions.append(models.Task.status == status_filter)
    if assignee_agent_id:
        conditions.append(models.Task.assignee_agent_id == assignee_agent_id)

    count_stmt = select(func.count()).select_from(models.Task)
    list_stmt = select(models.Task)
    if conditions:
        count_stmt = count_stmt.where(*conditions)
        list_stmt = list_stmt.where(*conditions)
    total = db.scalar(count_stmt) or 0
    tasks = db.scalars(
        list_stmt.order_by(models.Task.created_at.desc(), models.Task.id).offset(offset).limit(limit)
    ).all()
    return schemas.TaskList(
        items=[schemas.TaskOut(**serialize_task(task)) for task in tasks],
        total=total,
    )


@router.post("/tasks", response_model=schemas.TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(
    payload: schemas.TaskCreate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.TaskOut:
    principal = Principal(kind="user", id=user.id, display_name=user.name or user.email, role=user.role, user=user)
    task = services.create_task_record(
        db,
        principal,
        project_id=payload.project_id,
        title=payload.title,
        description=payload.description,
        status_value=payload.status,
        assignee_agent_id=payload.assignee_agent_id,
        result=payload.result,
    )
    task.priority = payload.priority
    task.schedule_id = payload.schedule_id
    db.commit()
    db.refresh(task)
    events.emit_task_updated(task)
    return schemas.TaskOut(**serialize_task(task))


@router.get("/tasks/{task_id}", response_model=schemas.TaskOut)
def get_task(
    task_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.TaskOut:
    require_scope(principal, "tasks:read")
    task = services.get_task_for_principal(db, principal, task_id)
    return schemas.TaskOut(**serialize_task(task))


@router.patch("/tasks/{task_id}", response_model=schemas.TaskOut)
def update_task(
    task_id: str,
    payload: schemas.TaskUpdate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.TaskOut:
    data = payload.model_dump(exclude_unset=True)
    task = services.update_task_record(db, principal, task_id=task_id, data=data)
    from ..services_task_hooks import notify_task_status_changed

    notify_task_status_changed(db, task)
    db.commit()
    db.refresh(task)
    events.emit_task_updated(task)
    return schemas.TaskOut(**serialize_task(task))


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    task = _get_task_or_404(db, task_id)
    if task.status not in ("done", "completed", "cancelled", "failed"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cancel open tasks before deleting them.")
    db.execute(update(models.Approval).where(models.Approval.task_id == task.id).values(task_id=None))
    db.execute(delete(models.Message).where(models.Message.task_id == task.id))
    title = task.title
    db.delete(task)
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="task.deleted",
        target_type="task",
        target_id=task_id,
        summary=f"Task '{title}' deleted",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# task comments and chat messages


@router.get("/tasks/{task_id}/messages", response_model=schemas.MessageList)
def list_task_messages(
    task_id: str,
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.MessageList:
    require_scope(principal, "messages:read")
    services.get_task_for_principal(db, principal, task_id)
    visibility = and_(models.Message.task_id == task_id, services.message_visibility(principal))
    total = db.scalar(select(func.count()).select_from(models.Message).where(visibility)) or 0
    messages = db.scalars(
        select(models.Message)
        .where(visibility)
        .order_by(models.Message.created_at.asc(), models.Message.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.MessageList(
        items=[schemas.MessageOut(**serialize_message(message)) for message in messages],
        total=total,
    )


@router.post(
    "/tasks/{task_id}/messages",
    response_model=schemas.MessageOut,
    status_code=status.HTTP_201_CREATED,
)
def create_task_message(
    task_id: str,
    payload: schemas.MessageCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.MessageOut:
    message = services.create_message_record(
        db,
        principal,
        body=payload.body,
        project_id=payload.project_id,
        task_id=task_id,
        agent_id=payload.agent_id,
    )
    db.commit()
    db.refresh(message)
    events.emit_message_created(message)
    return schemas.MessageOut(**serialize_message(message))


def _parse_after(db: Session, raw_after: str) -> datetime:
    reference = db.get(models.Message, raw_after)
    if reference is not None:
        return reference.created_at
    candidate = raw_after.strip()
    if candidate.endswith("Z"):
        candidate = candidate[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid 'after' parameter; expected a message id or ISO-8601 timestamp",
        )
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


@router.get("/messages", response_model=schemas.MessageList)
def list_messages(
    project_id: Optional[str] = None,
    agent_id: Optional[str] = None,
    task_id: Optional[str] = None,
    after: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.MessageList:
    require_scope(principal, "messages:read")
    conditions = [services.message_visibility(principal)]
    if project_id:
        conditions.append(models.Message.project_id == project_id)
    if task_id:
        conditions.append(models.Message.task_id == task_id)
    if agent_id:
        conditions.append(
            or_(
                models.Message.agent_id == agent_id,
                (models.Message.sender_type == "agent") & (models.Message.sender_id == agent_id),
            )
        )
    if after:
        reference_time = _parse_after(db, after)
        conditions.append(models.Message.created_at > reference_time)

    count_stmt = select(func.count()).select_from(models.Message)
    list_stmt = select(models.Message)
    if conditions:
        count_stmt = count_stmt.where(*conditions)
        list_stmt = list_stmt.where(*conditions)
    total = db.scalar(count_stmt) or 0
    messages = db.scalars(
        list_stmt.order_by(models.Message.created_at.asc(), models.Message.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.MessageList(
        items=[schemas.MessageOut(**serialize_message(message)) for message in messages],
        total=total,
    )


@router.get("/messages/{message_id}", response_model=schemas.MessageOut)
def get_message(
    message_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.MessageOut:
    require_scope(principal, "messages:read")
    message = services.get_message_for_principal(db, principal, message_id)
    return schemas.MessageOut(**serialize_message(message))


@router.post("/messages", response_model=schemas.MessageOut, status_code=status.HTTP_201_CREATED)
def create_message(
    payload: schemas.MessageCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.MessageOut:
    message = services.create_message_record(
        db,
        principal,
        body=payload.body,
        project_id=payload.project_id,
        task_id=payload.task_id,
        agent_id=payload.agent_id,
    )
    db.commit()
    db.refresh(message)
    events.emit_message_created(message)
    return schemas.MessageOut(**serialize_message(message))


# ---------------------------------------------------------------------------
# approvals


@router.get("/approvals", response_model=schemas.ApprovalList)
def list_approvals(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    project_id: Optional[str] = None,
    task_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.ApprovalList:
    require_scope(principal, "tasks:read")
    conditions = [services.approval_visibility(principal)]
    if status_filter:
        conditions.append(models.Approval.status == status_filter)
    if project_id:
        conditions.append(models.Approval.project_id == project_id)
    if task_id:
        conditions.append(models.Approval.task_id == task_id)

    count_stmt = select(func.count()).select_from(models.Approval)
    list_stmt = select(models.Approval)
    if conditions:
        count_stmt = count_stmt.where(*conditions)
        list_stmt = list_stmt.where(*conditions)
    total = db.scalar(count_stmt) or 0
    approvals = db.scalars(
        list_stmt.order_by(models.Approval.created_at.desc(), models.Approval.id)
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.ApprovalList(
        items=[schemas.ApprovalOut(**serialize_approval(approval)) for approval in approvals],
        total=total,
    )


@router.post("/approvals", response_model=schemas.ApprovalOut, status_code=status.HTTP_201_CREATED)
def create_approval(
    payload: schemas.ApprovalCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.ApprovalOut:
    approval = services.create_approval_record(
        db,
        principal,
        title=payload.title,
        description=payload.description,
        project_id=payload.project_id,
        task_id=payload.task_id,
        requested_by=payload.requested_by,
    )
    db.commit()
    db.refresh(approval)
    return schemas.ApprovalOut(**serialize_approval(approval))


@router.get("/approvals/{approval_id}", response_model=schemas.ApprovalOut)
def get_approval(
    approval_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.ApprovalOut:
    require_scope(principal, "tasks:read")
    approval = services.get_approval_for_principal(db, principal, approval_id)
    return schemas.ApprovalOut(**serialize_approval(approval))


@router.post("/approvals/{approval_id}/decide", response_model=schemas.ApprovalOut)
def decide_approval(
    approval_id: str,
    payload: schemas.ApprovalDecide,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.ApprovalOut:
    approval = _get_approval_or_404(db, approval_id)
    if approval.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Approval has already been {approval.status}",
        )

    approval.status = "approved" if payload.decision == "approve" else "rejected"
    approval.decided_by = user.name or user.email
    approval.decided_at = utcnow()
    approval.decision_note = payload.note
    action = "approval.approved" if payload.decision == "approve" else "approval.rejected"
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action=action,
        target_type="approval",
        target_id=approval.id,
        summary=f"Approval '{approval.title}' {approval.status}",
        metadata={"decision": payload.decision},
    )
    db.commit()
    db.refresh(approval)
    return schemas.ApprovalOut(**serialize_approval(approval))


# ---------------------------------------------------------------------------
# audit


@router.get("/audit", response_model=schemas.AuditList)
def list_audit(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    action: Optional[str] = None,
    actor: Optional[str] = None,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.AuditList:
    conditions = []
    if action:
        conditions.append(models.AuditEvent.action == action)
    if actor:
        conditions.append(models.AuditEvent.actor_id == actor)

    count_stmt = select(func.count()).select_from(models.AuditEvent)
    list_stmt = select(models.AuditEvent)
    if conditions:
        count_stmt = count_stmt.where(*conditions)
        list_stmt = list_stmt.where(*conditions)
    total = db.scalar(count_stmt) or 0
    events = db.scalars(
        list_stmt.order_by(models.AuditEvent.created_at.desc(), models.AuditEvent.id)
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.AuditList(
        items=[schemas.AuditOut(**serialize_audit(event)) for event in events],
        total=total,
    )


# ---------------------------------------------------------------------------
# usage


def _period_since(period: str) -> Optional[datetime]:
    now = utcnow()
    mapping = {
        "24h": timedelta(hours=24),
        "7d": timedelta(days=7),
        "30d": timedelta(days=30),
        "90d": timedelta(days=90),
    }
    if period == "all":
        return None
    if period in mapping:
        return now - mapping[period]
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Invalid period; expected one of: all, 24h, 7d, 30d, 90d",
    )


@router.get("/usage/summary", response_model=schemas.UsageSummary)
def usage_summary(
    period: str = Query(default="all"),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.UsageSummary:
    since = _period_since(period)
    conditions = []
    if since is not None:
        conditions.append(models.UsageEvent.created_at >= since)

    totals_stmt = select(
        func.coalesce(func.sum(models.UsageEvent.requests), 0),
        func.coalesce(func.sum(models.UsageEvent.tokens_in), 0),
        func.coalesce(func.sum(models.UsageEvent.tokens_out), 0),
        func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
    ).select_from(models.UsageEvent)
    if conditions:
        totals_stmt = totals_stmt.where(*conditions)
    requests, tokens_in, tokens_out, cost_usd = db.execute(totals_stmt).one()

    agent_stmt = (
        select(
            models.UsageEvent.agent_id,
            func.coalesce(func.sum(models.UsageEvent.requests), 0),
            func.coalesce(func.sum(models.UsageEvent.tokens_in), 0),
            func.coalesce(func.sum(models.UsageEvent.tokens_out), 0),
            func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
        )
        .where(models.UsageEvent.agent_id.is_not(None))
        .group_by(models.UsageEvent.agent_id)
    )
    if conditions:
        agent_stmt = agent_stmt.where(*conditions)
    by_agent: List[schemas.UsageByAgent] = []
    for agent_id, a_requests, a_in, a_out, a_cost in db.execute(agent_stmt).all():
        agent = db.get(models.Agent, agent_id) if agent_id else None
        by_agent.append(
            schemas.UsageByAgent(
                agent_id=agent_id,
                agent_name=agent.name if agent is not None else None,
                requests=int(a_requests or 0),
                tokens_in=int(a_in or 0),
                tokens_out=int(a_out or 0),
                cost_usd=round(float(a_cost or 0.0), 6),
            )
        )

    model_stmt = select(
        models.UsageEvent.model_provider,
        models.UsageEvent.model_id,
        func.coalesce(func.sum(models.UsageEvent.requests), 0),
        func.coalesce(func.sum(models.UsageEvent.tokens_in), 0),
        func.coalesce(func.sum(models.UsageEvent.tokens_out), 0),
        func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
    ).group_by(models.UsageEvent.model_provider, models.UsageEvent.model_id)
    if conditions:
        model_stmt = model_stmt.where(*conditions)
    by_model: List[schemas.UsageByModel] = []
    for provider, model_id, m_requests, m_in, m_out, m_cost in db.execute(model_stmt).all():
        by_model.append(
            schemas.UsageByModel(
                model_provider=provider,
                model_id=model_id,
                requests=int(m_requests or 0),
                tokens_in=int(m_in or 0),
                tokens_out=int(m_out or 0),
                cost_usd=round(float(m_cost or 0.0), 6),
            )
        )

    return schemas.UsageSummary(
        period=period,
        requests=int(requests or 0),
        tokens_in=int(tokens_in or 0),
        tokens_out=int(tokens_out or 0),
        cost_usd=round(float(cost_usd or 0.0), 6),
        by_agent=by_agent,
        by_model=by_model,
    )


@router.post("/usage/events", response_model=schemas.UsageEventOut, status_code=status.HTTP_201_CREATED)
def create_usage_event(
    payload: schemas.UsageEventCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.UsageEventOut:
    require_scope(principal, "tasks:write")
    agent_id = payload.agent_id
    if principal.kind == "agent":
        if payload.agent_id is not None and payload.agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only report usage for themselves",
            )
        agent_id = principal.id
        if not payload.project_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agent usage requires an accessible project",
            )
    elif agent_id:
        _get_agent_or_404(db, agent_id)
    if payload.project_id:
        if principal.kind == "agent":
            services.get_project_for_principal(db, principal, payload.project_id)
        else:
            _get_project_or_404(db, payload.project_id)

    event = models.UsageEvent(
        agent_id=agent_id,
        project_id=payload.project_id,
        model_provider=payload.model_provider,
        model_id=payload.model_id,
        requests=payload.requests,
        tokens_in=payload.tokens_in,
        tokens_out=payload.tokens_out,
        cost_usd=payload.cost_usd,
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    return schemas.UsageEventOut(**serialize_usage_event(event))


# ---------------------------------------------------------------------------
# settings


@router.get("/settings", response_model=schemas.SettingsOut)
def get_settings(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> schemas.SettingsOut:
    row = _get_settings_row(db)
    db.commit()
    settings_data = serialize_settings(row)
    if user.role != "admin":
        settings_data["features"] = filter_sensitive_data(settings_data.get("features") or {})
    return schemas.SettingsOut(**settings_data)


@router.patch("/settings", response_model=schemas.SettingsOut)
def patch_settings(
    payload: schemas.SettingsPatch,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.SettingsOut:
    row = _get_settings_row(db)
    data = payload.model_dump(exclude_unset=True)

    if "instance_name" in data:
        if data["instance_name"] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="instance_name must not be empty"
            )
        row.instance_name = data["instance_name"]
    for field in ("default_model_provider", "default_model_id", "timezone"):
        if field in data:
            setattr(row, field, data[field])
    if "features" in data and data["features"] is not None:
        merged = dict(row.features or {})
        merged.update(data["features"])
        row.features = merged

    row.updated_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="settings.updated",
        target_type="settings",
        target_id="instance",
        summary="Instance settings updated",
        metadata={"fields": sorted(data.keys())},
    )
    db.commit()
    db.refresh(row)
    return schemas.SettingsOut(**serialize_settings(row))
