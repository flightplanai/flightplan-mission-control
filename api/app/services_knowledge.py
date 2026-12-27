"""Knowledge base service: visibility, FTS5 search with LIKE fallback, and graph."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, false, or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from . import models, services
from .deps import Principal
from .models_knowledge import KnowledgeDoc
from .models_memory_models import MemoryItem

_CREATE_FTS_SQL = (
    "CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5("
    "doc_id UNINDEXED, title, body_markdown, tokenize='porter unicode61')"
)

MAX_SNIPPET_LEN = 220


def _iso(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def doc_to_dict(doc: KnowledgeDoc) -> dict:
    return {
        "id": doc.id,
        "project_id": doc.project_id,
        "title": doc.title,
        "body_markdown": doc.body_markdown,
        "tags": list(doc.tags or []),
        "created_by_type": doc.created_by_type,
        "created_by_id": doc.created_by_id,
        "created_at": _iso(doc.created_at),
        "updated_at": _iso(doc.updated_at),
    }


def doc_visibility_clause(db: Session, principal: Principal):
    """Visibility predicate on KnowledgeDoc queries.

    Human users see global docs (project_id NULL) plus docs in visible projects.
    Agent principals see ONLY docs in projects they belong to — never global docs.
    """
    project_subq = select(models.Project.id).where(services.project_visibility(principal))
    if principal.kind == "user":
        return or_(KnowledgeDoc.project_id.is_(None), KnowledgeDoc.project_id.in_(project_subq))
    member_ids = services.agent_project_ids(db, principal.id)
    if not member_ids:
        return false()
    return KnowledgeDoc.project_id.in_(member_ids)


def get_doc_for_principal(db: Session, principal: Principal, doc_id: str) -> Optional[KnowledgeDoc]:
    return db.scalar(
        select(KnowledgeDoc).where(
            KnowledgeDoc.id == doc_id,
            doc_visibility_clause(db, principal),
        )
    )


def _extract_tokens(query: str) -> List[str]:
    tokens = []
    for raw in re.findall(r"[\w-]+", query or ""):
        token = raw.strip("-")
        if token and any(ch.isalnum() for ch in token):
            tokens.append(token[:64])
        if len(tokens) >= 12:
            break
    return tokens


def _fts_match_expression(query: str) -> Optional[str]:
    tokens = _extract_tokens(query)
    if not tokens:
        return None
    return " OR ".join(f'"{tok}"*' for tok in tokens)


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def make_snippet(body: str, query: str = "", max_len: int = MAX_SNIPPET_LEN) -> str:
    """Clean plain-text substring window around the first matching token (no HTML tags)."""
    clean = re.sub(r"<[^>]*>", " ", body or "")
    clean = " ".join(clean.split())
    clean = clean.replace("<", "").replace(">", "")
    if len(clean) <= max_len:
        return clean

    lowered = clean.lower()
    first_pos: Optional[int] = None
    for token in _extract_tokens(query):
        pos = lowered.find(token.lower())
        if pos != -1 and (first_pos is None or pos < first_pos):
            first_pos = pos

    start = 0 if first_pos is None else max(0, first_pos - 40)
    end = min(len(clean), start + max_len)
    if end - start < max_len and start > 0:
        start = max(0, end - max_len)
    piece = clean[start:end].strip()
    if start > 0:
        piece = "…" + piece
    if end < len(clean):
        piece = piece + "…"
    return piece


def _ensure_fts(db: Session) -> bool:
    bind = db.get_bind()
    if bind is None or bind.dialect.name != "sqlite":
        return False
    try:
        with db.begin_nested():
            db.execute(text(_CREATE_FTS_SQL))
        return True
    except SQLAlchemyError:
        return False


def index_doc_fts(db: Session, doc: KnowledgeDoc) -> None:
    """Insert or replace a document row in knowledge_fts (best-effort, same transaction)."""
    if not _ensure_fts(db):
        return
    try:
        with db.begin_nested():
            db.execute(text("DELETE FROM knowledge_fts WHERE doc_id = :did"), {"did": doc.id})
            db.execute(
                text(
                    "INSERT INTO knowledge_fts (doc_id, title, body_markdown) "
                    "VALUES (:did, :title, :body)"
                ),
                {"did": doc.id, "title": doc.title, "body": doc.body_markdown},
            )
    except SQLAlchemyError:
        # LIKE fallback covers searches if FTS index is unavailable.
        return


def remove_doc_fts(db: Session, doc_id: str) -> None:
    if not _ensure_fts(db):
        return
    try:
        with db.begin_nested():
            db.execute(text("DELETE FROM knowledge_fts WHERE doc_id = :did"), {"did": doc_id})
    except SQLAlchemyError:
        return


def _like_search(
    db: Session,
    principal: Principal,
    query: str,
    project_id: Optional[str],
    limit: int,
) -> List[dict]:
    conditions: list = [doc_visibility_clause(db, principal)]
    if project_id is not None:
        conditions.append(KnowledgeDoc.project_id == project_id)
    stripped = (query or "").strip()
    if stripped:
        pattern = f"%{_escape_like(stripped[:100])}%"
        conditions.append(
            or_(
                KnowledgeDoc.title.ilike(pattern, escape="\\"),
                KnowledgeDoc.body_markdown.ilike(pattern, escape="\\"),
            )
        )
    docs = list(
        db.scalars(
            select(KnowledgeDoc)
            .where(*conditions)
            .order_by(KnowledgeDoc.updated_at.desc(), KnowledgeDoc.id.desc())
            .limit(limit)
        ).all()
    )
    out: List[dict] = []
    for doc in docs:
        item = doc_to_dict(doc)
        item["snippet"] = make_snippet(doc.body_markdown, query)
        out.append(item)
    return out


def search_docs(
    db: Session,
    principal: Principal,
    query: str,
    project_id: Optional[str] = None,
    limit: int = 20,
) -> list[dict]:
    """FTS5 full-text search scoped to principal-visible documents.

    Every returned dict is ``doc_to_dict(doc)`` plus a plain-text ``snippet``.
    Queries are tokenized via regex so adversarial MATCH syntax never raises 500.
    """
    try:
        effective_limit = int(limit)
    except (TypeError, ValueError):
        effective_limit = 20
    effective_limit = max(1, min(effective_limit, 50))

    if project_id is not None:
        services.get_project_for_principal(db, principal, project_id)

    match_expr = _fts_match_expression(query or "")
    if match_expr is not None and _ensure_fts(db):
        try:
            with db.begin_nested():
                rows = db.execute(
                    text(
                        "SELECT doc_id, bm25(knowledge_fts) AS rank "
                        "FROM knowledge_fts "
                        "WHERE knowledge_fts MATCH :q "
                        "ORDER BY rank ASC LIMIT :fetch_limit"
                    ),
                    {"q": match_expr, "fetch_limit": max(effective_limit * 8, 50)},
                ).all()
            ordered_ids = [row[0] for row in rows]
            if ordered_ids:
                conditions: list = [
                    KnowledgeDoc.id.in_(ordered_ids),
                    doc_visibility_clause(db, principal),
                ]
                if project_id is not None:
                    conditions.append(KnowledgeDoc.project_id == project_id)
                docs = list(db.scalars(select(KnowledgeDoc).where(*conditions)).all())
                by_id = {d.id: d for d in docs}
                results: List[dict] = []
                for did in ordered_ids:
                    doc = by_id.get(did)
                    if doc is None:
                        continue
                    item = doc_to_dict(doc)
                    item["snippet"] = make_snippet(doc.body_markdown, query)
                    results.append(item)
                    if len(results) >= effective_limit:
                        break
                if results:
                    return results
        except SQLAlchemyError:
            # Fall back cleanly to LIKE below.
            pass

    return _like_search(db, principal, query or "", project_id, effective_limit)


def list_docs(
    db: Session,
    principal: Principal,
    project_id: Optional[str] = None,
    limit: int = 100,
) -> List[dict]:
    conditions: list = [doc_visibility_clause(db, principal)]
    if project_id is not None:
        services.get_project_for_principal(db, principal, project_id)
        conditions.append(KnowledgeDoc.project_id == project_id)
    docs = list(
        db.scalars(
            select(KnowledgeDoc)
            .where(*conditions)
            .order_by(KnowledgeDoc.updated_at.desc(), KnowledgeDoc.id.desc())
            .limit(max(1, min(int(limit or 100), 500)))
        ).all()
    )
    items: List[dict] = []
    for doc in docs:
        item = doc_to_dict(doc)
        item["snippet"] = (doc.body_markdown or "")[:200]
        items.append(item)
    return items


def build_knowledge_graph(db: Session, principal: Principal) -> Dict[str, List[dict]]:
    nodes: List[dict] = []
    edges: List[dict] = []
    seen_edges: set = set()

    def add_edge(source_id: str, target_id: str, kind: str) -> None:
        key = (source_id, target_id, kind)
        if key in seen_edges:
            return
        seen_edges.add(key)
        edges.append(
            {
                "id": f"edge:{source_id}->{target_id}:{kind}",
                "source": source_id,
                "target": target_id,
                "kind": kind,
            }
        )

    projects = list(
        db.scalars(
            select(models.Project)
            .where(services.project_visibility(principal))
            .order_by(models.Project.created_at.asc(), models.Project.id.asc())
            .limit(50)
        ).all()
    )
    project_node_ids: set = set()
    for proj in projects:
        node_id = f"project:{proj.id}"
        project_node_ids.add(node_id)
        nodes.append({"id": node_id, "kind": "project", "label": proj.name, "project_id": proj.id})

    docs = list(
        db.scalars(
            select(KnowledgeDoc)
            .where(doc_visibility_clause(db, principal))
            .order_by(KnowledgeDoc.updated_at.desc(), KnowledgeDoc.id.desc())
            .limit(100)
        ).all()
    )
    for doc in docs:
        node_id = f"doc:{doc.id}"
        nodes.append(
            {
                "id": node_id,
                "kind": "doc",
                "label": doc.title,
                "project_id": doc.project_id,
            }
        )
        if doc.project_id is not None and f"project:{doc.project_id}" in project_node_ids:
            add_edge(node_id, f"project:{doc.project_id}", "in_project")
        elif doc.project_id is None and projects:
            add_edge(node_id, f"project:{projects[0].id}", "in_project")

    # Memories: agents ONLY get memories in member project IDs (never global or other projects').
    mem_conditions: list = [MemoryItem.archived.is_(False)]
    if principal.kind == "agent":
        member_ids = services.agent_project_ids(db, principal.id)
        if member_ids:
            mem_conditions.append(MemoryItem.project_id.in_(member_ids))
        else:
            mem_conditions.append(false())
    else:
        proj_subq = select(models.Project.id).where(services.project_visibility(principal))
        mem_conditions.append(or_(MemoryItem.project_id.is_(None), MemoryItem.project_id.in_(proj_subq)))

    memories = list(
        db.scalars(
            select(MemoryItem)
            .where(*mem_conditions)
            .order_by(MemoryItem.updated_at.desc(), MemoryItem.id.desc())
            .limit(60)
        ).all()
    )
    for mem in memories:
        node_id = f"mem:{mem.id}"
        label = " ".join((mem.content or "").split())[:48] or "Memory"
        nodes.append({"id": node_id, "kind": "memory", "label": label, "project_id": mem.project_id})
        if mem.project_id and f"project:{mem.project_id}" in project_node_ids:
            add_edge(node_id, f"project:{mem.project_id}", "in_project")

    from .models_governance import SkillPackage, SkillVersion

    published_exists = (
        select(SkillVersion.id)
        .where(
            and_(
                SkillVersion.package_id == SkillPackage.id,
                SkillVersion.published.is_(True),
            )
        )
        .exists()
    )
    skills = list(
        db.scalars(
            select(SkillPackage)
            .where(or_(SkillPackage.latest_published_version_id.isnot(None), published_exists))
            .order_by(SkillPackage.name.asc(), SkillPackage.id.asc())
            .limit(40)
        ).all()
    )
    for pkg in skills:
        nodes.append({"id": f"skill:{pkg.id}", "kind": "skill", "label": pkg.name})

    # Cap at 200 prioritizing projects & recent docs; drop edges to pruned nodes.
    nodes = nodes[:200]
    valid_ids = {n["id"] for n in nodes}
    edges = [e for e in edges if e["source"] in valid_ids and e["target"] in valid_ids]
    return {"nodes": nodes, "edges": edges}


__all__ = [
    "doc_to_dict",
    "doc_visibility_clause",
    "get_doc_for_principal",
    "index_doc_fts",
    "list_docs",
    "make_snippet",
    "remove_doc_fts",
    "search_docs",
    "build_knowledge_graph",
]
