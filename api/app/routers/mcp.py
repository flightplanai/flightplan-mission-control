"""MCP info and JSON-RPC 2.0 endpoint (streamable HTTP, bearer protected)."""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import __version__, events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_pairing import EnrollmentCode
from ..schemas_pairing import EnrollmentCodeCreate
from ..security import hash_token
from ..serializers import (
    serialize_agent,
    serialize_approval,
    serialize_audit,
    serialize_message,
    serialize_project,
    serialize_task,
)

router = APIRouter(prefix="/api/mc", tags=["mcp"])

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "flightplan-mission-control"
TASK_STATUS_ENUM = list(services.TASK_STATUSES)
OPEN_TASK_STATUSES = ("queued", "in_progress", "blocked")


def _input_schema(properties: Dict[str, Any], required: Optional[List[str]] = None) -> Dict[str, Any]:
    return {
        "type": "object",
        "properties": properties,
        "required": required or [],
        "additionalProperties": False,
    }


_ID = {"type": "string", "description": "UUID"}
_DELEGATE_PROPERTIES = {
    "project_id": {"type": "string", "description": "Project UUID"},
    "title": {"type": "string", "description": "Short task title"},
    "description": {"type": "string", "description": "Optional task details"},
    "assignee_agent_id": {"type": "string", "description": "Agent UUID"},
}

