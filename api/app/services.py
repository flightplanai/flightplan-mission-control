"""Shared mutation helpers used by both REST routes and MCP tools."""

from __future__ import annotations

from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy import or_, select, true
from sqlalchemy.orm import Session

from . import models
from .audit import record_audit
from .deps import Principal, require_scope

TASK_STATUSES = ("queued", "in_progress", "review", "blocked", "done", "failed", "cancelled")
TASK_PRIORITIES = ("low", "normal", "high", "urgent")
AGENT_STATUSES = ("online", "stale", "offline", "never_connected", "disabled")


def _get_project(db: Session, project_id: str) -> models.Project:
    project = db.get(models.Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def _get_agent(db: Session, agent_id: str) -> models.Agent:
    agent = db.get(models.Agent, agent_id)
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    return agent


def _membership_project_ids(agent_id: str):
    return select(models.project_agents.c.project_id).where(models.project_agents.c.agent_id == agent_id)


def agent_project_ids(db: Session, agent_id: str) -> set[str]:
    return set(db.scalars(_membership_project_ids(agent_id)).all())


def project_visibility(principal: Principal):
    if principal.kind == "user":
        return true()
    return models.Project.id.in_(_membership_project_ids(principal.id))


def task_visibility(principal: Principal):
    if principal.kind == "user":
        return true()
    return or_(
        models.Task.assignee_agent_id == principal.id,
        models.Task.project_id.in_(_membership_project_ids(principal.id)),
    )


def agent_visibility(principal: Principal):
    if principal.kind == "user":
        return true()
    shared_agents = select(models.project_agents.c.agent_id).where(
        models.project_agents.c.project_id.in_(_membership_project_ids(principal.id))
    )
    return or_(models.Agent.id == principal.id, models.Agent.id.in_(shared_agents))


def message_visibility(principal: Principal):
    if principal.kind == "user":
        return true()
    visible_tasks = select(models.Task.id).where(task_visibility(principal))
    broadcast = models.Message.agent_id.is_(None) & or_(
        models.Message.project_id.in_(_membership_project_ids(principal.id)),
        models.Message.task_id.in_(visible_tasks),
    )
    direct = or_(
        (models.Message.sender_type == "agent") & (models.Message.sender_id == principal.id),
        models.Message.agent_id == principal.id,
    )
    return or_(direct, broadcast)


def approval_visibility(principal: Principal):
    if principal.kind == "user":
        return true()
    visible_tasks = select(models.Task.id).where(task_visibility(principal))
    return or_(
        models.Approval.project_id.in_(_membership_project_ids(principal.id)),
        models.Approval.task_id.in_(visible_tasks),
    )


def get_project_for_principal(db: Session, principal: Principal, project_id: str) -> models.Project:
    project = db.scalar(
        select(models.Project).where(models.Project.id == project_id, project_visibility(principal))
    )
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def get_agent_for_principal(db: Session, principal: Principal, agent_id: str) -> models.Agent:
    agent = db.scalar(select(models.Agent).where(models.Agent.id == agent_id, agent_visibility(principal)))
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    return agent


def get_task_for_principal(db: Session, principal: Principal, task_id: str) -> models.Task:
    task = db.scalar(select(models.Task).where(models.Task.id == task_id, task_visibility(principal)))
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    return task


def get_message_for_principal(db: Session, principal: Principal, message_id: str) -> models.Message:
    message = db.scalar(
        select(models.Message).where(models.Message.id == message_id, message_visibility(principal))
    )
    if message is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    return message


def get_approval_for_principal(db: Session, principal: Principal, approval_id: str) -> models.Approval:
    approval = db.scalar(
        select(models.Approval).where(models.Approval.id == approval_id, approval_visibility(principal))
    )
    if approval is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found")
    return approval


def _require_project_membership(db: Session, agent_id: str, project_id: str) -> None:
    if project_id not in agent_project_ids(db, agent_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Agent is not a member of this project")


def _is_manager(principal: Principal) -> bool:
    role = (principal.agent.role if principal.agent is not None else "") or ""
    return role.strip().lower() in {"coordinator", "manager"}


def _get_task(db: Session, task_id: str) -> models.Task:
    task = db.get(models.Task, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    return task


def create_task_record(
    db: Session,
    principal: Principal,
    *,
    project_id: str,
    title: str,
    description: str = "",
    status_value: str = "queued",
    assignee_agent_id: Optional[str] = None,
    result: Optional[str] = None,
) -> models.Task:
    if not project_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="project_id is required")
    if not isinstance(title, str) or not title.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="title must not be empty")
    if status_value not in TASK_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid task status; expected one of: {', '.join(TASK_STATUSES)}",
        )
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        if not _is_manager(principal):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only coordinator or manager agents may create or delegate tasks",
            )
        get_project_for_principal(db, principal, project_id)
    else:
        _get_project(db, project_id)
    if assignee_agent_id:
        _get_agent(db, assignee_agent_id)
        if principal.kind == "agent":
            _require_project_membership(db, assignee_agent_id, project_id)

    from .services_guards import run_task_create_guards

    _guard_overrides = run_task_create_guards(db, project_id, assignee_agent_id)
    if _guard_overrides.get("status_value") in TASK_STATUSES:
        status_value = _guard_overrides["status_value"]
    if _guard_overrides.get("priority") in ("low", "normal", "high", "urgent"):
        priority_value = _guard_overrides["priority"]
    else:
        priority_value = None

    task = models.Task(
        project_id=project_id,
        title=title.strip(),
        description=description or "",
        status=status_value,
        assignee_agent_id=assignee_agent_id,
        result=result,
        created_by=principal.id,
    )
    if priority_value is not None:
        task.priority = priority_value
    db.add(task)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="task.created",
        target_type="task",
        target_id=task.id,
        summary=f"Task '{task.title}' created",
        metadata={"project_id": task.project_id},
    )
    return task


