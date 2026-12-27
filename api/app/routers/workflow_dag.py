"""Visual Pipeline DAG canvas endpoints (W35). Human users only (agents -> 403).

Static routes (`/templates`, `/validate`, `/save`, `/run`, `/runs`) are declared
before parameter routes (`/templates/{template_id}`, `/runs/{run_id}`).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import events, models
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..models import utcnow
from ..models_pipelines import PipelineRun, PipelineRunStep, PipelineTemplate
from ..models_workflow_dag import WorkflowDagSpec
from ..schemas_workflow_dag import (
    DagRunRequest,
    DagSaveRequest,
    DagValidateRequest,
)
from ..services_pipelines import StepValidationError, validate_steps
from ..services_workflow_dag import (
    DAG_TEMPLATE_MODE,
    analyze_dag,
    build_nodes_meta,
    build_template_steps,
    create_dag_run,
    ensure_hooks_registered,
    hydrate_nodes,
    reconcile_dag_run_conditions,
)

router = APIRouter(tags=["workflow_dag"])


def _human_user(principal: Principal = Depends(get_principal)) -> Principal:
    ensure_hooks_registered()
    if principal.kind != "user":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Human user required"
        )
    return principal


def _iso(dt: Any) -> Optional[str]:
    return dt.isoformat() if dt is not None else None


def _load_spec(db: Session, template_id: str) -> Optional[WorkflowDagSpec]:
    return db.scalar(
        select(WorkflowDagSpec).where(WorkflowDagSpec.template_id == template_id)
    )


def _step_kind(step_key: str, meta_map: Dict[str, Dict[str, Any]]) -> str:
    m = meta_map.get(step_key) or {}
    return m.get("kind") if m.get("kind") in ("task", "approval") else "task"


def _run_step_payload(steps: List[PipelineRunStep], meta_map: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [
        {
            "step_id": s.id,
            "step_key": s.step_key,
            "title": s.title,
            "status": s.status,
            "task_id": s.task_id,
            "kind": _step_kind(s.step_key, meta_map),
            "position": s.position,
        }
        for s in steps
    ]


def _run_edges(steps: List[PipelineRunStep]) -> List[Dict[str, str]]:
    edges: List[Dict[str, str]] = []
    for s in steps:
        for dep in s.depends_on or []:
            pair = {"from": dep, "to": s.step_key}
            if pair not in edges:
                edges.append(pair)
    return edges


# ---------------------------------------------------------------------------
# Static routes (must precede parameter routes)


@router.get("/api/mc/workflow-dag/templates")
def list_workflow_templates(
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    templates = list(
        db.scalars(
            select(PipelineTemplate)
            .where(PipelineTemplate.archived == False)  # noqa: E712
            .order_by(PipelineTemplate.updated_at.desc(), PipelineTemplate.id.asc())
        ).all()
    )
    spec_template_ids = set(db.scalars(select(WorkflowDagSpec.template_id)).all())
    items: List[Dict[str, Any]] = []
    for tpl in templates:
        raw_steps = list(tpl.steps or [])
        try:
            steps = validate_steps(raw_steps)
        except StepValidationError:
            steps = raw_steps
        items.append(
            {
                "id": tpl.id,
                "name": tpl.name,
                "description": tpl.description or "",
                "mode": tpl.mode or "sequential",
                "steps": steps,
                "step_count": len(steps),
                "has_dag_spec": tpl.id in spec_template_ids,
                "updated_at": _iso(tpl.updated_at),
            }
        )
    return {"items": items, "total": len(items)}


@router.post("/api/mc/workflow-dag/validate")
def validate_workflow_dag(
    payload: DagValidateRequest,
    principal: Principal = Depends(_human_user),
) -> Dict[str, Any]:
    nodes = [n.model_dump() for n in payload.nodes]
    edges = (
        [e.model_dump(by_alias=True) for e in payload.edges]
        if payload.edges is not None
        else None
    )
    return analyze_dag(nodes, edges)


@router.post("/api/mc/workflow-dag/save")
def save_workflow_dag(
    payload: DagSaveRequest,
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Any:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Template name must not be empty")

    analysis = analyze_dag([n.model_dump() for n in payload.nodes])
    if not analysis["valid"]:
        # Return JSONResponse directly: main.py's HTTPException handler stringifies
        # non-str details, whereas spec requires structured detail dict.
        return JSONResponse(
            status_code=422,
            content={
                "detail": {"message": "Invalid DAG", "errors": analysis["errors"]}
            },
        )

    try:
        normalized_steps = build_template_steps(payload.nodes)
    except StepValidationError as exc:
        return JSONResponse(
            status_code=422,
            content={"detail": {"message": "Invalid DAG", "errors": [str(exc)]}},
        )

    now = utcnow()
    created = False
    if payload.template_id:
        tpl = db.get(PipelineTemplate, payload.template_id)
        if tpl is None or tpl.archived:
            raise HTTPException(
                status_code=404, detail="Pipeline template not found or archived"
            )
        tpl.name = name
        tpl.description = payload.description or ""
        tpl.steps = normalized_steps
        tpl.mode = DAG_TEMPLATE_MODE
        tpl.updated_at = now
    else:
        tpl = PipelineTemplate(
            name=name,
            description=payload.description or "",
            steps=normalized_steps,
            mode=DAG_TEMPLATE_MODE,
            archived=False,
            created_by=principal.id,
            created_at=now,
            updated_at=now,
        )
        db.add(tpl)
        db.flush()
        created = True

    nodes_meta = build_nodes_meta(
        payload.nodes, analysis["levels"], payload.nodes_meta
    )
    spec_row = _load_spec(db, tpl.id)
    if spec_row is None:
        spec_row = WorkflowDagSpec(
            template_id=tpl.id,
            nodes_meta=nodes_meta,
            created_at=now,
            updated_at=now,
        )
        db.add(spec_row)
    else:
        spec_row.nodes_meta = nodes_meta
        spec_row.updated_at = now

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="workflow_dag.saved",
        target_type="pipeline_template",
        target_id=tpl.id,
        summary=f"Workflow DAG '{tpl.name}' saved ({'created' if created else 'updated'})",
        metadata={
            "template_id": tpl.id,
            "node_count": len(nodes_meta),
            "created": created,
        },
    )
    db.commit()
    db.refresh(tpl)

    hydrated = hydrate_nodes(tpl.steps or [], nodes_meta)
    return {
        "template_id": tpl.id,
        "name": tpl.name,
        "description": tpl.description or "",
        "mode": tpl.mode,
        "steps": list(tpl.steps or []),
        "nodes": hydrated,
        "created": created,
    }


@router.post("/api/mc/workflow-dag/run")
def run_workflow_dag(
    payload: DagRunRequest,
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    tpl = db.get(PipelineTemplate, payload.template_id)
    if tpl is None or tpl.archived:
        raise HTTPException(status_code=404, detail="Pipeline template not found or archived")

    run, created_tasks = create_dag_run(
        db,
        template=tpl,
        project_id=payload.project_id,
        principal=principal,
        assignee_agent_id=payload.assignee_agent_id,
    )
    meta_map: Dict[str, Dict[str, Any]] = {}
    for n in (run.template_snapshot or {}).get("workflow_dag_nodes_meta") or []:
        meta_map[str(n.get("key"))] = n

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="workflow_dag.run_started",
        target_type="pipeline_run",
        target_id=run.id,
        summary=f"Workflow DAG run started from template '{tpl.name}'",
        metadata={
            "template_id": tpl.id,
            "project_id": run.project_id,
            "tasks_created": len(created_tasks),
        },
    )
    db.commit()
    for t in created_tasks:
        events.emit_task_updated(t)

    steps = list(
        db.scalars(
            select(PipelineRunStep)
            .where(PipelineRunStep.run_id == run.id)
            .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
        ).all()
    )
    return {
        "run_id": run.id,
        "template_id": run.template_id,
        "status": run.status,
        "steps": [
            {
                "step_key": s.step_key,
                "title": s.title,
                "status": s.status,
                "task_id": s.task_id,
                "kind": _step_kind(s.step_key, meta_map),
            }
            for s in steps
        ],
        "tasks_created": [t.id for t in created_tasks],
    }


@router.get("/api/mc/workflow-dag/runs")
def list_workflow_runs(
    template_id: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=200),
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    conditions = [
        PipelineRun.template_id.in_(select(WorkflowDagSpec.template_id))
    ]
    if template_id:
        conditions.append(PipelineRun.template_id == template_id)

    runs = list(
        db.scalars(
            select(PipelineRun)
            .where(*conditions)
            .order_by(PipelineRun.created_at.desc(), PipelineRun.id.asc())
            .limit(limit)
        ).all()
    )
    items: List[Dict[str, Any]] = []
    dirty = False
    for run in runs:
        if run.status == "active":
            reconcile_dag_run_conditions(
                db, run, actor_type=principal.kind, actor_id=principal.id
            )
            dirty = True
        steps = list(
            db.scalars(
                select(PipelineRunStep)
                .where(PipelineRunStep.run_id == run.id)
                .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
            ).all()
        )
        meta_map = {
            str(m.get("key")): m
            for m in ((run.template_snapshot or {}).get("workflow_dag_nodes_meta") or [])
        }
        items.append(
            {
                "run_id": run.id,
                "template_id": run.template_id,
                "status": run.status,
                "project_id": run.project_id,
                "created_at": _iso(run.created_at),
                "steps": _run_step_payload(steps, meta_map),
                "edges": _run_edges(steps),
            }
        )
    if dirty:
        db.commit()
    return {"items": items, "total": len(items)}


# ---------------------------------------------------------------------------
# Parameter routes (after static routes)


@router.get("/api/mc/workflow-dag/templates/{template_id}")
def get_workflow_template(
    template_id: str,
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    tpl = db.get(PipelineTemplate, template_id)
    if tpl is None:
        raise HTTPException(status_code=404, detail="Pipeline template not found")
    spec_row = _load_spec(db, tpl.id)
    nodes = hydrate_nodes(tpl.steps or [], spec_row.nodes_meta if spec_row else None)
    return {
        "template_id": tpl.id,
        "name": tpl.name,
        "description": tpl.description or "",
        "mode": tpl.mode,
        "nodes": nodes,
        "created_at": _iso(tpl.created_at),
        "updated_at": _iso(tpl.updated_at),
    }


@router.get("/api/mc/workflow-dag/runs/{run_id}")
def get_workflow_run(
    run_id: str,
    principal: Principal = Depends(_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    run = db.get(PipelineRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Pipeline run not found")
    if run.status == "active":
        reconcile_dag_run_conditions(
            db, run, actor_type=principal.kind, actor_id=principal.id
        )
        db.commit()
        db.refresh(run)

    steps = list(
        db.scalars(
            select(PipelineRunStep)
            .where(PipelineRunStep.run_id == run.id)
            .order_by(PipelineRunStep.position.asc(), PipelineRunStep.id.asc())
        ).all()
    )
    meta_map = {
        str(m.get("key")): m
        for m in ((run.template_snapshot or {}).get("workflow_dag_nodes_meta") or [])
    }
    return {
        "run_id": run.id,
        "template_id": run.template_id,
        "status": run.status,
        "project_id": run.project_id,
        "steps": _run_step_payload(steps, meta_map),
        "edges": _run_edges(steps),
    }
