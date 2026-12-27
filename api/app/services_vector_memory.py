"""Offline hybrid retrieval: SQLite FTS5 bm25 + local feature-hashing vectors.

Vectors are 256-dim deterministic lexical/character-feature hashes (unigrams,
character 4-grams, and adjacent token bigrams hashed with blake2b and L2
normalized). They are NOT neural transformer embeddings: zero downloads, zero
network calls, deterministic across processes.

Every scoring pass filters SQL rows by caller-authorized projects BEFORE any
vector is unpacked or scored. Lexical BM25 scores come from a throwaway
``sqlite3.connect(":memory:")`` FTS5 virtual table populated ONLY with the
caller's already-authorized candidate rows.
"""

from __future__ import annotations

import hashlib
import math
import re
import sqlite3
import struct
from dataclasses import dataclass
from datetime import datetime
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy import and_, false, func, or_, select
from sqlalchemy.orm import Session
from fastapi import HTTPException

from . import models, services, services_knowledge
from .audit import record_audit
from .deps import Principal
from .models import utcnow
from .models_knowledge import KnowledgeDoc
from .models_memory_models import MemoryItem
from .models_vector_memory import VectorEmbedding

DIM = 256
BACKEND = "local-hash"
MODE_WEIGHTS = {"fts": 0.5, "vector": 0.5}
MAX_CANDIDATES = 500
UPSERT_BATCH = 200
MAX_EXCERPT_LEN = 240

STOPWORDS = frozenset(
    {
        "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "by",
        "for", "with", "from", "is", "are", "was", "were", "be", "been", "being",
        "it", "this", "that", "these", "those", "as", "into", "about", "over",
        "under", "we", "you", "our", "your", "they", "them", "their", "i", "my",
        "he", "she", "his", "her", "its", "if", "then", "so", "not",
    }
)

_VECTOR_WEIGHT = 1.0
_CHAR4_WEIGHT = 0.35
_BIGRAM_WEIGHT = 0.6


# ---------------------------------------------------------------------------
# Pure vectorizer helpers
# ---------------------------------------------------------------------------


def normalize_text(text: str) -> str:
    return " ".join((text or "").lower().split())


def compute_text_hash(text: str) -> str:
    return hashlib.sha256(normalize_text(text).encode("utf-8")).hexdigest()


def embed_text(text: str, dim: int = DIM) -> List[float]:
    """Compute a deterministic L2-normalized feature-hashing vector."""
    words = [w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in STOPWORDS]
    features: List[Tuple[str, float]] = []
    for w in words:
        features.append(("w:" + w, _VECTOR_WEIGHT))
        if len(w) >= 4:
            for i in range(len(w) - 3):
                features.append(("c:" + w[i : i + 4], _CHAR4_WEIGHT))
    for a, b in zip(words, words[1:]):
        features.append((f"b:{a}_{b}", _BIGRAM_WEIGHT))

    vec = [0.0] * dim
    for feature, weight in features:
        digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if digest[4] % 2 == 0 else -1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0.0:
        vec = [v / norm for v in vec]
    return vec


# Backwards-friendly aliases for callers that prefer other naming conventions.
vectorize_text = embed_text
vectorize = embed_text
text_hash = compute_text_hash


def pack_vector(vec: Sequence[float]) -> bytes:
    return struct.pack(f"<{len(vec)}f", *vec)


def unpack_vector(blob: bytes, dim: int = DIM) -> List[float]:
    return list(struct.unpack(f"<{dim}f", blob))


