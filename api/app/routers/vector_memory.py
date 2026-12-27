"""Hybrid local memory & knowledge retrieval endpoints (W36)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..deps import Principal, get_db, get_principal, require_scope
from ..schemas_vector_memory import (
    VectorReindexOut,
    VectorReindexRequest,
    VectorSearchOut,
    VectorStatusOut,
)
from ..services_vector_memory import reindex_all, search, status_for_principal

router = APIRouter(tags=["vector_memory"])


@router.get("/api/mc/memory/vector/status", response_model=VectorStatusOut)
def get_vector_status(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    return status_for_principal(db, principal)


@router.post("/api/mc/memory/vector/reindex", response_model=VectorReindexOut)
def post_vector_reindex(
    payload: Optional[VectorReindexRequest] = Body(default=None),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    if principal.kind != "user":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Human user required",
        )
    req = payload or VectorReindexRequest()
    return reindex_all(db, principal, source=req.source)


@router.get("/api/mc/memory/vector/search", response_model=VectorSearchOut)
def get_vector_search(
    q: str = Query(..., min_length=1, max_length=300),
    project_id: Optional[str] = Query(default=None, max_length=64),
    source: str = Query(default="all", pattern="^(all|memory|knowledge)$"),
    mode: str = Query(default="hybrid", pattern="^(hybrid|fts|vector)$"),
    limit: int = Query(default=8, ge=1, le=50),
    vector_weight: float = Query(default=0.5, ge=0.0, le=1.0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    return search(
        db,
        principal,
        q=q,
        project_id=project_id,
        source=source,
        mode=mode,
        limit=limit,
        vector_weight=vector_weight,
    )
