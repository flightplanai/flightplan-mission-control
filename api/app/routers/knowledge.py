"""Knowledge base REST endpoints with FTS5 search and relationship graph."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from .. import services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_knowledge import KnowledgeDoc
from ..schemas_knowledge import KnowledgeDocCreate, KnowledgeDocUpdate
from ..services_knowledge import (
    build_knowledge_graph,
    doc_to_dict,
    get_doc_for_principal,
    index_doc_fts,
    list_docs,
    remove_doc_fts,
    search_docs,
)

router = APIRouter(tags=["knowledge"])


def _require_visible_doc(db: Session, principal: Principal, doc_id: str) -> KnowledgeDoc:
    doc = get_doc_for_principal(db, principal, doc_id)
    if doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge document not found")
    return doc


def _require_write_access(doc: KnowledgeDoc, principal: Principal) -> None:
    if principal.kind == "agent" and doc.created_by_id != principal.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agents may only modify knowledge documents they created",
        )


# Static routes MUST be declared before /api/mc/knowledge/{doc_id}.


@router.get("/api/mc/knowledge")
def list_knowledge(
    project_id: Optional[str] = Query(default=None, max_length=36),
    q: Optional[str] = Query(default=None, max_length=2000),
    limit: int = Query(default=50, ge=1, le=50),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    if project_id is not None:
        services.get_project_for_principal(db, principal, project_id)
    if q and q.strip():
        items = search_docs(db, principal, q, project_id=project_id, limit=limit)
    else:
        items = list_docs(db, principal, project_id=project_id, limit=limit)
    return {"items": items, "total": len(items)}


@router.post("/api/mc/knowledge", status_code=status.HTTP_201_CREATED)
def create_knowledge(
    payload: KnowledgeDocCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:write")
    if principal.kind == "agent" and payload.project_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agents must create knowledge in a member project (project_id required)",
        )
    if payload.project_id is not None:
        services.get_project_for_principal(db, principal, payload.project_id)

    doc = KnowledgeDoc(
        project_id=payload.project_id,
        title=payload.title,
        body_markdown=payload.body_markdown,
        tags=list(payload.tags or []),
        created_by_type=principal.kind,
        created_by_id=principal.id,
    )
    db.add(doc)
    db.flush()
    index_doc_fts(db, doc)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="knowledge.created",
        target_type="knowledge_doc",
        target_id=doc.id,
        summary=f"Created knowledge doc: {doc.title[:120]}",
        metadata={"project_id": doc.project_id},
    )
    db.commit()
    db.refresh(doc)
    return doc_to_dict(doc)


@router.get("/api/mc/knowledge/search")
def search_knowledge(
    q: str = Query(default="", max_length=2000),
    project_id: Optional[str] = Query(default=None, max_length=36),
    limit: int = Query(default=20, ge=1, le=50),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    items = search_docs(db, principal, q, project_id=project_id, limit=limit)
    return {"items": items, "total": len(items)}


@router.get("/api/mc/knowledge-graph")
def knowledge_graph(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    return build_knowledge_graph(db, principal)


@router.get("/api/mc/knowledge/{doc_id}")
def get_knowledge(
    doc_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:read")
    doc = _require_visible_doc(db, principal, doc_id)
    return doc_to_dict(doc)


@router.patch("/api/mc/knowledge/{doc_id}")
def update_knowledge(
    doc_id: str,
    payload: KnowledgeDocUpdate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    require_scope(principal, "tasks:write")
    doc = _require_visible_doc(db, principal, doc_id)
    _require_write_access(doc, principal)

    updates = payload.model_dump(exclude_unset=True)
    for field in ("title", "body_markdown", "tags"):
        value = updates.get(field)
        if value is not None:
            setattr(doc, field, value)
    doc.updated_at = utcnow()
    db.flush()
    index_doc_fts(db, doc)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="knowledge.updated",
        target_type="knowledge_doc",
        target_id=doc.id,
        summary=f"Updated knowledge doc: {doc.title[:120]}",
        metadata={"fields": sorted(k for k in updates if updates[k] is not None)},
    )
    db.commit()
    db.refresh(doc)
    return doc_to_dict(doc)


@router.delete("/api/mc/knowledge/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_knowledge(
    doc_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Response:
    require_scope(principal, "tasks:write")
    doc = _require_visible_doc(db, principal, doc_id)
    _require_write_access(doc, principal)

    title = doc.title[:120]
    db.delete(doc)
    remove_doc_fts(db, doc_id)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="knowledge.deleted",
        target_type="knowledge_doc",
        target_id=doc_id,
        summary=f"Deleted knowledge doc: {title}",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