def update_task_record(
    db: Session,
    principal: Principal,
    *,
    task_id: str,
    data: dict,
) -> models.Task:
    """Validate and apply a partial task update, recording one audit event."""
    require_scope(principal, "tasks:write")
    task = _get_task(db, task_id)
    manager = principal.kind == "agent" and _is_manager(principal)
    if principal.kind == "agent":
        if manager:
            _require_project_membership(db, principal.id, task.project_id)
        else:
            if task.assignee_agent_id != principal.id:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
            if set(data) - {"status", "result"}:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Worker agents may update only status and result on their assigned tasks",
                )
    if "title" in data:
        title = data["title"]
        if not isinstance(title, str) or not title.strip():
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="title must not be empty")
        task.title = title.strip()
    if "description" in data:
        description = data["description"]
        if description is not None and not isinstance(description, str):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="description must be a string")
        task.description = description or ""
    if "status" in data:
        status_value = data["status"]
        if status_value not in TASK_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Invalid task status; expected one of: {', '.join(TASK_STATUSES)}",
            )
        if (
            status_value == "done"
            and principal.kind == "agent"
            and not manager
        ):
            proj = db.get(models.Project, task.project_id)
            if proj is not None and bool(getattr(proj, "require_review", False)):
                status_value = "review"
        task.status = status_value
    if "priority" in data:
        prio = data["priority"]
        if prio not in TASK_PRIORITIES:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Invalid task priority")
        task.priority = prio
    if "assignee_agent_id" in data:
        assignee_id = data["assignee_agent_id"]
        if assignee_id is not None:
            if not isinstance(assignee_id, str) or not assignee_id.strip():
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="assignee_agent_id must be a non-empty string or null",
                )
            _get_agent(db, assignee_id)
            if principal.kind == "agent":
                _require_project_membership(db, assignee_id, task.project_id)
        task.assignee_agent_id = assignee_id
    if "result" in data:
        result = data["result"]
        if result is not None and not isinstance(result, str):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="result must be a string")
        task.result = result

    task.updated_at = models.utcnow()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="task.updated",
        target_type="task",
        target_id=task.id,
        summary=f"Task '{task.title}' updated",
        metadata={"fields": sorted(data.keys()), "status": task.status},
    )
    from .services_task_hooks import notify_task_status_changed

    notify_task_status_changed(db, task)
    return task