TOOLS: List[Dict[str, Any]] = [
    {
        "name": "list_projects",
        "description": "List Mission Control projects. Agents require tasks:read.",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "get_overview",
        "description": "Get Mission Control counts and recent audit events. Agents require tasks:read.",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "list_agents",
        "description": "List agents and their safe public metadata. Agents require tasks:read.",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "create_task",
        "description": "Create a task in a project. Agents require tasks:write and a coordinator or manager role.",
        "inputSchema": _input_schema(
            {
                "project_id": {"type": "string", "description": "Project UUID"},
                "title": {"type": "string", "description": "Short task title"},
                "description": {"type": "string", "description": "Task details"},
                "assignee_agent_id": {"type": "string", "description": "Optional agent UUID"},
                "status": {"type": "string", "enum": TASK_STATUS_ENUM},
            },
            ["project_id", "title"],
        ),
    },
    {
        "name": "list_tasks",
        "description": "List tasks with optional project, status, and assignee filters. Agents require tasks:read.",
        "inputSchema": _input_schema(
            {
                "project_id": {"type": "string"},
                "status": {"type": "string", "enum": TASK_STATUS_ENUM},
                "assignee_agent_id": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 100},
            }
        ),
    },
    {
        "name": "get_task",
        "description": "Get one task by id. Agents require tasks:read.",
        "inputSchema": _input_schema({"task_id": _ID}, ["task_id"]),
    },
    {
        "name": "update_task",
        "description": "Update task details, status, result, or assignee. Agents require tasks:write.",
        "inputSchema": _input_schema(
            {
                "task_id": _ID,
                "title": {"type": "string"},
                "description": {"type": ["string", "null"]},
                "status": {"type": "string", "enum": TASK_STATUS_ENUM},
                "result": {"type": ["string", "null"]},
                "assignee_agent_id": {"type": ["string", "null"]},
            },
            ["task_id"],
        ),
    },
    {
        "name": "delegate_task",
        "description": "Create and assign a queued task. Agents require tasks:write and a coordinator or manager role.",
        "inputSchema": _input_schema(_DELEGATE_PROPERTIES, ["project_id", "title", "assignee_agent_id"]),
    },
    {
        "name": "list_messages",
        "description": "List messages with relationship filters and an optional cursor. Agents require messages:read.",
        "inputSchema": _input_schema(
            {
                "project_id": {"type": "string"},
                "task_id": {"type": "string"},
                "agent_id": {"type": "string"},
                "after": {"type": "string", "description": "Message UUID or ISO-8601 timestamp"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            }
        ),
    },
    {
        "name": "post_message",
        "description": "Post a chat or task message as the authenticated principal. Agents require messages:write.",
        "inputSchema": _input_schema(
            {
                "body": {"type": "string", "description": "Message text"},
                "project_id": {"type": "string"},
                "task_id": {"type": "string"},
                "agent_id": {"type": "string"},
            },
            ["body"],
        ),
    },
    {
        "name": "request_approval",
        "description": "Request a human approval for an action. Agents require approvals:request.",
        "inputSchema": _input_schema(
            {
                "title": {"type": "string"},
                "description": {"type": "string"},
                "project_id": {"type": "string"},
                "task_id": {"type": "string"},
            },
            ["title"],
        ),
    },
    {
        "name": "coordinator_overview",
        "description": "Coordinator-only overview with agent workloads and pending approvals; no private user records.",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "coordinator_delegate",
        "description": "Coordinator-only task delegation. Agent coordinators also require tasks:write.",
        "inputSchema": _input_schema(_DELEGATE_PROPERTIES, ["project_id", "title", "assignee_agent_id"]),
    },
    {
        "name": "create_project",
        "description": (
            "Create a Mission Control project. Human users can attach agents via agent_ids. "
            "Agent callers require tasks:write and coordinator or manager role, and can attach only themselves."
        ),
        "inputSchema": _input_schema(
            {
                "name": {"type": "string", "description": "Project name"},
                "description": {"type": "string", "description": "Project description"},
                "slug": {"type": "string", "description": "Optional unique slug"},
                "status": {"type": "string", "default": "active"},
                "agent_ids": {"type": "array", "items": {"type": "string"}},
            },
            ["name"],
        ),
    },
    {
        "name": "create_agent",
        "description": (
            "Create agent metadata, role, scopes, and project bindings only (no tokens are generated or returned; "
            "use the pairing code flow for credentials). Admin user callers only."
        ),
        "inputSchema": _input_schema(
            {
                "name": {"type": "string", "description": "Agent name"},
                "role": {"type": "string", "description": "Agent role, e.g. worker or coordinator"},
                "description": {"type": "string"},
                "status": {"type": "string", "default": "never_connected"},
                "model_provider": {"type": "string"},
                "model_id": {"type": "string"},
                "scopes": {"type": "array", "items": {"type": "string"}},
                "project_ids": {"type": "array", "items": {"type": "string"}},
            },
            ["name"],
        ),
    },
    {
        "name": "create_enrollment_code",
        "description": (
            "Mint a short-lived, single-use pairing code for `fmc agent pair`. Returns the raw code once; "
            "admin user callers only."
        ),
        "inputSchema": _input_schema(
            {
                "label": {"type": "string"},
                "name": {"type": "string"},
                "agent_id": {"type": "string"},
                "project_ids": {"type": "array", "items": {"type": "string"}},
                "scopes": {"type": "array", "items": {"type": "string"}},
                "ttl_minutes": {"type": "integer", "minimum": 1, "maximum": 1440, "default": 30},
            }
        ),
    },
    {
        "name": "read_memory",
        "description": "Read project-scoped workspace memory items visible to the caller. Agents require tasks:read.",
        "inputSchema": _input_schema(
            {
                "project_id": {"type": "string"},
                "query": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            }
        ),
    },
    {
        "name": "write_memory",
        "description": "Create a project-scoped memory item. Agents require tasks:write and project membership.",
        "inputSchema": _input_schema(
            {
                "content": {"type": "string"},
                "project_id": {"type": "string"},
                "kind": {
                    "type": "string",
                    "enum": ["fact", "preference", "decision", "context"],
                    "default": "context",
                },
            },
            ["content", "project_id"],
        ),
    },
    {
        "name": "list_comments",
        "description": "List comments on a visible task. Agents require messages:read.",
        "inputSchema": _input_schema(
            {
                "task_id": _ID,
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            },
            ["task_id"],
        ),
    },
    {
        "name": "add_task_comment",
        "description": "Post a comment on a visible task. Agents require messages:write.",
        "inputSchema": _input_schema(
            {
                "task_id": _ID,
                "body": {"type": "string"},
            },
            ["task_id", "body"],
        ),
    },
    {
        "name": "report_heartbeat",
        "description": "Report liveness for the calling agent identity (agent tokens only, requires tasks:read).",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "list_skills",
        "description": "List safe skill package metadata visible to the principal. Agents require tasks:read.",
        "inputSchema": _input_schema({}),
    },
    {
        "name": "get_skill",
        "description": "Get skill package metadata and an authorized version body. Agents require tasks:read and assignment.",
        "inputSchema": _input_schema({"skill_id": _ID}, ["skill_id"]),
    },
    {
        "name": "get_token_stats",
        "description": "Aggregate token and cost usage (agents see only their own usage). Requires tasks:read.",
        "inputSchema": _input_schema({"project_id": {"type": "string"}}),
    },
    {
        "name": "get_costs",
        "description": "Aggregate USD costs by agent and project (agents see only their own costs). Requires tasks:read.",
        "inputSchema": _input_schema({"project_id": {"type": "string"}}),
    },
    {
        "name": "claim_next_task",
        "description": "Atomically claim the next unassigned queued task by priority (urgent, high, normal, low, then oldest). Agent callers claim for themselves and require tasks:write; user callers pass agent_id.",
        "inputSchema": _input_schema(
            {
                "project_id": {"type": "string", "description": "Optional project UUID filter"},
                "agent_id": {"type": "string", "description": "Target agent UUID (user callers only)"},
            }
        ),
    },
    {
        "name": "search_knowledge",
        "description": "Full-text search project knowledge documents visible to the caller (FTS5 ranked search with snippets). Agents require tasks:read and only see their member projects' documents.",
        "inputSchema": _input_schema(
            {
                "query": {"type": "string", "description": "Search query text"},
                "project_id": {"type": "string", "description": "Optional project UUID filter"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
            },
            ["query"],
        ),
    },
]

TOOL_NAMES = {tool["name"] for tool in TOOLS}
TOOL_SCOPES = {
    "list_projects": "tasks:read",
    "get_overview": "tasks:read",
    "list_agents": "tasks:read",
    "create_task": "tasks:write",
    "list_tasks": "tasks:read",
    "get_task": "tasks:read",
    "update_task": "tasks:write",
    "delegate_task": "tasks:write",
    "list_messages": "messages:read",
    "post_message": "messages:write",
    "request_approval": "approvals:request",
    "coordinator_overview": "tasks:read",
    "coordinator_delegate": "tasks:write",
    "create_project": "tasks:write",
    "create_agent": "tasks:write",
    "create_enrollment_code": "tasks:write",
    "read_memory": "tasks:read",
    "write_memory": "tasks:write",
    "list_comments": "messages:read",
    "add_task_comment": "messages:write",
    "report_heartbeat": "tasks:read",
    "list_skills": "tasks:read",
    "get_skill": "tasks:read",
    "get_token_stats": "tasks:read",
    "get_costs": "tasks:read",
    "claim_next_task": "tasks:write",
    "search_knowledge": "tasks:read",
}

_FLEET_TOOL_NAMES = {
    "read_memory",
    "write_memory",
    "list_comments",
    "add_task_comment",
    "report_heartbeat",
    "list_skills",
    "get_skill",
    "get_token_stats",
    "get_costs",
    "claim_next_task",
    "search_knowledge",
}


def _rpc_result(request_id: Any, result: Any) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _rpc_error(request_id: Any, code: int, message: str, data: Any = None) -> Dict[str, Any]:
    error: Dict[str, Any] = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return {"jsonrpc": "2.0", "id": request_id, "error": error}


def _tool_success(payload: Dict[str, Any]) -> Dict[str, Any]:
    import json

    return {
        "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}],
        "structuredContent": payload,
        "isError": False,
    }


def _tool_error(message: str) -> Dict[str, Any]:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def _require_str(args: Dict[str, Any], key: str, *, optional: bool = False) -> Optional[str]:
    value = args.get(key)
    if value is None:
        if optional:
            return None
        raise HTTPException(status_code=422, detail=f"Missing required argument: {key}")
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(status_code=422, detail=f"Argument '{key}' must be a non-empty string")
    return value


def _limit(args: Dict[str, Any], default: int, maximum: int) -> int:
    value = args.get("limit", default)
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= maximum:
        raise HTTPException(status_code=422, detail=f"Argument 'limit' must be an integer from 1 to {maximum}")
    return value


def _description(args: Dict[str, Any]) -> str:
    value = args.get("description") or ""
    if not isinstance(value, str):
        raise HTTPException(status_code=422, detail="Argument 'description' must be a string")
    return value


def _is_coordinator(principal: Principal) -> bool:
    role = (principal.agent.role if principal.agent is not None else None) or ""
    return role.strip().lower() == "coordinator"


def _advertises_fleet_catalog(principal: Principal, scopes: set[str]) -> bool:
    """Whether tools/list advertises the fleet tools for an agent token.

    tools/call always enforces TOOL_SCOPES regardless of catalog advertising.
    Scope-less profiles holding ad-hoc dual read/write override tokens or acting
    as coordinators keep their legacy core catalog in tools/list.
    """
    agent_scopes = set(principal.agent.scopes or []) if principal.agent is not None else set()
    if agent_scopes:
        return True
    if _is_coordinator(principal):
        return False
    return not ("tasks:read" in scopes and "tasks:write" in scopes)


def _available_tools(principal: Principal) -> List[Dict[str, Any]]:
    if principal.kind == "user":
        return TOOLS
    scopes = set(principal.scopes or [])
    fleet_catalog = _advertises_fleet_catalog(principal, scopes)
    return [
        tool
        for tool in TOOLS
        if TOOL_SCOPES[tool["name"]] in scopes
        and (fleet_catalog or tool["name"] not in _FLEET_TOOL_NAMES)
        and (
            tool["name"] not in {"create_task", "delegate_task"}
            or services._is_manager(principal)
        )
        and (
            tool["name"] not in {"coordinator_overview", "coordinator_delegate", "create_project"}
            or _is_coordinator(principal)
        )
        and tool["name"] not in {"create_agent", "create_enrollment_code"}
    ]


def _is_admin_user(principal: Principal) -> bool:
    return (
        principal.kind == "user"
        and principal.user is not None
        and principal.user.role == "admin"
    )


def _authorize(principal: Principal, name: str) -> None:
    require_scope(principal, TOOL_SCOPES[name])
    if name in {"coordinator_overview", "coordinator_delegate"} and principal.kind == "agent":
        if not _is_coordinator(principal):
            raise HTTPException(status_code=403, detail="Coordinator role required")
    if name == "create_project" and principal.kind == "agent":
        if not _is_coordinator(principal):
            raise HTTPException(status_code=403, detail="Coordinator role required")
    if name in {"create_agent", "create_enrollment_code"} and not _is_admin_user(principal):
        raise HTTPException(status_code=403, detail="Admin user required")
    if name == "report_heartbeat" and principal.kind != "agent":
        raise HTTPException(status_code=400, detail="Only agent tokens can report heartbeats")


def _visible_agent_out(db: Session, principal: Principal, agent: models.Agent) -> Dict[str, Any]:
    allowed = services.agent_project_ids(db, principal.id) if principal.kind == "agent" else None
    return schemas.AgentOut(**serialize_agent(agent, allowed_project_ids=allowed)).model_dump(mode="json")


def _overview(db: Session, principal: Principal) -> Dict[str, Any]:
    counts = {
        "projects": db.scalar(select(func.count()).select_from(models.Project).where(services.project_visibility(principal))) or 0,
        "agents": db.scalar(select(func.count()).select_from(models.Agent).where(services.agent_visibility(principal))) or 0,
        "tasks_open": db.scalar(
            select(func.count())
            .select_from(models.Task)
            .where(models.Task.status.in_(OPEN_TASK_STATUSES), services.task_visibility(principal))
        )
        or 0,
        "approvals_pending": db.scalar(
            select(func.count())
            .select_from(models.Approval)
            .where(models.Approval.status == "pending", services.approval_visibility(principal))
        )
        or 0,
        "unread_messages": db.scalar(
            select(func.count())
            .select_from(models.Message)
            .where(models.Message.sender_type != "user", services.message_visibility(principal))
        )
        or 0,
    }
    recent = []
    if principal.kind == "user":
        recent = db.scalars(select(models.AuditEvent).order_by(models.AuditEvent.created_at.desc()).limit(10)).all()
    counts["recent_audit"] = [schemas.AuditOut(**serialize_audit(event)).model_dump(mode="json") for event in recent]
    return counts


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
        raise HTTPException(status_code=400, detail="Invalid 'after'; expected a message id or ISO-8601 timestamp")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _delegate(db: Session, principal: Principal, args: Dict[str, Any]) -> Dict[str, Any]:
    task = services.create_task_record(
        db,
        principal,
        project_id=_require_str(args, "project_id") or "",
        title=_require_str(args, "title") or "",
        description=_description(args),
        assignee_agent_id=_require_str(args, "assignee_agent_id"),
        status_value="queued",
    )
    db.commit()
    db.refresh(task)
    events.emit_task_updated(task)
    return schemas.TaskOut(**serialize_task(task)).model_dump(mode="json")


def _coordinator_overview(db: Session, principal: Principal) -> Dict[str, Any]:
    overview = _overview(db, principal)
    overview.pop("recent_audit", None)
    workloads: Dict[str, Dict[str, int]] = {}
    rows = db.execute(
        select(models.Task.assignee_agent_id, models.Task.status, func.count())
        .where(models.Task.assignee_agent_id.is_not(None), services.task_visibility(principal))
        .group_by(models.Task.assignee_agent_id, models.Task.status)
    ).all()
    for agent_id, task_status, count in rows:
        workload = workloads.setdefault(agent_id, {"open_tasks": 0, "in_progress_tasks": 0})
        if task_status in OPEN_TASK_STATUSES:
            workload["open_tasks"] += int(count)
        if task_status == "in_progress":
            workload["in_progress_tasks"] = int(count)

    agents = db.scalars(
        select(models.Agent).where(services.agent_visibility(principal)).order_by(models.Agent.created_at, models.Agent.id)
    ).all()
    agent_items = []
    for agent in agents:
        public = _visible_agent_out(db, principal, agent)
        agent_items.append(
            {
                "agent_id": agent.id,
                "name": public["name"],
                "role": public["role"],
                "status": public["status"],
                **workloads.get(agent.id, {"open_tasks": 0, "in_progress_tasks": 0}),
            }
        )

    pending = db.scalars(
        select(models.Approval)
        .where(models.Approval.status == "pending", services.approval_visibility(principal))
        .order_by(models.Approval.created_at.desc())
    ).all()
    approval_items = []
    for approval in pending:
        item = schemas.ApprovalOut(**serialize_approval(approval)).model_dump(mode="json")
        for private_field in ("requested_by", "decided_by", "decided_at", "decision_note"):
            item.pop(private_field, None)
        approval_items.append(item)
    return {"overview": overview, "agents": agent_items, "pending_approvals": approval_items}


def _skill_version_summary(v: Any) -> Dict[str, Any]:
    return {
        "id": v.id,
        "version": v.version,
        "review_state": v.review_state,
        "published": bool(v.published),
        "review_summary": v.review_summary or "",
    }


def _skill_package_dict(pkg: Any, versions: List[Any], *, include_assignments: bool = False) -> Dict[str, Any]:
    published_row = next((v for v in versions if v.published), None)
    if pkg.latest_published_version_id:
        explicit = next(
            (v for v in versions if v.id == pkg.latest_published_version_id and v.published),
            None,
        )
        published_row = explicit or published_row
    latest = versions[0] if versions else None
    return {
        "id": pkg.id,
        "name": pkg.name,
        "slug": pkg.name,
        "description": pkg.description or "",
        "published": published_row is not None,
        "published_version": _skill_version_summary(published_row) if published_row else None,
        "latest_version": _skill_version_summary(latest) if latest else None,
        "version_count": len(versions),
        "created_at": pkg.created_at.isoformat() if pkg.created_at else None,
        "assigned": bool(include_assignments),
    }


def _skill_version_detail(v: Any) -> Dict[str, Any]:
    from ..services_governance import redact_skill_body_for_response

    return {
        "id": v.id,
        "package_id": v.package_id,
        "version": v.version,
        "review_state": v.review_state,
        "published": bool(v.published),
        "review_summary": v.review_summary or "",
        "body": redact_skill_body_for_response(v.body),
        "created_at": v.created_at.isoformat() if v.created_at else None,
    }


def _usage_scope_conditions(db: Session, principal: Principal, args: Dict[str, Any]) -> List[Any]:
    from ..models_run_events import TaskRunEvent

    conditions: List[Any] = []
    project_id = _require_str(args, "project_id", optional=True)
    if project_id:
        services.get_project_for_principal(db, principal, project_id)
        conditions.append(TaskRunEvent.project_id == project_id)
    if principal.kind == "agent":
        conditions.append(TaskRunEvent.agent_id == principal.id)
    else:
        conditions.append(
            TaskRunEvent.project_id.in_(select(models.Project.id).where(services.project_visibility(principal)))
        )
    return conditions


def _run_tool(db: Session, principal: Principal, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    # Authorization always precedes validation and mutation. In particular, an
    # agent without a write scope cannot cause a partial write or audit event.
    _authorize(principal, name)

    if name == "list_projects":
        projects = db.scalars(
            select(models.Project)
            .where(services.project_visibility(principal))
            .order_by(models.Project.created_at.desc(), models.Project.id)
        ).all()
        items = [schemas.ProjectOut(**serialize_project(row)).model_dump(mode="json") for row in projects]
        return {"items": items, "total": len(items)}

    if name == "get_overview":
        return _overview(db, principal)

    if name == "list_agents":
        agents = db.scalars(
            select(models.Agent)
            .where(services.agent_visibility(principal))
            .order_by(models.Agent.created_at.desc(), models.Agent.id)
        ).all()
        items = [_visible_agent_out(db, principal, row) for row in agents]
        return {"items": items, "total": len(items)}

    if name == "create_task":
        status_value = args.get("status") or "queued"
        if not isinstance(status_value, str):
            raise HTTPException(status_code=422, detail="Argument 'status' must be a string")
        task = services.create_task_record(
            db,
            principal,
            project_id=_require_str(args, "project_id") or "",
            title=_require_str(args, "title") or "",
            description=_description(args),
            status_value=status_value,
            assignee_agent_id=_require_str(args, "assignee_agent_id", optional=True),
        )
        db.commit()
        db.refresh(task)
        events.emit_task_updated(task)
        return schemas.TaskOut(**serialize_task(task)).model_dump(mode="json")

    if name == "list_tasks":
        conditions = [services.task_visibility(principal)]
        project_id = _require_str(args, "project_id", optional=True)
        assignee_agent_id = _require_str(args, "assignee_agent_id", optional=True)
        status_value = args.get("status")
        if project_id:
            services.get_project_for_principal(db, principal, project_id)
            conditions.append(models.Task.project_id == project_id)
        if assignee_agent_id:
            services.get_agent_for_principal(db, principal, assignee_agent_id)
            conditions.append(models.Task.assignee_agent_id == assignee_agent_id)
        if status_value is not None:
            if status_value not in services.TASK_STATUSES:
                raise HTTPException(status_code=422, detail="Invalid task status")
            conditions.append(models.Task.status == status_value)
        count_stmt = select(func.count()).select_from(models.Task)
        list_stmt = select(models.Task)
        if conditions:
            count_stmt = count_stmt.where(*conditions)
            list_stmt = list_stmt.where(*conditions)
        total = db.scalar(count_stmt) or 0
        tasks = db.scalars(
            list_stmt.order_by(models.Task.created_at.desc(), models.Task.id).limit(_limit(args, 100, 500))
        ).all()
        return {
            "items": [schemas.TaskOut(**serialize_task(row)).model_dump(mode="json") for row in tasks],
            "total": total,
        }

    if name == "get_task":
        task = services.get_task_for_principal(db, principal, _require_str(args, "task_id") or "")
        return schemas.TaskOut(**serialize_task(task)).model_dump(mode="json")

    if name == "update_task":
        task_id = _require_str(args, "task_id") or ""
        fields = {key: args[key] for key in ("title", "description", "status", "result", "assignee_agent_id") if key in args}
        payload = schemas.TaskUpdate.model_validate(fields)
        task = services.update_task_record(
            db, principal, task_id=task_id, data=payload.model_dump(exclude_unset=True)
        )
        db.commit()
        db.refresh(task)
        events.emit_task_updated(task)
        return schemas.TaskOut(**serialize_task(task)).model_dump(mode="json")

    if name in {"delegate_task", "coordinator_delegate"}:
        return _delegate(db, principal, args)

    if name == "list_messages":
        conditions = [services.message_visibility(principal)]
        project_id = _require_str(args, "project_id", optional=True)
        task_id = _require_str(args, "task_id", optional=True)
        agent_id = _require_str(args, "agent_id", optional=True)
        after = _require_str(args, "after", optional=True)
        if project_id:
            services.get_project_for_principal(db, principal, project_id)
            conditions.append(models.Message.project_id == project_id)
        if task_id:
            services.get_task_for_principal(db, principal, task_id)
            conditions.append(models.Message.task_id == task_id)
        if agent_id:
            services.get_agent_for_principal(db, principal, agent_id)
            conditions.append(
                or_(
                    models.Message.agent_id == agent_id,
                    (models.Message.sender_type == "agent") & (models.Message.sender_id == agent_id),
                )
            )
        if after:
            conditions.append(models.Message.created_at > _parse_after(db, after))
        count_stmt = select(func.count()).select_from(models.Message)
        list_stmt = select(models.Message)
        if conditions:
            count_stmt = count_stmt.where(*conditions)
            list_stmt = list_stmt.where(*conditions)
        total = db.scalar(count_stmt) or 0
        messages = db.scalars(
            list_stmt.order_by(models.Message.created_at.asc(), models.Message.id.asc()).limit(_limit(args, 50, 200))
        ).all()
        return {
            "items": [schemas.MessageOut(**serialize_message(row)).model_dump(mode="json") for row in messages],
            "total": total,
        }

    if name == "post_message":
        message = services.create_message_record(
            db,
            principal,
            body=_require_str(args, "body") or "",
            project_id=_require_str(args, "project_id", optional=True),
            task_id=_require_str(args, "task_id", optional=True),
            agent_id=_require_str(args, "agent_id", optional=True),
        )
        db.commit()
        db.refresh(message)
        events.emit_message_created(message)
        return schemas.MessageOut(**serialize_message(message)).model_dump(mode="json")

    if name == "request_approval":
        approval = services.create_approval_record(
            db,
            principal,
            title=_require_str(args, "title") or "",
            description=_description(args),
            project_id=_require_str(args, "project_id", optional=True),
            task_id=_require_str(args, "task_id", optional=True),
            requested_by=None,
        )
        db.commit()
        db.refresh(approval)
        return schemas.ApprovalOut(**serialize_approval(approval)).model_dump(mode="json")

    if name == "coordinator_overview":
        return _coordinator_overview(db, principal)

    if name == "create_project":
        from .core import _slugify, _unique_slug

        fields = {
            key: args[key]
            for key in ("name", "description", "slug", "status", "agent_ids")
            if key in args
        }
        try:
            payload = schemas.ProjectCreate(**fields)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        if principal.kind == "agent":
            caller = db.get(models.Agent, principal.id)
            if caller is None:
                raise HTTPException(status_code=404, detail="Agent not found")
            if payload.agent_ids and any(agent_id != caller.id for agent_id in payload.agent_ids):
                raise HTTPException(
                    status_code=403,
                    detail="Agent callers can only attach themselves to new projects",
                )
            agents = [caller]
            actor_type, actor_id = "agent", caller.id
        else:
            agents = services.resolve_agents(db, payload.agent_ids)
            actor_type, actor_id = "user", principal.id

        if payload.slug is not None:
            slug = _slugify(payload.slug)
            if not payload.slug.strip() or (slug == "project" and not re.search(r"[a-z0-9]", payload.slug.lower())):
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
        )
        project.agents = agents
        db.add(project)
        db.flush()
        record_audit(
            db,
            actor_type=actor_type,
            actor_id=actor_id,
            action="project.created",
            target_type="project",
            target_id=project.id,
            summary=f"Project '{project.name}' created",
        )
        db.commit()
        db.refresh(project)
        db.refresh(project, attribute_names=["agents"])
        return schemas.ProjectOut(**serialize_project(project)).model_dump(mode="json")

    if name == "create_agent":
        fields = {
            key: args[key]
            for key in ("name", "role", "description", "status", "model_provider", "model_id", "scopes", "project_ids")
            if key in args
        }
        try:
            payload = schemas.AgentCreate(**fields)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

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
            actor_id=principal.id,
            action="agent.created",
            target_type="agent",
            target_id=agent.id,
            summary=f"Agent '{agent.name}' created",
            metadata={"project_ids": [project.id for project in projects]},
        )
        db.commit()
        db.refresh(agent)
        db.refresh(agent, attribute_names=["projects"])
        return schemas.AgentOut(**serialize_agent(agent)).model_dump(mode="json")

    if name == "create_enrollment_code":
        from .pairing import DEFAULT_RUNTIME_SCOPES

        fields = {
            key: args[key]
            for key in ("label", "name", "agent_id", "project_ids", "scopes", "ttl_minutes")
            if key in args
        }
        try:
            payload = EnrollmentCodeCreate(**fields)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        if payload.agent_id is not None and db.get(models.Agent, payload.agent_id) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")

        project_ids = list(payload.project_ids or [])
        projects: list[models.Project] = []
        if project_ids:
            found = db.scalars(select(models.Project).where(models.Project.id.in_(project_ids))).all()
            by_id = {project.id: project for project in found}
            missing = [project_id for project_id in project_ids if project_id not in by_id]
            if missing:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
            projects = [by_id[project_id] for project_id in project_ids]

        now = utcnow()
        raw_code = "fpair_" + secrets.token_urlsafe(24)
        scopes = list(payload.scopes) if payload.scopes is not None else list(DEFAULT_RUNTIME_SCOPES)
        default_name = (payload.name or payload.label or "Paired agent").strip()[:200] or "Paired agent"
        row = EnrollmentCode(
            code_hash=hash_token(raw_code),
            code_prefix=raw_code[:8],
            label=payload.label,
            agent_id=payload.agent_id,
            default_name=default_name,
            scopes=scopes,
            project_ids=[project.id for project in projects],
            expires_at=now + timedelta(minutes=payload.ttl_minutes),
            created_by=principal.id,
            created_at=now,
        )
        db.add(row)
        db.flush()
        record_audit(
            db,
            actor_type="user",
            actor_id=principal.id,
            action="enrollment_code.created",
            target_type="enrollment_code",
            target_id=row.id,
            summary=f"Enrollment code '{row.code_prefix}' created",
            metadata={"code_prefix": row.code_prefix, "label": row.label, "scopes": scopes},
        )
        db.commit()
        db.refresh(row)
        expires_at = row.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        return {
            "code": raw_code,
            "id": row.id,
            "code_prefix": row.code_prefix,
            "label": row.label,
            "scopes": list(row.scopes or []),
            "project_ids": list(row.project_ids or []),
            "agent_id": row.agent_id,
            "expires_at": expires_at.isoformat(),
            "pair_command": "fmc agent pair",
        }

    if name == "read_memory":
        from ..models_memory_models import MemoryItem
        from ..schemas_memory_models import MemoryOut
        from .memory_models import serialize_memory

        conditions: List[Any] = []
        if principal.kind == "agent":
            member_ids = services.agent_project_ids(db, principal.id)
            if member_ids:
                conditions.append(MemoryItem.project_id.in_(member_ids))
            else:
                conditions.append(MemoryItem.project_id.in_([]))
        project_id = _require_str(args, "project_id", optional=True)
        query = _require_str(args, "query", optional=True)
        if project_id:
            services.get_project_for_principal(db, principal, project_id)
            conditions.append(MemoryItem.project_id == project_id)
        if query:
            conditions.append(func.lower(MemoryItem.content).contains(query.lower()))
        rows = db.scalars(
            select(MemoryItem)
            .where(*conditions)
            .order_by(MemoryItem.pinned.desc(), MemoryItem.updated_at.desc(), MemoryItem.id.desc())
            .limit(_limit(args, 50, 200))
        ).all()
        items = [MemoryOut(**serialize_memory(row)).model_dump(mode="json") for row in rows]
        return {"items": items, "total": len(items)}

    if name == "write_memory":
        from ..models_memory_models import MemoryItem
        from ..schemas_memory_models import MemoryCreate, MemoryOut
        from .memory_models import serialize_memory

        project_id = _require_str(args, "project_id") or ""
        services.get_project_for_principal(db, principal, project_id)
        raw_kind = args.get("kind", "context")
        if not isinstance(raw_kind, str):
            raise HTTPException(status_code=422, detail="Argument 'kind' must be a string")
        try:
            payload = MemoryCreate(
                content=_require_str(args, "content") or "",
                project_id=project_id,
                kind=raw_kind,  # type: ignore[arg-type]
            )
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        if principal.kind == "agent":
            source = f"agent:{principal.id}"[:200]
        else:
            email = principal.user.email if principal.user is not None else principal.display_name
            source = f"user:{email}"[:200]
        mem = MemoryItem(
            kind=payload.kind,
            content=payload.content,
            project_id=project_id,
            tags=list(payload.tags or []),
            pinned=payload.pinned,
            archived=False,
            source=source,
            created_by=principal.id,
        )
        db.add(mem)
        db.flush()
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="memory.created",
            target_type="memory",
            target_id=mem.id,
            summary="Memory item created via MCP",
            metadata={"kind": mem.kind, "project_id": project_id},
        )
        db.commit()
        db.refresh(mem)
        out = MemoryOut(**serialize_memory(mem)).model_dump(mode="json")
        events.publish("memory.created", out)
        return out

    if name == "list_comments":
        task_id = _require_str(args, "task_id") or ""
        services.get_task_for_principal(db, principal, task_id)
        rows = db.scalars(
            select(models.Message)
            .where(models.Message.task_id == task_id)
            .order_by(models.Message.created_at.asc(), models.Message.id.asc())
            .limit(_limit(args, 50, 200))
        ).all()
        items = [schemas.MessageOut(**serialize_message(row)).model_dump(mode="json") for row in rows]
        return {"items": items, "total": len(items)}

    if name == "add_task_comment":
        task_id = _require_str(args, "task_id") or ""
        body = _require_str(args, "body") or ""
        message = services.create_message_record(db, principal, body=body, task_id=task_id)
        db.commit()
        db.refresh(message)
        events.emit_message_created(message)
        return schemas.MessageOut(**serialize_message(message)).model_dump(mode="json")

    if name == "report_heartbeat":
        agent = db.get(models.Agent, principal.id)
        if agent is None:
            raise HTTPException(status_code=404, detail="Agent not found")
        agent.last_seen_at = utcnow()
        if agent.status != "disabled":
            agent.status = "online"
        db.commit()
        db.refresh(agent)
        return {
            "id": agent.id,
            "status": agent.status,
            "last_seen_at": agent.last_seen_at.isoformat() if agent.last_seen_at else None,
        }

    if name == "list_skills":
        from ..models_governance import SkillAssignment, SkillPackage, SkillVersion

        conditions = []
        assigned_pkg_ids: set[str] = set()
        if principal.kind == "agent":
            rows = db.execute(
                select(SkillVersion.package_id)
                .join(SkillAssignment, SkillAssignment.version_id == SkillVersion.id)
                .where(
                    SkillAssignment.agent_id == principal.id,
                    SkillVersion.published.is_(True),
                )
            ).all()
            assigned_pkg_ids = {row[0] for row in rows}
            conditions.append(SkillPackage.id.in_(assigned_pkg_ids) if assigned_pkg_ids else SkillPackage.id.in_([]))
        packages = db.scalars(
            select(SkillPackage).where(*conditions).order_by(SkillPackage.name.asc(), SkillPackage.id)
        ).all()
        items = []
        for pkg in packages:
            versions = list(
                db.scalars(
                    select(SkillVersion)
                    .where(SkillVersion.package_id == pkg.id)
                    .order_by(SkillVersion.created_at.desc(), SkillVersion.id.desc())
                ).all()
            )
            items.append(_skill_package_dict(pkg, versions, include_assignments=pkg.id in assigned_pkg_ids))
        return {"items": items, "total": len(items)}

    if name == "get_skill":
        from ..models_governance import SkillAssignment, SkillPackage, SkillVersion

        skill_id = _require_str(args, "skill_id")
        only_version_id: Optional[str] = None
        pkg = db.get(SkillPackage, skill_id)
        if pkg is None:
            version_row = db.get(SkillVersion, skill_id)
            if version_row is not None:
                pkg = db.get(SkillPackage, version_row.package_id)
                only_version_id = version_row.id
        if pkg is None:
            raise HTTPException(status_code=404, detail="Skill package not found")

        versions = list(
            db.scalars(
                select(SkillVersion)
                .where(SkillVersion.package_id == pkg.id)
                .order_by(SkillVersion.created_at.desc(), SkillVersion.id.desc())
            ).all()
        )
        if principal.kind == "user":
            chosen = None
            if only_version_id:
                chosen = next((v for v in versions if v.id == only_version_id), None)
            if chosen is None:
                chosen = next((v for v in versions if v.published), None) or (versions[0] if versions else None)
            return {
                "package": _skill_package_dict(pkg, versions),
                "version": _skill_version_detail(chosen) if chosen is not None else None,
            }

        v_conditions = [
            SkillVersion.package_id == pkg.id,
            SkillVersion.published.is_(True),
            SkillAssignment.agent_id == principal.id,
        ]
        if only_version_id:
            v_conditions.append(SkillVersion.id == only_version_id)
        assigned_version = db.scalar(
            select(SkillVersion)
            .join(SkillAssignment, SkillAssignment.version_id == SkillVersion.id)
            .where(*v_conditions)
            .order_by(SkillVersion.created_at.desc(), SkillVersion.id.desc())
            .limit(1)
        )
        if assigned_version is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the assigned agent or an operator can read an unpublished or unassigned skill body",
            )
        return {
            "package": _skill_package_dict(pkg, versions, include_assignments=True),
            "version": _skill_version_detail(assigned_version),
        }

    if name == "get_token_stats":
        from ..models_run_events import TaskRunEvent

        conditions = _usage_scope_conditions(db, principal, args)
        totals_row = db.execute(
            select(
                func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
                func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
                func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
            ).where(*conditions)
        ).one()
        by_agent_rows = db.execute(
            select(
                TaskRunEvent.agent_id,
                func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
                func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
                func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
            )
            .where(*conditions)
            .group_by(TaskRunEvent.agent_id)
            .order_by(func.sum(TaskRunEvent.cost_usd).desc(), TaskRunEvent.agent_id.asc())
        ).all()
        return {
            "totals": {
                "tokens_in": int(totals_row[0] or 0),
                "tokens_out": int(totals_row[1] or 0),
                "cost_usd": round(float(totals_row[2] or 0.0), 6),
            },
            "by_agent": [
                {
                    "agent_id": agent_id,
                    "tokens_in": int(tokens_in or 0),
                    "tokens_out": int(tokens_out or 0),
                    "cost_usd": round(float(cost or 0.0), 6),
                }
                for agent_id, tokens_in, tokens_out, cost in by_agent_rows
            ],
        }

    if name == "get_costs":
        from ..models_run_events import TaskRunEvent

        conditions = _usage_scope_conditions(db, principal, args)
        total_cost = db.scalar(
            select(func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0)).where(*conditions)
        )
        by_agent_rows = db.execute(
            select(
                TaskRunEvent.agent_id,
                func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
                func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
                func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
            )
            .where(*conditions)
            .group_by(TaskRunEvent.agent_id)
            .order_by(func.sum(TaskRunEvent.cost_usd).desc(), TaskRunEvent.agent_id.asc())
        ).all()
        by_project_rows = db.execute(
            select(TaskRunEvent.project_id, func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0))
            .where(*conditions)
            .group_by(TaskRunEvent.project_id)
            .order_by(func.sum(TaskRunEvent.cost_usd).desc(), TaskRunEvent.project_id.asc())
        ).all()
        return {
            "total_cost_usd": round(float(total_cost or 0.0), 6),
            "by_agent": [
                {
                    "agent_id": agent_id,
                    "cost_usd": round(float(cost or 0.0), 6),
                    "tokens_in": int(tokens_in or 0),
                    "tokens_out": int(tokens_out or 0),
                }
                for agent_id, cost, tokens_in, tokens_out in by_agent_rows
            ],
            "by_project": [
                {"project_id": pid, "cost_usd": round(float(cost or 0.0), 6)}
                for pid, cost in by_project_rows
            ],
        }

    if name == "claim_next_task":
        from ..services_dispatch import claim_next_for_agent

        if principal.kind == "agent":
            requested_for = _require_str(args, "agent_id", optional=True)
            if requested_for and requested_for != principal.id:
                raise HTTPException(status_code=403, detail="Agents may only claim tasks for themselves")
            target_agent_id = principal.id
        else:
            target_agent_id = _require_str(args, "agent_id") or ""
        agent_row = db.get(models.Agent, target_agent_id)
        if agent_row is None:
            raise HTTPException(status_code=404, detail="Agent not found")
        pid = _require_str(args, "project_id", optional=True)
        task = claim_next_for_agent(db, agent_row, project_id=pid)
        if task is None:
            raise HTTPException(status_code=404, detail="No eligible queued task available")
        db.commit()
        db.refresh(task)
        events.emit_task_updated(task)
        return schemas.TaskOut(**serialize_task(task)).model_dump(mode="json")

    if name == "search_knowledge":
        from ..services_knowledge import search_docs

        query = _require_str(args, "query") or ""
        pid = _require_str(args, "project_id", optional=True)
        limit_raw = args.get("limit", 20)
        try:
            limit_val = int(limit_raw)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Argument 'limit' must be an integer")
        if limit_val < 1 or limit_val > 50:
            raise HTTPException(status_code=422, detail="Argument 'limit' must be between 1 and 50")
        items = search_docs(db, principal, query, project_id=pid, limit=limit_val)
        clean_items = []
        for item in items:
            row = dict(item)
            for k, v in list(row.items()):
                if hasattr(v, "isoformat") and callable(getattr(v, "isoformat")):
                    row[k] = v.isoformat()
            clean_items.append(row)
        return {"items": clean_items, "total": len(clean_items)}

    raise HTTPException(status_code=422, detail=f"Unknown tool: {name}")