def cosine_sim(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    return max(-1.0, min(1.0, dot))


# ---------------------------------------------------------------------------
# Candidate model & visibility-scoped SQL queries
# ---------------------------------------------------------------------------


@dataclass
class Candidate:
    source_type: str  # "memory" | "knowledge"
    entity_id: str
    project_id: Optional[str]
    title: str
    body: str
    embed_text_value: str
    kind: str
    updated_at: Optional[datetime]

    @property
    def key(self) -> Tuple[str, str]:
        return (self.source_type, self.entity_id)

    @property
    def lex_key(self) -> str:
        return f"{self.source_type}:{self.entity_id}"


def _timestamp(dt: Optional[datetime]) -> float:
    if dt is None:
        return 0.0
    try:
        return dt.timestamp()
    except (OSError, OverflowError, ValueError):
        return 0.0


def _authorize_project_filter(
    db: Session, principal: Principal, project_id: Optional[str], allowed: set[str]
) -> None:
    """Validate explicit project_id param or raise 404 (non-disclosure)."""
    if project_id is None:
        return
    if principal.kind == "agent" and project_id not in allowed:
        raise HTTPException(status_code=404, detail="Project not found")
    services.get_project_for_principal(db, principal, project_id)


def allowed_project_ids(db: Session, principal: Principal) -> set[str]:
    if principal.kind == "agent":
        return set(services.agent_project_ids(db, principal.id))
    return set(db.scalars(select(models.Project.id)).all())


def _memory_visibility(db: Session, principal: Principal, allowed: set[str]):
    if principal.kind == "agent":
        if not allowed:
            return false()
        return MemoryItem.project_id.in_(allowed)
    # Human: global memories plus every project memory.
    return or_(MemoryItem.project_id.is_(None), MemoryItem.project_id.in_(allowed))


def _knowledge_visibility(db: Session, principal: Principal):
    # Reuses the exact visibility predicate of GET /api/mc/knowledge.
    return services_knowledge.doc_visibility_clause(db, principal)


def fetch_candidates(
    db: Session,
    principal: Principal,
    *,
    project_id: Optional[str] = None,
    source: str = "all",
    limit: int = MAX_CANDIDATES,
) -> List[Candidate]:
    """Query visible, non-archived source rows filtered in SQL before scoring."""
    allowed = allowed_project_ids(db, principal)
    _authorize_project_filter(db, principal, project_id, allowed)

    items: List[Candidate] = []
    if source in ("all", "memory"):
        mem_conds = [
            MemoryItem.archived.is_(False),
            func.coalesce(MemoryItem.content, "") != "",
            _memory_visibility(db, principal, allowed),
        ]
        if project_id is not None:
            mem_conds.append(MemoryItem.project_id == project_id)
        mem_rows = list(
            db.scalars(
                select(MemoryItem)
                .where(*mem_conds)
                .order_by(MemoryItem.updated_at.desc(), MemoryItem.id.asc())
                .limit(limit)
            ).all()
        )
        for m in mem_rows:
            content = (m.content or "").strip()
            title = " ".join(content.split())[:80] or "Memory"
            items.append(
                Candidate(
                    source_type="memory",
                    entity_id=m.id,
                    project_id=m.project_id,
                    title=title,
                    body=content,
                    embed_text_value=content,
                    kind=m.kind or "context",
                    updated_at=m.updated_at,
                )
            )

    if source in ("all", "knowledge"):
        doc_conds = [
            _knowledge_visibility(db, principal),
            or_(
                func.coalesce(KnowledgeDoc.title, "") != "",
                func.coalesce(KnowledgeDoc.body_markdown, "") != "",
            ),
        ]
        if project_id is not None:
            doc_conds.append(KnowledgeDoc.project_id == project_id)
        doc_rows = list(
            db.scalars(
                select(KnowledgeDoc)
                .where(*doc_conds)
                .order_by(KnowledgeDoc.updated_at.desc(), KnowledgeDoc.id.asc())
                .limit(limit)
            ).all()
        )
        for d in doc_rows:
            body = (d.body_markdown or "").strip()
            embed_text = f"{d.title}\n{body}" if body else d.title
            items.append(
                Candidate(
                    source_type="knowledge",
                    entity_id=d.id,
                    project_id=d.project_id,
                    title=d.title,
                    body=body,
                    embed_text_value=embed_text,
                    kind="doc",
                    updated_at=d.updated_at,
                )
            )

    items.sort(key=lambda c: (-_timestamp(c.updated_at), c.source_type, c.entity_id))
    return items[:limit]


def _load_existing_embeddings(
    db: Session, keys: Iterable[Tuple[str, str]]
) -> Dict[Tuple[str, str], VectorEmbedding]:
    key_list = list(keys)
    out: Dict[Tuple[str, str], VectorEmbedding] = {}
    for i in range(0, len(key_list), UPSERT_BATCH):
        chunk = key_list[i : i + UPSERT_BATCH]
        mem_ids = [eid for st, eid in chunk if st == "memory"]
        doc_ids = [eid for st, eid in chunk if st == "knowledge"]
        conds = []
        if mem_ids:
            conds.append(and_(VectorEmbedding.source_type == "memory", VectorEmbedding.entity_id.in_(mem_ids)))
        if doc_ids:
            conds.append(
                and_(VectorEmbedding.source_type == "knowledge", VectorEmbedding.entity_id.in_(doc_ids))
            )
        if not conds:
            continue
        rows = db.scalars(select(VectorEmbedding).where(or_(*conds))).all()
        for r in rows:
            out[(r.source_type, r.entity_id)] = r
    return out


def _upsert_missing_or_stale(
    db: Session,
    candidates: Sequence[Candidate],
    existing: Dict[Tuple[str, str], VectorEmbedding],
) -> Tuple[int, int]:
    """Return (inserted, recomputed_existing). Never deletes rows."""
    inserted = 0
    updated = 0
    now = utcnow()
    for start in range(0, len(candidates), UPSERT_BATCH):
        for c in candidates[start : start + UPSERT_BATCH]:
            th = compute_text_hash(c.embed_text_value)
            row = existing.get(c.key)
            if row is not None and row.text_hash == th and row.dim == DIM:
                continue
            packed = pack_vector(embed_text(c.embed_text_value, DIM))
            if row is None:
                row = VectorEmbedding(
                    source_type=c.source_type,
                    entity_id=c.entity_id,
                    project_id=c.project_id,
                    text_hash=th,
                    dim=DIM,
                    vector=packed,
                    created_at=now,
                    updated_at=now,
                )
                db.add(row)
                inserted += 1
            else:
                row.project_id = c.project_id
                row.text_hash = th
                row.dim = DIM
                row.vector = packed
                row.updated_at = now
                updated += 1
        db.flush()
    return inserted, updated


# ---------------------------------------------------------------------------
# Public status, reindex, and search operations
# ---------------------------------------------------------------------------


def status_for_principal(db: Session, principal: Principal) -> dict:
    visible_keys: set[Tuple[str, str]] = set()
    for mid, content, archived in db.execute(
        select(MemoryItem.id, MemoryItem.content, MemoryItem.archived).where(
            _memory_visibility(db, principal, allowed_project_ids(db, principal))
        )
    ).all():
        if not archived and (content or "").strip():
            visible_keys.add(("memory", mid))
    for did, title, body in db.execute(
        select(KnowledgeDoc.id, KnowledgeDoc.title, KnowledgeDoc.body_markdown).where(
            _knowledge_visibility(db, principal)
        )
    ).all():
        if (title or "").strip() or (body or "").strip():
            visible_keys.add(("knowledge", did))
    indexed_count = 0
    if visible_keys:
        rows = db.execute(select(VectorEmbedding.source_type, VectorEmbedding.entity_id)).all()
        for st, eid in rows:
            if (st, eid) in visible_keys:
                indexed_count += 1
    return {
        "indexed_count": indexed_count,
        "backend": BACKEND,
        "dim": DIM,
        "mode_weights": dict(MODE_WEIGHTS),
    }


def reindex_all(db: Session, principal: Principal, source: str = "all") -> dict:
    """Full workspace reindex (caller must be human user). Cleans stale rows only."""
    candidates: List[Candidate] = []
    source_types: List[str] = []
    if source in ("all", "memory"):
        source_types.append("memory")
        for m in db.scalars(
            select(MemoryItem)
            .where(MemoryItem.archived.is_(False), func.coalesce(MemoryItem.content, "") != "")
            .order_by(MemoryItem.id.asc())
        ).all():
            content = (m.content or "").strip()
            candidates.append(
                Candidate(
                    source_type="memory",
                    entity_id=m.id,
                    project_id=m.project_id,
                    title=" ".join(content.split())[:80] or "Memory",
                    body=content,
                    embed_text_value=content,
                    kind=m.kind or "context",
                    updated_at=m.updated_at,
                )
            )
    if source in ("all", "knowledge"):
        source_types.append("knowledge")
        for d in db.scalars(
            select(KnowledgeDoc)
            .where(
                or_(
                    func.coalesce(KnowledgeDoc.title, "") != "",
                    func.coalesce(KnowledgeDoc.body_markdown, "") != "",
                )
            )
            .order_by(KnowledgeDoc.id.asc())
        ).all():
            body = (d.body_markdown or "").strip()
            candidates.append(
                Candidate(
                    source_type="knowledge",
                    entity_id=d.id,
                    project_id=d.project_id,
                    title=d.title,
                    body=body,
                    embed_text_value=f"{d.title}\n{body}" if body else d.title,
                    kind="doc",
                    updated_at=d.updated_at,
                )
            )

    existing = _load_existing_embeddings(db, [c.key for c in candidates])
    inserted, updated = _upsert_missing_or_stale(db, candidates, existing)

    desired_keys = {c.key for c in candidates}
    removed = 0
    stale_rows = db.scalars(
        select(VectorEmbedding).where(VectorEmbedding.source_type.in_(source_types))
    ).all()
    for row in stale_rows:
        if (row.source_type, row.entity_id) not in desired_keys:
            db.delete(row)
            removed += 1

    unchanged = len(candidates) - inserted - updated
    indexed_total = len(candidates)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="vector.reindexed",
        target_type="vector_index",
        target_id=None,
        summary=f"Reindexed {indexed_total} local vectors ({source})",
        metadata={"source": source, "indexed": indexed_total, "removed": removed},
    )
    db.commit()
    return {
        "indexed": indexed_total,
        "updated": inserted + updated,
        "unchanged": unchanged,
        "removed": removed,
        "backend": BACKEND,
        "dim": DIM,
    }


