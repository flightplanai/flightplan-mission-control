"""Cross-framework connector pairing and adapter manifest endpoints.

``POST /api/mc/connect`` is a public, single-use pairing-code exchange that
reuses the atomic claim implementation in ``routers.pairing``. Raw tokens are
returned only in the immediate response and never audited or logged.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import ValidationError
from sqlalchemy.orm import Session

from .. import models, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..routers.pairing import INVALID_CODE_DETAIL, claim_enrollment_code
from ..schemas_pairing import EnrollmentClaimRequest
from ..schemas_connectors import ConnectRequest, ConnectResponse

router = APIRouter(tags=["connectors"])

ADAPTER_FRAMEWORKS = [
    {
        "id": "custom",
        "label": "Custom Python / TypeScript worker",
        "runtime": "python",
        "install_hint": "pip install ./sdk/python",
        "example_file": "docs/cross-framework-sdk.md",
        "description": "Zero-dependency Python worker loop with heartbeat, task claiming and result reporting.",
    },
    {
        "id": "crewai",
        "label": "CrewAI",
        "runtime": "python",
        "install_hint": "pip install ./sdk/python crewai",
        "example_file": "docs/cross-framework-sdk.md",
        "description": "Pair a CrewAI crew with FlightPlan tasks via crewai_task_hook and register_with_crew.",
    },
    {
        "id": "langgraph",
        "label": "LangGraph",
        "runtime": "python",
        "install_hint": "pip install ./sdk/python langgraph",
        "example_file": "docs/cross-framework-sdk.md",
        "description": "Wrap any LangGraph node with FlightPlan heartbeat and progress tracking via langgraph_node.",
    },
    {
        "id": "autogen",
        "label": "AutoGen",
        "runtime": "python",
        "install_hint": "pip install ./sdk/python pyautogen",
        "example_file": "docs/cross-framework-sdk.md",
        "description": "Run AutoGen responders on claimed FlightPlan tasks with AutoGenBridge.",
    },
    {
        "id": "openclaw",
        "label": "OpenClaw",
        "runtime": "typescript",
        # Local checkout path only: @flightplan/fmc-sdk is not published on npm
        # and directing operators to fetch it would enable dependency confusion.
        "install_hint": "npm install ./sdk/typescript (from the repository checkout)",
        "example_file": "docs/cross-framework-sdk.md",
        "description": "Bridge OpenClaw gateway envelopes to Mission Control via OpenClawBridge in Python or TypeScript.",
    },
]


@router.get("/api/mc/adapters/manifest")
def get_adapters_manifest(principal: Principal = Depends(get_principal)) -> dict:
    del principal  # Authentication only; manifest is identical for users and agents.
    return {
        "version": 1,
        "frameworks": [dict(entry) for entry in ADAPTER_FRAMEWORKS],
        "endpoints": {
            "connect": "/api/mc/connect",
            "heartbeat": "/api/mc/agents/{agent_id}/heartbeat",
            "claim_next": "/api/mc/tasks/claim-next",
            "task_update": "/api/mc/tasks/{task_id}",
            "usage_events": "/api/mc/usage/events",
        },
    }


@router.post("/api/mc/connect", response_model=ConnectResponse)
def connect_with_pairing_code(
    payload: ConnectRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> ConnectResponse:
    try:
        claim_payload = EnrollmentClaimRequest(code=payload.code, name=payload.name)
        claimed = claim_enrollment_code(request, claim_payload, db)
    except ValidationError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=INVALID_CODE_DETAIL,
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    except HTTPException as exc:
        if exc.status_code in (400, 401, 404):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=INVALID_CODE_DETAIL,
                headers={"WWW-Authenticate": "Bearer"},
            ) from None
        raise

    agent = db.get(models.Agent, claimed.agent_id)
    agent_name = agent.name if agent is not None else (payload.name or "Paired agent")
    scopes = list(agent.scopes or []) if agent is not None else []
    project_ids = sorted(services.agent_project_ids(db, claimed.agent_id))

    record_audit(
        db,
        actor_type="agent",
        actor_id=claimed.agent_id,
        action="connector.paired",
        target_type="agent",
        target_id=claimed.agent_id,
        summary=f"Agent '{agent_name}' connected via {payload.framework} connector",
        metadata={"framework": payload.framework, "agent_id": claimed.agent_id},
    )
    db.commit()

    return ConnectResponse(
        token=claimed.token,
        agent_id=claimed.agent_id,
        name=agent_name,
        scopes=scopes,
        project_ids=project_ids,
        framework=payload.framework,
        urls={
            "heartbeat": f"/api/mc/agents/{claimed.agent_id}/heartbeat",
            "claim_next": "/api/mc/tasks/claim-next",
            "tasks": "/api/mc/tasks",
            "mcp": "/api/mc/mcp",
        },
    )
