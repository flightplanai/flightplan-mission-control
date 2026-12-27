"""Convert ORM models into contract-shaped dictionaries."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Optional

from . import models


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def serialize_user(user: models.User) -> Dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": user.role,
    }


def serialize_project(project: models.Project) -> Dict[str, Any]:
    agent_ids = [agent.id for agent in project.agents]
    return {
        "id": project.id,
        "name": project.name,
        "slug": project.slug,
        "description": project.description or "",
        "status": project.status,
        "require_review": bool(getattr(project, "require_review", False)),
        "auto_dispatch": bool(getattr(project, "auto_dispatch", False)),
        "created_at": project.created_at,
        "updated_at": project.updated_at,
        "agent_ids": agent_ids,
    }


def effective_agent_status(agent: models.Agent, now: Optional[datetime] = None) -> str:
    """Derive liveness for connected agents while honouring ``disabled``."""

    if agent.status == "disabled":
        return "disabled"
    if agent.last_seen_at is None:
        return agent.status or "never_connected"
    now = now or datetime.now(timezone.utc)
    last_seen = agent.last_seen_at
    if last_seen.tzinfo is None:
        last_seen = last_seen.replace(tzinfo=timezone.utc)
    age = (now - last_seen).total_seconds()
    if age <= 300:
        return "online"
    if age <= 3600:
        return "stale"
    return "offline"


def _latest_token(agent: models.Agent) -> Optional[models.AgentToken]:
    if not agent.tokens:
        return None
    return max(agent.tokens, key=lambda token: (token.created_at, token.id))


def serialize_agent(agent: models.Agent, allowed_project_ids: Optional[set[str]] = None) -> Dict[str, Any]:
    latest = _latest_token(agent)
    project_ids = {project.id for project in agent.projects}
    if allowed_project_ids is not None:
        project_ids &= allowed_project_ids
    return {
        "id": agent.id,
        "name": agent.name,
        "role": agent.role,
        "description": agent.description,
        "project_ids": sorted(project_ids),
        "status": effective_agent_status(agent),
        "model_provider": agent.model_provider,
        "model_id": agent.model_id,
        "scopes": list(agent.scopes or []),
        "last_seen_at": agent.last_seen_at,
        "created_at": agent.created_at,
        "token_last_four": latest.token_last_four if latest is not None else None,
    }


def serialize_token(token: models.AgentToken) -> Dict[str, Any]:
    return {
        "id": token.id,
        "agent_id": token.agent_id,
        "label": token.label or "",
        "scopes": list(token.scopes or []),
        "token_last_four": token.token_last_four,
        "created_at": token.created_at,
        "last_used_at": token.last_used_at,
    }


def serialize_task(task: models.Task) -> Dict[str, Any]:
    return {
        "id": task.id,
        "project_id": task.project_id,
        "title": task.title,
        "description": task.description or "",
        "status": task.status,
        "priority": getattr(task, "priority", None) or "normal",
        "schedule_id": getattr(task, "schedule_id", None),
        "assignee_agent_id": task.assignee_agent_id,
        "result": task.result,
        "created_by": task.created_by,
        "created_at": task.created_at,
        "updated_at": task.updated_at,
    }


def serialize_message(message: models.Message) -> Dict[str, Any]:
    return {
        "id": message.id,
        "project_id": message.project_id,
        "task_id": message.task_id,
        "agent_id": message.agent_id,
        "sender_type": message.sender_type,
        "sender_id": message.sender_id,
        "body": message.body,
        "created_at": message.created_at,
    }


def serialize_directive(directive: models.Directive) -> Dict[str, Any]:
    return {
        "id": directive.id,
        "agent_id": directive.agent_id,
        "project_id": directive.project_id,
        "body": directive.body,
        "status": directive.status,
        "created_by": directive.created_by,
        "created_at": directive.created_at,
        "acknowledged_at": directive.acknowledged_at,
        "completed_at": directive.completed_at,
        "result": directive.result,
    }


def serialize_approval(approval: models.Approval) -> Dict[str, Any]:
    return {
        "id": approval.id,
        "project_id": approval.project_id,
        "task_id": approval.task_id,
        "title": approval.title,
        "description": approval.description or "",
        "requested_by": approval.requested_by,
        "status": approval.status,
        "decided_by": approval.decided_by,
        "decided_at": approval.decided_at,
        "decision_note": approval.decision_note,
        "created_at": approval.created_at,
    }


def serialize_audit(event: models.AuditEvent) -> Dict[str, Any]:
    return {
        "id": event.id,
        "action": event.action,
        "actor_type": event.actor_type,
        "actor_id": event.actor_id,
        "target_type": event.target_type,
        "target_id": event.target_id,
        "summary": event.summary,
        "metadata": event.event_metadata,
        "created_at": event.created_at,
    }


def serialize_usage_event(event: models.UsageEvent) -> Dict[str, Any]:
    return {
        "id": event.id,
        "agent_id": event.agent_id,
        "project_id": event.project_id,
        "model_provider": event.model_provider,
        "model_id": event.model_id,
        "requests": event.requests,
        "tokens_in": event.tokens_in,
        "tokens_out": event.tokens_out,
        "cost_usd": event.cost_usd,
        "created_at": event.created_at,
    }


def serialize_settings(settings: models.InstanceSettings) -> Dict[str, Any]:
    return {
        "instance_name": settings.instance_name,
        "default_model_provider": settings.default_model_provider,
        "default_model_id": settings.default_model_id,
        "timezone": settings.timezone,
        "features": dict(settings.features or {}),
    }