def _fts_query(q: str) -> Optional[str]:
    """Build a syntax-safe FTS5 MATCH expression: '"tok"* OR ...'."""
    seen: set[str] = set()
    tokens: List[str] = []
    for tok in re.findall(r"[a-zA-Z0-9_]+", q or ""):
        low = tok.lower()
        if low in seen:
            continue
        seen.add(low)
        tokens.append(tok)
        if len(tokens) >= 32:
            break
    if not tokens:
        return None
    return " OR ".join(f'"{t}"*' for t in tokens)


def _token_overlap_scores(candidates: Sequence[Candidate], query: str) -> Dict[str, float]:
    """Fallback lexical score: fraction of query word tokens present in doc."""
    tokens = {t.lower() for t in re.findall(r"\w+", query or "", flags=re.UNICODE) if t.strip()}
    scores: Dict[str, float] = {}
    if not tokens:
        return scores
    for c in candidates:
        hay = f"{c.title}\n{c.body}".lower()
        hits = sum(1 for t in tokens if t in hay)
        if hits:
            scores[c.lex_key] = hits / len(tokens)
    return scores


def compute_fts_scores(candidates: Sequence[Candidate], query: str) -> Dict[str, float]:
    """Genuine SQLite FTS5 bm25() lexical scores over ONLY `candidates`.

    Uses an isolated in-memory SQLite database per search. Returns scores in
    [0, 1] normalized so the best matching document scores 1.0.
    """
    if not candidates:
        return {}
    match_expr = _fts_query(query)
    if match_expr is None:
        return _token_overlap_scores(candidates, query)

    raw: Dict[str, float] = {}
    try:
        conn = sqlite3.connect(":memory:")
        try:
            conn.execute(
                "CREATE VIRTUAL TABLE docs USING fts5("
                "source_id UNINDEXED, title, body, tokenize='porter')"
            )
            conn.executemany(
                "INSERT INTO docs (source_id, title, body) VALUES (?, ?, ?)",
                [(c.lex_key, c.title, c.body[:50000]) for c in candidates],
            )
            rows = conn.execute(
                "SELECT source_id, bm25(docs, 10.0, 1.0) AS rank "
                "FROM docs WHERE docs MATCH ?",
                (match_expr,),
            ).fetchall()
        finally:
            conn.close()
        for source_id, rank in rows:
            neg = max(0.0, -(float(rank) if rank is not None else 0.0))
            raw[str(source_id)] = 1.0 / (1.0 + neg)
    except sqlite3.OperationalError:
        return _token_overlap_scores(candidates, query)

    max_score = max(raw.values(), default=0.0)
    if max_score <= 0.0:
        return {}
    return {k: v / max_score for k, v in raw.items()}


