"""Workspace memory, BYOK provider profiles, and per-project model policy (W8).

Mounted with no prefix by ``main.py`` before ``core_router``. All routes carry
full ``/api/mc/...`` paths. Provider secrets are write-only and never serialized.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..deps import (
    Principal,
    get_current_user,
    get_db,
    get_principal,
    require_admin,
    require_scope,
)
from ..models import utcnow
from ..models_memory_models import MemoryItem, ProjectModelPolicy, ProviderProfile
from ..redaction import filter_sensitive_data
from ..schemas_memory_models import (
    DEFAULT_PROVIDER_BASE_URLS,
    EffectiveModelOut,
    MemoryContextOut,
    MemoryCreate,
    MemoryKind,
    MemoryListOut,
    MemoryOut,
    MemoryPatch,
    ModelPolicyOut,
    ModelPolicyPut,
    ProfileCreate,
    ProfileListOut,
    ProfileOut,
    ProfilePatch,
)
from ..security import token_last_four

router = APIRouter(tags=["memory-models"])

SECTION_ORDER: Tuple[Tuple[str, str], ...] = (
    ("preference", "PREFERENCES:"),
    ("decision", "DECISIONS:"),
    ("fact", "FACTS:"),
    ("context", "CONTEXT:"),
)
MAX_CONTEXT_CHARS = 2000


# ---------------------------------------------------------------------------
# Serializers (explicit field allow-lists — never include secret_value)
# ---------------------------------------------------------------------------


def serialize_memory(mem: MemoryItem) -> Dict[str, Any]:
    return {
        "id": mem.id,
        "kind": mem.kind,
        "project_id": mem.project_id,
        "content": mem.content,
        "tags": list(mem.tags or []),
        "pinned": bool(mem.pinned),
        "archived": bool(mem.archived),
        "source": mem.source or "",
        "created_by": mem.created_by or "",
        "created_at": mem.created_at,
        "updated_at": mem.updated_at,
    }


def serialize_profile(profile: ProviderProfile) -> Dict[str, Any]:
    last_four = profile.secret_last_four or ""
    return {
        "id": profile.id,
        "label": profile.label,
        "provider": profile.provider,
        "base_url": profile.base_url or "",
        "model_id": profile.model_id or "",
        "has_secret": bool(profile.secret_value),
        "secret_last_four": last_four[-4:] if last_four else "",
        "created_at": profile.created_at,
        "updated_at": profile.updated_at,
    }


def _memory_out(mem: MemoryItem) -> MemoryOut:
    return MemoryOut(**serialize_memory(mem))


def _profile_out(profile: ProviderProfile) -> ProfileOut:
    return ProfileOut(**serialize_profile(profile))


def _policy_out(project_id: str, row: Optional[ProjectModelPolicy]) -> ModelPolicyOut:
    if row is None:
        return ModelPolicyOut(
            project_id=project_id,
            default_provider=None,
            default_model=None,
            credential_profile_id=None,
            role_overrides={},
            updated_at=None,
            updated_by=None,
        )
    overrides: Dict[str, Dict[str, Any]] = {}
    for role, cfg in (row.role_overrides or {}).items():
        if isinstance(cfg, dict):
            overrides[role] = {k: v for k, v in cfg.items() if v is not None}
    return ModelPolicyOut(
        project_id=project_id,
        default_provider=row.default_provider,
        default_model=row.default_model,
        credential_profile_id=row.credential_profile_id,
        role_overrides=overrides,
        updated_at=row.updated_at,
        updated_by=row.updated_by or None,
    )


def _actor_kwargs(principal: Principal) -> Dict[str, Any]:
    return {"actor_type": principal.kind, "actor_id": principal.id}


def _server_source(principal: Principal) -> str:
    if principal.kind == "agent":
        return f"agent:{principal.id}"[:200]
    email = principal.user.email if principal.user is not None else principal.display_name
    return f"user:{email}"[:200]


def _require_memory_access(db: Session, principal: Principal, mem: MemoryItem) -> None:
    if mem.project_id is not None:
        services.get_project_for_principal(db, principal, mem.project_id)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# ---------------------------------------------------------------------------
# Workspace memory — context endpoint FIRST (never shadowed)
# ---------------------------------------------------------------------------


@router.get("/api/mc/memory/context", response_model=MemoryContextOut)
def get_memory_context(
    project_id: Optional[str] = Query(default=None, max_length=36),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> MemoryContextOut:
    """Deterministic agent context block.

    With ``project_id``: global memories plus that project's memories (project
    visibility enforced). Without ``project_id``: global memories ONLY, so
    project-scoped notes can never leak into a cross-project context request.
    """
    if principal.kind == "agent" and not ({"messages:read", "tasks:read"} & set(principal.scopes or [])):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Missing memory context read scope")
    if project_id is not None:
        services.get_project_for_principal(db, principal, project_id)
        scope_filter = or_(MemoryItem.project_id.is_(None), MemoryItem.project_id == project_id)
    else:
        scope_filter = MemoryItem.project_id.is_(None)

    rows = list(
        db.scalars(
            select(MemoryItem)
            .where(MemoryItem.archived.is_(False), scope_filter)
            .order_by(MemoryItem.pinned.desc(), MemoryItem.created_at.asc(), MemoryItem.id.asc())
            .limit(1000)
        ).all()
    )

    by_kind: Dict[str, List[MemoryItem]] = {kind: [] for kind, _ in SECTION_ORDER}
    for item in rows:
        if item.kind in by_kind:
            by_kind[item.kind].append(item)
    for kind in by_kind:
        # Pinned first within each section, then oldest first.
        by_kind[kind].sort(key=lambda m: (not bool(m.pinned), m.created_at, m.id))

    blocks: List[str] = []
    included: List[MemoryItem] = []

    for kind, header in SECTION_ORDER:
        group = by_kind[kind]
        if not group:
            continue
        used = len("\n\n".join(blocks)) + (2 if blocks else 0)
        avail = MAX_CONTEXT_CHARS - used
        if avail <= len(header) + 8:
            break

        lines: List[str] = []
        sec_items: List[MemoryItem] = []
        used_lines_len = len(header)
        budget_exhausted = False

        for mem in group:
            flat = " ".join(mem.content.split())
            line = f"- {flat}"
            increment = 1 + len(line)
            if used_lines_len + increment <= avail:
                lines.append(line)
                sec_items.append(mem)
                used_lines_len += increment
                continue

            # Truncate the last included item cleanly at a word boundary.
            room = avail - used_lines_len - 4  # newline + '- ' + ellipsis char
            if room >= 32:
                cut = flat[:room]
                space = cut.rfind(" ")
                if space >= room // 2:
                    cut = cut[:space]
                cut = cut.rstrip(" ,;:.")
                if cut:
                    lines.append(f"- {cut}…")
                    sec_items.append(mem)
            budget_exhausted = True
            break

        if sec_items:
            blocks.append(header + "\n" + "\n".join(lines))
            included.extend(sec_items)
        if budget_exhausted:
            break

    context_text = "\n\n".join(blocks)
    out_items = [_memory_out(mem) for mem in included]
    return MemoryContextOut(context_text=context_text, items=out_items, count=len(out_items))


@router.get("/api/mc/memory", response_model=MemoryListOut)
def list_memories(
    kind: Optional[MemoryKind] = Query(default=None),
    project_id: Optional[str] = Query(default=None, max_length=36),
    q: Optional[str] = Query(default=None, max_length=200),
    archived: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> MemoryListOut:
    require_scope(principal, "messages:read")
    conditions = [MemoryItem.archived.is_(archived)]

    if principal.kind == "agent":
        member_projects = select(models.project_agents.c.project_id).where(
            models.project_agents.c.agent_id == principal.id
        )
        conditions.append(or_(MemoryItem.project_id.is_(None), MemoryItem.project_id.in_(member_projects)))
    else:
        conditions.append(services.project_visibility(principal))

    if project_id is not None:
        services.get_project_for_principal(db, principal, project_id)
        conditions.append(MemoryItem.project_id == project_id)
    if kind is not None:
        conditions.append(MemoryItem.kind == kind)
    if q is not None and q.strip():
        escaped = _escape_like(q.strip())
        conditions.append(MemoryItem.content.ilike(f"%{escaped}%", escape="\\"))

    total = db.scalar(select(func.count()).select_from(MemoryItem).where(*conditions)) or 0
    rows = db.scalars(
        select(MemoryItem)
        .where(*conditions)
        .order_by(MemoryItem.pinned.desc(), MemoryItem.updated_at.desc(), MemoryItem.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return MemoryListOut(items=[_memory_out(r) for r in rows], total=total)


@router.post("/api/mc/memory", response_model=MemoryOut, status_code=status.HTTP_201_CREATED)
def create_memory(
    payload: MemoryCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> MemoryOut:
    require_scope(principal, "messages:write")
    if principal.kind == "agent" and payload.project_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Global memories can only be created by human operators",
        )
    if payload.project_id is not None:
        services.get_project_for_principal(db, principal, payload.project_id)

    mem = MemoryItem(
        kind=payload.kind,
        content=payload.content,
        project_id=payload.project_id,
        tags=list(payload.tags or []),
        pinned=payload.pinned,
        archived=False,
        source=_server_source(principal),
        created_by=principal.id,
    )
    db.add(mem)
    db.flush()
    record_audit(
        db,
        **_actor_kwargs(principal),
        action="memory.created",
        target_type="memory",
        target_id=mem.id,
        summary=f"Memory created ({mem.kind}, {len(mem.content)} chars)",
        metadata=filter_sensitive_data(
            {"kind": mem.kind, "project_id": mem.project_id, "char_count": len(mem.content), "pinned": mem.pinned}
        ),
    )
    db.commit()
    db.refresh(mem)
    out = _memory_out(mem)
    events.publish("memory.created", out.model_dump(mode="json"))
    return out


@router.patch("/api/mc/memory/{memory_id}", response_model=MemoryOut)
def update_memory(
    memory_id: str,
    payload: MemoryPatch,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> MemoryOut:
    require_scope(principal, "messages:write")
    mem = db.get(MemoryItem, memory_id)
    if mem is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")
    _require_memory_access(db, principal, mem)
    if principal.kind == "agent" and mem.created_by != principal.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agents may only edit memories they created",
        )

    data = payload.model_dump(exclude_unset=True)
    if principal.kind == "agent":
        target_pid = data["project_id"] if "project_id" in data else mem.project_id
        if mem.project_id is None or target_pid is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only manage project-scoped memories",
            )
    changed: List[str] = []
    for field in ("content", "kind", "tags", "pinned", "archived"):
        if field in data and data[field] is not None:
            setattr(mem, field, data[field])
            changed.append(field)
    if "project_id" in data:
        new_project_id = data["project_id"]
        if new_project_id is not None:
            services.get_project_for_principal(db, principal, new_project_id)
        mem.project_id = new_project_id
        changed.append("project_id")

    mem.updated_at = utcnow()
    record_audit(
        db,
        **_actor_kwargs(principal),
        action="memory.updated",
        target_type="memory",
        target_id=mem.id,
        summary=f"Memory updated ({mem.kind}, fields: {', '.join(sorted(changed)) or 'none'})",
        metadata={"fields": sorted(changed), "archived": bool(mem.archived)},
    )
    db.commit()
    db.refresh(mem)
    out = _memory_out(mem)
    events.publish("memory.updated", out.model_dump(mode="json"))
    return out


@router.delete("/api/mc/memory/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_memory(
    memory_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Response:
    mem = db.get(MemoryItem, memory_id)
    if mem is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")
    _require_memory_access(db, principal, mem)
    if principal.kind == "agent":
        require_scope(principal, "messages:write")
        if mem.created_by != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only delete memories they created",
            )

    snapshot = serialize_memory(mem)
    db.delete(mem)
    record_audit(
        db,
        **_actor_kwargs(principal),
        action="memory.deleted",
        target_type="memory",
        target_id=memory_id,
        summary=f"Memory deleted ({snapshot['kind']}, {len(snapshot['content'])} chars)",
        metadata={"kind": snapshot["kind"], "project_id": snapshot["project_id"]},
    )
    db.commit()
    events.publish(
        "memory.deleted",
        {"id": memory_id, "project_id": snapshot["project_id"], "kind": snapshot["kind"]},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# BYOK provider credential profiles (secrets write-only)
# ---------------------------------------------------------------------------


@router.get("/api/mc/provider-profiles", response_model=ProfileListOut)
def list_provider_profiles(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileListOut:
    total = db.scalar(select(func.count()).select_from(ProviderProfile)) or 0
    rows = db.scalars(
        select(ProviderProfile)
        .order_by(ProviderProfile.provider.asc(), ProviderProfile.created_at.desc(), ProviderProfile.id)
        .offset(offset)
        .limit(limit)
    ).all()
    return ProfileListOut(items=[_profile_out(r) for r in rows], total=total)


@router.post(
    "/api/mc/provider-profiles",
    response_model=ProfileOut,
    status_code=status.HTTP_201_CREATED,
)
def create_provider_profile(
    payload: ProfileCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ProfileOut:
    secret = payload.secret or ""
    if payload.provider not in ("local_models", "custom") and not secret:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="secret is required for non-local providers",
        )
    base_url = payload.base_url or DEFAULT_PROVIDER_BASE_URLS[payload.provider]
    profile = ProviderProfile(
        label=payload.label,
        provider=payload.provider,
        base_url=base_url,
        model_id=payload.model_id or "",
        secret_value=secret,
        secret_last_four=token_last_four(secret) if secret else "",
    )
    db.add(profile)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="provider_profile.created",
        target_type="provider_profile",
        target_id=profile.id,
        summary=f"Provider profile '{profile.label}' ({profile.provider}) created",
        metadata={
            "provider": profile.provider,
            "label": profile.label,
            "secret_last_four": profile.secret_last_four,
        },
    )
    db.commit()
    db.refresh(profile)
    out = _profile_out(profile)
    events.publish("provider_profile.created", out.model_dump(mode="json"))
    return out


@router.get("/api/mc/provider-profiles/{profile_id}", response_model=ProfileOut)
def get_provider_profile(
    profile_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileOut:
    profile = db.get(ProviderProfile, profile_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider profile not found")
    return _profile_out(profile)


@router.patch("/api/mc/provider-profiles/{profile_id}", response_model=ProfileOut)
def update_provider_profile(
    profile_id: str,
    payload: ProfilePatch,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ProfileOut:
    profile = db.get(ProviderProfile, profile_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider profile not found")

    data = payload.model_dump(exclude_unset=True)
    changed: List[str] = []

    if "label" in data and data["label"] is not None:
        profile.label = data["label"]
        changed.append("label")
    if "provider" in data and data["provider"] is not None:
        profile.provider = data["provider"]
        changed.append("provider")
    if "base_url" in data:
        if data["base_url"] is None or data["base_url"] == "":
            profile.base_url = DEFAULT_PROVIDER_BASE_URLS.get(profile.provider, "")
        else:
            profile.base_url = data["base_url"]
        changed.append("base_url")
    if "model_id" in data and data["model_id"] is not None:
        profile.model_id = data["model_id"]
        changed.append("model_id")

    secret_rotated = False
    if data.get("clear_secret"):
        profile.secret_value = ""
        profile.secret_last_four = ""
        secret_rotated = True
    elif data.get("secret"):
        profile.secret_value = data["secret"]
        profile.secret_last_four = token_last_four(data["secret"])
        secret_rotated = True
    if secret_rotated:
        changed.append("secret")

    profile.updated_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="provider_profile.updated",
        target_type="provider_profile",
        target_id=profile.id,
        summary=f"Provider profile '{profile.label}' updated",
        metadata={
            "provider": profile.provider,
            "label": profile.label,
            "secret_last_four": profile.secret_last_four,
            "fields": sorted(changed),
        },
    )
    db.commit()
    db.refresh(profile)
    out = _profile_out(profile)
    events.publish("provider_profile.updated", out.model_dump(mode="json"))
    return out


@router.delete("/api/mc/provider-profiles/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_provider_profile(
    profile_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    profile = db.get(ProviderProfile, profile_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider profile not found")

    # Clean JSON role overrides and FK references before deleting the profile.
    policies = db.scalars(select(ProjectModelPolicy)).all()
    for pol in policies:
        dirty = False
        if pol.credential_profile_id == profile_id:
            pol.credential_profile_id = None
            dirty = True
        overrides = pol.role_overrides or {}
        new_overrides: Dict[str, Any] = {}
        for role, cfg in overrides.items():
            if isinstance(cfg, dict) and cfg.get("credential_profile_id") == profile_id:
                cleaned = dict(cfg)
                cleaned["credential_profile_id"] = None
                new_overrides[role] = cleaned
                dirty = True
            else:
                new_overrides[role] = cfg
        if dirty and new_overrides != overrides:
            pol.role_overrides = new_overrides
        if dirty:
            pol.updated_at = utcnow()

    label = profile.label
    provider = profile.provider
    db.delete(profile)
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="provider_profile.deleted",
        target_type="provider_profile",
        target_id=profile_id,
        summary=f"Provider profile '{label}' ({provider}) deleted",
        metadata={"provider": provider, "label": label},
    )
    db.commit()
    events.publish("provider_profile.deleted", {"id": profile_id, "provider": provider})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Project per-role model policy
# ---------------------------------------------------------------------------


def _validate_profile_refs(
    db: Session,
    profile_ids: List[Optional[str]],
) -> None:
    for pid in profile_ids:
        if pid is not None and db.get(ProviderProfile, pid) is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Provider profile not found: {pid}",
            )


@router.get("/api/mc/projects/{project_id}/model-policy/effective", response_model=EffectiveModelOut)
def get_effective_model_policy(
    project_id: str,
    role: Optional[str] = Query(default=None, max_length=40),
    agent_id: Optional[str] = Query(default=None, max_length=36),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> EffectiveModelOut:
    services.get_project_for_principal(db, principal, project_id)
    if principal.kind == "agent":
        require_scope(principal, "tasks:read")
        if agent_id is not None and agent_id != principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only resolve their own model policy",
            )

    policy = db.scalar(select(ProjectModelPolicy).where(ProjectModelPolicy.project_id == project_id))
    role_key = role or ""
    override = (policy.role_overrides or {}).get(role_key) if (policy and role_key) else None
    if not isinstance(override, dict):
        override = None

    default_provider = policy.default_provider if policy else None
    default_model = policy.default_model if policy else None

    target_agent: Optional[models.Agent] = None
    if agent_id:
        target_agent = db.get(models.Agent, agent_id)
    elif principal.kind == "agent":
        target_agent = db.get(models.Agent, principal.id)

    instance_row = db.get(models.InstanceSettings, 1)
    instance_provider = instance_row.default_model_provider if instance_row else None
    instance_model = instance_row.default_model_id if instance_row else None

    override_active = bool(override and (override.get("provider") or override.get("model")))
    if override_active:
        source = "role_override"
        provider = override.get("provider") or default_provider
        model = override.get("model") or default_model
        if not model:
            model = (target_agent.model_id if target_agent else None) or instance_model
        if not provider:
            provider = (target_agent.model_provider if target_agent else None) or instance_provider
    elif default_provider or default_model:
        source = "project_default"
        provider = default_provider or (target_agent.model_provider if target_agent else None) or instance_provider
        model = default_model or (target_agent.model_id if target_agent else None) or instance_model
    elif target_agent and (target_agent.model_id or target_agent.model_provider):
        source = "agent_model"
        provider = target_agent.model_provider
        model = target_agent.model_id
    elif instance_provider or instance_model:
        source = "instance_default"
        provider = instance_provider
        model = instance_model
    else:
        source = "none"
        provider = None
        model = None

    profile_id: Optional[str] = None
    if override and override.get("credential_profile_id"):
        profile_id = override.get("credential_profile_id")
    elif policy and policy.credential_profile_id:
        profile_id = policy.credential_profile_id

    base_url: Optional[str] = None
    if override and override.get("base_url"):
        base_url = override.get("base_url")
    elif profile_id:
        prof = db.get(ProviderProfile, profile_id)
        if prof is not None and prof.base_url:
            base_url = prof.base_url

    return EffectiveModelOut(
        provider=provider,
        model=model,
        base_url=base_url,
        credential_profile_id=profile_id,
        role=role_key,
        source=source,
    )


@router.get("/api/mc/projects/{project_id}/model-policy", response_model=ModelPolicyOut)
def get_project_model_policy(
    project_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ModelPolicyOut:
    require_scope(principal, "tasks:read")
    services.get_project_for_principal(db, principal, project_id)
    row = db.scalar(select(ProjectModelPolicy).where(ProjectModelPolicy.project_id == project_id))
    return _policy_out(project_id, row)


@router.put("/api/mc/projects/{project_id}/model-policy", response_model=ModelPolicyOut)
def put_project_model_policy(
    project_id: str,
    payload: ModelPolicyPut,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ModelPolicyOut:
    if db.get(models.Project, project_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    raw_overrides = payload.role_overrides or {}
    clean_overrides: Dict[str, Dict[str, Any]] = {}
    override_profile_ids: List[Optional[str]] = []
    for role, ov in raw_overrides.items():
        cfg = {k: v for k, v in ov.model_dump().items() if v is not None}
        clean_overrides[role] = cfg
        override_profile_ids.append(cfg.get("credential_profile_id"))

    _validate_profile_refs(db, [payload.credential_profile_id, *override_profile_ids])

    row = db.scalar(select(ProjectModelPolicy).where(ProjectModelPolicy.project_id == project_id))
    if row is None:
        row = ProjectModelPolicy(project_id=project_id)
        db.add(row)

    row.default_provider = payload.default_provider
    row.default_model = payload.default_model
    row.credential_profile_id = payload.credential_profile_id
    row.role_overrides = clean_overrides
    row.updated_at = utcnow()
    row.updated_by = user.id
    db.flush()

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="project_model_policy.updated",
        target_type="project_model_policy",
        target_id=row.id,
        summary=f"Model policy updated for project {project_id}",
        metadata={
            "project_id": project_id,
            "roles": sorted(clean_overrides.keys()),
            "has_default_model": bool(row.default_model),
        },
    )
    db.commit()
    db.refresh(row)
    out = _policy_out(project_id, row)
    events.publish("project_model_policy.updated", out.model_dump(mode="json"))
    return out


@router.delete("/api/mc/projects/{project_id}/model-policy", response_model=ModelPolicyOut)
def reset_project_model_policy(
    project_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ModelPolicyOut:
    if db.get(models.Project, project_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    row = db.scalar(select(ProjectModelPolicy).where(ProjectModelPolicy.project_id == project_id))
    row_id = row.id if row is not None else None
    if row is not None:
        db.delete(row)

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="project_model_policy.updated",
        target_type="project_model_policy",
        target_id=row_id or project_id,
        summary=f"Model policy reset to defaults for project {project_id}",
        metadata={"project_id": project_id, "reset": True},
    )
    db.commit()
    out = _policy_out(project_id, None)
    events.publish("project_model_policy.updated", out.model_dump(mode="json"))
    return out
