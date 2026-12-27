"""Server-Sent Events (SSE) stream endpoints for operators and agents."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from .. import events, models
from ..deps import Principal, get_db, get_principal, require_scope

router = APIRouter(prefix="/api/mc", tags=["events"])

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.get("/events/stream")
async def operator_event_stream(
    request: Request,
    principal: Principal = Depends(get_principal),
) -> StreamingResponse:
    require_scope(principal, "messages:read")
    if principal.kind != "user":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operator session required for the panel event stream",
        )
    sub = events.subscribe(kind="operator")
    generator = events.sse_event_generator(sub, request=request)
    return StreamingResponse(generator, media_type="text/event-stream", headers=dict(SSE_HEADERS))


@router.get("/agents/{agent_id}/events")
async def agent_event_stream(
    agent_id: str,
    request: Request,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    require_scope(principal, "messages:read")
    if principal.kind == "agent" and principal.id != agent_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agent tokens may only subscribe to their own event stream",
        )
    if db.get(models.Agent, agent_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    sub = events.subscribe(kind="agent", agent_id=agent_id)
    generator = events.sse_event_generator(sub, request=request)
    return StreamingResponse(generator, media_type="text/event-stream", headers=dict(SSE_HEADERS))