def create_message_record(
    db: Session,
    principal: Principal,
    *,
    body: str,
    project_id: Optional[str] = None,
    task_id: Optional[str] = None,
    agent_id: Optional[str] = None,
) -> models.Message:
    require_scope(principal, "messages:write")
    if not isinstance(body, str) or not body.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="body must not be empty")
    if len(body.strip()) > 4000:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="body must be at most 4000 characters")

    task = None
    if task_id:
        if principal.kind == "agent":
            task = get_task_for_principal(db, principal, task_id)
        else:
            task = _get_task(db, task_id)
        if project_id is None:
            project_id = task.project_id
        elif project_id != task.project_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="project_id does not match the task's project",
            )
    if project_id:
        _get_project(db, project_id)
    if agent_id:
        _get_agent(db, agent_id)

    if principal.kind == "agent":
        if agent_id:
            if agent_id != principal.id and not (
                agent_project_ids(db, principal.id) & agent_project_ids(db, agent_id)
            ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Agents may message only agents sharing a project",
                )
            if project_id:
                _require_project_membership(db, principal.id, project_id)
                _require_project_membership(db, agent_id, project_id)
        elif task is not None:
            if task.assignee_agent_id != principal.id:
                _require_project_membership(db, principal.id, task.project_id)
        elif project_id:
            _require_project_membership(db, principal.id, project_id)
        else:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agent broadcasts require an accessible project or task",
            )
        sender_type = "agent"
        sender_id = principal.id
    else:
        sender_type = "user"
        sender_id = principal.id

    message = models.Message(
        project_id=project_id,
        task_id=task_id,
        agent_id=agent_id,
        sender_type=sender_type,
        sender_id=sender_id,
        body=body.strip(),
    )
    db.add(message)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="message.created",
        target_type="message",
        target_id=message.id,
        summary=f"Message posted ({sender_type})",
        metadata={"project_id": project_id, "task_id": task_id},
    )
    return message


def create_approval_record(
    db: Session,
    principal: Principal,
    *,
    title: str,
    description: str = "",
    project_id: Optional[str] = None,
    task_id: Optional[str] = None,
    requested_by: Optional[str] = None,
) -> models.Approval:
    require_scope(principal, "approvals:request")
    if not isinstance(title, str) or not title.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="title must not be empty")

    task = None
    if task_id:
        task = _get_task(db, task_id)
        if project_id is None:
            project_id = task.project_id
        elif project_id != task.project_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="project_id does not match the task's project",
            )
    if project_id:
        _get_project(db, project_id)
    if principal.kind == "agent":
        if task is not None:
            if task.assignee_agent_id != principal.id:
                _require_project_membership(db, principal.id, task.project_id)
        elif project_id:
            _require_project_membership(db, principal.id, project_id)
        else:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agent approvals require an accessible project or task",
            )

    approval = models.Approval(
        project_id=project_id,
        task_id=task_id,
        title=title.strip(),
        description=description or "",
        # Caller-supplied requested_by is intentionally ignored: identity comes from principal.
        requested_by=(principal.display_name or principal.id)[:200],
        status="pending",
    )
    db.add(approval)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="approval.requested",
        target_type="approval",
        target_id=approval.id,
        summary=f"Approval requested: '{approval.title}'",
        metadata={"project_id": project_id, "task_id": task_id},
    )
    return approval


def resolve_agents(db: Session, agent_ids: Optional[List[str]]) -> List[models.Agent]:
    if not agent_ids:
        return []
    unique_ids = list(dict.fromkeys(agent_ids))
    agents = list(db.scalars(select_agents_by_ids(unique_ids)))
    found = {agent.id: agent for agent in agents}
    missing = [agent_id for agent_id in unique_ids if agent_id not in found]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown agent id(s): {', '.join(missing)}",
        )
    return [found[agent_id] for agent_id in unique_ids]


def resolve_projects(db: Session, project_ids: Optional[List[str]]) -> List[models.Project]:
    if not project_ids:
        return []
    unique_ids = list(dict.fromkeys(project_ids))
    projects = list(db.scalars(select_projects_by_ids(unique_ids)))
    found = {project.id: project for project in projects}
    missing = [project_id for project_id in unique_ids if project_id not in found]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown project id(s): {', '.join(missing)}",
        )
    return [found[project_id] for project_id in unique_ids]


def select_agents_by_ids(ids: List[str]):
    from sqlalchemy import select

    return select(models.Agent).where(models.Agent.id.in_(ids))


def select_projects_by_ids(ids: List[str]):
    from sqlalchemy import select

    return select(models.Project).where(models.Project.id.in_(ids))
