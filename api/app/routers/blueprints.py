"""Agent blueprints and reversible demo fleet endpoints (W33).

All endpoints in this module are human-only: agent principals receive 403.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy.orm import Session

from .. import models
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..models_memory_models import MemoryItem
from ..models_schedules import Schedule
from ..schemas_blueprints import DemoSeedRequest, DeployBlueprintRequest
from ..services_blueprints import (
    DEFAULT_MODEL_PROVIDER,
    _unique_agent_name,
    _unique_project_slug,
    blueprint_summaries,
    default_model_id,
    demo_seed_status,
    get_blueprint,
    remove_demo_fleet,
    seed_demo_fleet,
)
from ..services_schedules import compute_next_run

router = APIRouter(tags=["blueprints"])


def _require_human(principal: Principal) -> None:
    if principal.kind != "user":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Human user required")


@router.get("/api/mc/blueprints")
def list_blueprints(
    principal: Principal = Depends(get_principal),
) -> Dict[str, Any]:
    _require_human(principal)
    items = blueprint_summaries()
    return {"items": items, "total": len(items)}


@router.post(
    "/api/mc/blueprints/{key}/deploy",
    status_code=status.HTTP_201_CREATED,
)
def deploy_blueprint(
    key: str,
    payload: DeployBlueprintRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human(principal)
    bp = get_blueprint(key)
    if bp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Blueprint not found")

    project_created = False
    if payload.project_id:
        project = db.get(models.Project, payload.project_id)
        if project is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    else:
        name = (payload.new_project_name or "").strip()
        if not name:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Project name required")
        project = models.Project(
            name=name[:200],
            slug=_unique_project_slug(db, name),
            description=f"Project created from the {bp['name']} blueprint ({bp['key']}).",
            require_review=False,
            auto_dispatch=True,
        )
        db.add(project)
        db.flush()
        project_created = True

    agent_name = _unique_agent_name(db, payload.name_override or bp["name"])
    agent = models.Agent(
        name=agent_name,
        role="worker",
        description=bp["tagline"],
        status="offline",
        model_provider=DEFAULT_MODEL_PROVIDER,
        model_id=default_model_id(),
        scopes=list(bp["scopes"]),
    )
    agent.projects = [project]
    db.add(agent)
    db.flush()

    task_ids: List[str] = []
    if payload.with_starter_tasks:
        prefix = (
            f"[{bp['name']} playbook] {bp['tagline']} "
            "Follow your project playbook memory and request human approval for risky steps.\n\n"
        )
        for sample in bp["sample_tasks"]:
            task = models.Task(
                project_id=project.id,
                title=sample["title"][:300],
                description=prefix + sample["description"],
                status="queued",
                priority=sample["priority"],
                assignee_agent_id=agent.id,
                created_by=principal.id,
            )
            db.add(task)
            db.flush()
            task_ids.append(task.id)

    schedule_id: Optional[str] = None
    if payload.with_schedule:
        sched_spec = bp["starter_schedule"]
        next_run_at = compute_next_run(
            sched_spec["cron_expr"], None, tz_name=sched_spec.get("timezone") or "UTC"
        )
        schedule = Schedule(
            project_id=project.id,
            name=sched_spec["name"],
            prompt=sched_spec["prompt"],
            assignee_agent_id=agent.id,
            cron_expr=sched_spec["cron_expr"],
            interval_minutes=None,
            timezone=sched_spec.get("timezone") or "UTC",
            priority="normal",
            enabled=True,
            next_run_at=next_run_at,
        )
        db.add(schedule)
        db.flush()
        schedule_id = schedule.id

    memory_created = False
    if payload.seed_instructions_memory:
        memory = MemoryItem(
            kind="preference",
            project_id=project.id,
            content=f"{bp['name']} operating playbook:\n\n{bp['instructions']}"[:2000],
            tags=["blueprint", bp["key"]],
            pinned=True,
            archived=False,
            source=f"blueprint:{bp['key']}",
            created_by=principal.id,
        )
        db.add(memory)
        db.flush()
        memory_created = True

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="blueprint.deployed",
        target_type="agent",
        target_id=agent.id,
        summary=f"Deployed blueprint '{bp['key']}' as agent '{agent.name}'",
        metadata={"blueprint": key, "project_id": project.id},
    )
    db.commit()

    return {
        "blueprint_key": key,
        "agent": {
            "id": agent.id,
            "name": agent.name,
            "role": agent.role,
            "scopes": list(agent.scopes or []),
            "model_id": agent.model_id,
            "status": agent.status,
            "project_ids": [p.id for p in agent.projects],
        },
        "project_id": project.id,
        "project_created": project_created,
        "tasks_created": len(task_ids),
        "task_ids": task_ids,
        "schedule_created": schedule_id is not None,
        "schedule_id": schedule_id,
        "memory_created": memory_created,
    }


@router.get("/api/mc/demo-seed/status")
def get_demo_seed_status(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human(principal)
    return demo_seed_status(db)


@router.post("/api/mc/demo-seed")
def post_demo_seed(
    payload: Optional[DemoSeedRequest] = Body(default=None),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human(principal)
    reset = bool(payload.reset) if payload is not None else False
    return seed_demo_fleet(db, principal, reset=reset)


@router.delete("/api/mc/demo-seed")
def delete_demo_seed(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_human(principal)
    return remove_demo_fleet(db, principal)