def make_excerpt(text: str, query: str, max_len: int = MAX_EXCERPT_LEN) -> str:
    """Plain-text ~240-char excerpt centered on first query term match."""
    clean = " ".join((text or "").split()).replace("<", "").replace(">", "").lstrip("#").strip()
    if len(clean) <= max_len:
        return clean
    lowered = clean.lower()
    first_pos: Optional[int] = None
    for tok in re.findall(r"\w+", query or "")[:12]:
        pos = lowered.find(tok.lower())
        if pos != -1 and (first_pos is None or pos < first_pos):
            first_pos = pos
    window = max_len - 4
    start = 0 if first_pos is None else max(0, first_pos - 40)
    start = min(start, max(0, len(clean) - window))
    end = min(len(clean), start + window)
    piece = clean[start:end].strip()
    if start > 0 and len(piece) + 1 <= max_len:
        piece = "…" + piece
    if end < len(clean) and len(piece) + 1 <= max_len:
        piece = piece + "…"
    return piece[:max_len]


def search(
    db: Session,
    principal: Principal,
    *,
    q: str,
    project_id: Optional[str] = None,
    source: str = "all",
    mode: str = "hybrid",
    limit: int = 8,
    vector_weight: float = 0.5,
) -> dict:
    """Hybrid search over caller-visible candidates with pre-scoring isolation."""
    candidates = fetch_candidates(
        db, principal, project_id=project_id, source=source, limit=MAX_CANDIDATES
    )
    if not candidates:
        return {
            "query": q,
            "mode": mode,
            "vector_weight": vector_weight,
            "total": 0,
            "results": [],
        }

    # Auto-index ONLY missing/stale embeddings for these authorized candidates.
    # Never delete embeddings here (other projects' rows stay untouched).
    existing = _load_existing_embeddings(db, [c.key for c in candidates])
    inserted, updated = _upsert_missing_or_stale(db, candidates, existing)
    if inserted or updated:
        db.commit()

    embeddings = _load_existing_embeddings(db, [c.key for c in candidates])
    query_vec = embed_text(q, DIM)
    fts_scores = compute_fts_scores(candidates, q) if mode in ("hybrid", "fts") else {}

    project_ids = {c.project_id for c in candidates if c.project_id}
    name_map: Dict[str, str] = {}
    if project_ids:
        for pid, pname in db.execute(
            select(models.Project.id, models.Project.name).where(models.Project.id.in_(project_ids))
        ).all():
            name_map[pid] = pname

    w = max(0.0, min(1.0, float(vector_weight)))
    scored: List[Tuple[float, float, float, Candidate, float]] = []
    for c in candidates:
        vrow = embeddings.get(c.key)
        doc_vec = unpack_vector(vrow.vector, vrow.dim) if vrow is not None else []
        vec_score = max(0.0, cosine_sim(query_vec, doc_vec)) if doc_vec else 0.0
        fts_score = fts_scores.get(c.lex_key, 0.0)

        if mode == "fts":
            score = fts_score
            keep = score > 0.0
        elif mode == "vector":
            score = vec_score
            keep = score > 0.05
        else:
            score = (1.0 - w) * fts_score + w * vec_score
            if w == 0.0:
                keep = fts_score > 0.0
            elif w == 1.0:
                keep = vec_score > 0.05
            else:
                keep = score > 0.0 and (fts_score > 0.0 or vec_score > 0.15)
        if not keep:
            continue
        scored.append((score, fts_score, vec_score, c, _timestamp(c.updated_at)))

    # Deterministic ordering; secondary tie-break matches pure mode at w=0 / w=1.
    if mode == "fts":
        scored.sort(key=lambda t: (-round(t[1], 6), -t[4], t[3].entity_id))
    elif mode == "vector":
        scored.sort(key=lambda t: (-round(t[2], 6), -t[4], t[3].entity_id))
    else:
        scored.sort(
            key=lambda t: (
                -round(t[0], 6),
                -round(t[1], 6) if w <= 0.5 else -round(t[2], 6),
                -t[4],
                t[3].entity_id,
            )
        )

    results = []
    for score, fts_score, vec_score, c, _ts in scored[: max(1, min(int(limit), 50))]:
        project_name = "Workspace" if c.project_id is None else name_map.get(c.project_id, "Workspace")
        results.append(
            {
                "source_type": c.source_type,
                "id": c.entity_id,
                "title": c.title[:80] if c.source_type == "memory" else c.title,
                "excerpt": make_excerpt(c.body, q, MAX_EXCERPT_LEN),
                "project_id": c.project_id,
                "project_name": project_name,
                "score": round(score, 4),
                "fts_score": round(fts_score, 4),
                "vector_score": round(vec_score, 4),
                "kind": c.kind,
            }
        )

    return {
        "query": q,
        "mode": mode,
        "vector_weight": vector_weight,
        "total": len(results),
        "results": results,
    }