def available_tools_for_principal(principal: Principal) -> List[Dict[str, Any]]:
    """Public accessor for the onboard MCP catalog visible to a principal."""

    return _available_tools(principal)


def run_mcp_tool(db: Session, principal: Principal, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    """Public entry into onboard MCP tool execution (enforces _authorize via _run_tool)."""

    return _run_tool(db, principal, name, args)


@router.get("/mcp/info")
def mcp_info(principal: Principal = Depends(get_principal)) -> Dict[str, Any]:
    return {
        "name": SERVER_NAME,
        "version": __version__,
        "protocol_version": PROTOCOL_VERSION,
        "capabilities": {"tools": {"listChanged": False}},
        "tools": _available_tools(principal),
        "endpoint": "/api/mc/mcp",
        "auth": "bearer; human session or scoped agent token",
    }


@router.post("/mcp")
async def mcp_rpc(
    request: Request,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
):
    try:
        body = await request.json()
    except Exception:
        return _rpc_error(None, -32700, "Parse error")

    if not isinstance(body, dict):
        return _rpc_error(None, -32600, "Invalid Request")

    request_id = body.get("id")
    has_id = "id" in body and request_id is not None
    jsonrpc = body.get("jsonrpc")
    method = body.get("method")
    params = body.get("params")

    if jsonrpc != "2.0" or not isinstance(method, str) or not method:
        if not has_id:
            return Response(status_code=202)
        return _rpc_error(request_id, -32600, "Invalid Request: jsonrpc '2.0' and method are required")

    if not has_id:
        return Response(status_code=202)
    if params is not None and not isinstance(params, dict):
        return _rpc_error(request_id, -32602, "Invalid params: expected an object")
    params = params or {}

    if method == "initialize":
        client_version = params.get("protocolVersion")
        negotiated = client_version if isinstance(client_version, str) and client_version else PROTOCOL_VERSION
        return _rpc_result(
            request_id,
            {
                "protocolVersion": negotiated,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": __version__},
            },
        )
    if method == "ping":
        return _rpc_result(request_id, {})
    if method == "tools/list":
        return _rpc_result(request_id, {"tools": _available_tools(principal)})
    if method == "tools/call":
        tool_name = params.get("name")
        if not isinstance(tool_name, str) or not tool_name:
            return _rpc_error(request_id, -32602, "Invalid params: tool name is required")
        if tool_name not in TOOL_NAMES:
            return _rpc_error(request_id, -32602, f"Unknown tool: {tool_name}")
        arguments = params.get("arguments")
        if arguments is None:
            arguments = {}
        if not isinstance(arguments, dict):
            return _rpc_error(request_id, -32602, "Invalid params: arguments must be an object")
        try:
            payload = _run_tool(db, principal, tool_name, arguments)
        except HTTPException as exc:
            db.rollback()
            return _rpc_result(request_id, _tool_error(str(exc.detail)))
        except ValueError as exc:
            db.rollback()
            return _rpc_result(request_id, _tool_error(str(exc)))
        return _rpc_result(request_id, _tool_success(payload))
    if method.startswith("notifications/"):
        return Response(status_code=202)
    return _rpc_error(request_id, -32601, f"Method not found: {method}")
