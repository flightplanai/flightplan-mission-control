"""Skills registry, refusals and Git overview (W9).

Exports ``router`` with full ``/api/mc/...`` paths and no router prefix.
Mounted before ``core_router`` in ``main.py``.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from .. import events, models, schemas_governance as gs, services
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db, get_principal, require_admin, require_scope
from ..models import new_id, utcnow
from ..models_governance import (
    ProjectGitBinding,
    RefusalEvent,
    SkillAssignment,
    SkillFinding,
    SkillPackage,
    SkillVersion,
)
from ..services_governance import (
    build_review_summary,
    clean_commit_subject,
    derive_repo_name,
    redact_skill_body_for_response,
    repo_host_only,
    review_state_from_findings,
    sanitize_single_line,
    scan_skill_body,
    validate_repo_url,
)

router = APIRouter(tags=["governance"])

STALE_AFTER = timedelta(minutes=15)


# ---------------------------------------------------------------------------
# Serialization helpers
# ---------------------------------------------------------------------------


def _refusal_out(row: RefusalEvent) -> gs.RefusalOut:
    return gs.RefusalOut(
        id=row.id,
        actor_type=row.actor_type,
        actor_id=row.actor_id,
        agent_id=row.agent_id,
        action=row.action,
        reason=row.reason,
        detail=row.detail,
        target_type=row.target_type,
        target_id=row.target_id,
        created_at=row.created_at,
    )


def _git_effective_status(row: ProjectGitBinding) -> str:
    if row.last_reported_at is None:
        return "configured"
    if utcnow() - row.last_reported_at > STALE_AFTER:
        return "stale"
    return "reporting"


def _git_out(
    row: ProjectGitBinding,
    *,
    project_name: Optional[str] = None,
    project_id_fallback: Optional[str] = None,
) -> gs.GitBindingOut:
    return gs.GitBindingOut(
        project_id=row.project_id or (project_id_fallback or ""),
        project_name=project_name,
        configured=True,
        repo_name=row.repo_name,
        repo_url=row.repo_url,
        default_branch=row.default_branch,
        last_branch=row.last_branch,
        last_commit_sha=row.last_commit_sha,
        last_commit_subject=row.last_commit_subject,
        dirty=row.dirty,
        last_reported_at=row.last_reported_at,
        status=_git_effective_status(row),
    )


def _unconfigured_git_out(project: models.Project) -> gs.GitBindingOut:
    return gs.GitBindingOut(
        project_id=project.id,
        project_name=project.name,
        configured=False,
        repo_name="",
        repo_url="",
        default_branch="main",
        last_branch=None,
        last_commit_sha=None,
        last_commit_subject=None,
        dirty=None,
        last_reported_at=None,
        status="unconfigured",
    )


def _finding_out(f: SkillFinding) -> gs.SkillFindingOut:
    return gs.SkillFindingOut(
        id=f.id,
        rule_id=f.rule_id,
        severity=f.severity,
        line=f.line,
        snippet=f.snippet,
        explanation=f.explanation,
        created_at=f.created_at,
    )


def _version_summary(v: SkillVersion) -> gs.SkillVersionSummaryOut:
    return gs.SkillVersionSummaryOut(
        id=v.id,
        version=v.version,
        review_state=v.review_state,
        published=bool(v.published),
        review_summary=v.review_summary,
        privileged_override=bool(v.privileged_override),
        created_at=v.created_at,
    )


def _version_findings(db: Session, version_id: str) -> list[SkillFinding]:
    return list(
        db.scalars(
            select(SkillFinding)
            .where(SkillFinding.version_id == version_id)
            .order_by(SkillFinding.line.isnot(None), SkillFinding.line.asc(), SkillFinding.id.asc())
        ).all()
    )


def _version_out(
    pkg: SkillPackage,
    v: SkillVersion,
    findings: list[SkillFinding],
    *,
    include_body: bool,
) -> gs.SkillVersionOut:
    return gs.SkillVersionOut(
        id=v.id,
        package_id=pkg.id,
        name=pkg.name,
        description=pkg.description,
        version=v.version,
        body=redact_skill_body_for_response(v.body) if include_body else None,
        review_state=v.review_state,
        published=bool(v.published),
        privileged_override=bool(v.privileged_override),
        override_note=v.override_note if include_body else "",
        review_summary=v.review_summary,
        findings=[_finding_out(f) for f in findings] if include_body else [],
        created_at=v.created_at,
    )


def _apply_scan(
    db: Session, v: SkillVersion, *, reset_override: bool = True
) -> list[SkillFinding]:
    specs = scan_skill_body(v.body)
    db.execute(delete(SkillFinding).where(SkillFinding.version_id == v.id))
    rows: list[SkillFinding] = []
    for spec in specs:
        row = SkillFinding(
            id=new_id(),
            version_id=v.id,
            rule_id=spec.rule_id,
            severity=spec.severity,
            line=spec.line,
            snippet=spec.snippet[:200],
            explanation=spec.explanation[:400],
        )
        db.add(row)
        rows.append(row)
    v.review_state = review_state_from_findings(specs)
    v.review_summary = build_review_summary(specs)
    if reset_override:
        v.privileged_override = False
        v.override_note = ""
    return rows


def _get_package_or_404(db: Session, package_id: str) -> SkillPackage:
    pkg = db.get(SkillPackage, package_id)
    if pkg is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill package not found")
    return pkg


def _get_version_or_404(db: Session, version_id: str) -> SkillVersion:
    v = db.get(SkillVersion, version_id)
    if v is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill version not found")
    return v


def _assignment_out(
    a: SkillAssignment,
    pkg: SkillPackage,
    v: SkillVersion,
    agent_name: Optional[str],
    include_body: bool,
) -> gs.SkillAssignmentOut:
    return gs.SkillAssignmentOut(
        assignment_id=a.id,
        agent_id=a.agent_id,
        agent_name=agent_name,
        version_id=v.id,
        skill_name=pkg.name,
        version=v.version,
        body=redact_skill_body_for_response(v.body) if include_body else None,
        review_state=v.review_state,
        created_at=a.created_at,
    )


# ---------------------------------------------------------------------------
# Refusals
# ---------------------------------------------------------------------------


@router.post("/api/mc/refusals", response_model=gs.RefusalOut, status_code=status.HTTP_201_CREATED)
def create_refusal(
    payload: gs.RefusalCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.RefusalOut:
    action = sanitize_single_line(payload.action, 120)
    reason = sanitize_single_line(payload.reason, 300)
    detail = sanitize_single_line(payload.detail or "", 1000)
    if not action or not reason:
        raise HTTPException(status_code=422, detail="action and reason must be non-empty")

    is_agent = principal.kind == "agent"
    row = RefusalEvent(
        id=new_id(),
        actor_type="agent" if is_agent else "user",
        actor_id=principal.id,
        agent_id=principal.id if is_agent else None,
        action=action,
        reason=reason,
        detail=detail,
        target_type=(sanitize_single_line(payload.target_type, 60) or None) if payload.target_type else None,
        target_id=(sanitize_single_line(payload.target_id, 60) or None) if payload.target_id else None,
    )
    db.add(row)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="policy.refusal",
        target_type=row.target_type,
        target_id=row.target_id,
        summary=f"Refusal recorded ({reason[:80]})",
        metadata={"refusal_action": action, "reason": reason},
    )
    db.commit()
    db.refresh(row)
    out = _refusal_out(row)
    events.publish("refusal.created", out.model_dump(mode="json"))
    return out


@router.get("/api/mc/refusals", response_model=gs.RefusalListOut)
def list_refusals(
    agent_id: Optional[str] = Query(default=None, max_length=36),
    reason: Optional[str] = Query(default=None, max_length=300),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> gs.RefusalListOut:
    # `reason` is an exact-match filter (not substring).
    filters = []
    if agent_id:
        filters.append(RefusalEvent.agent_id == agent_id)
    if reason:
        filters.append(RefusalEvent.reason == reason)
    total = db.scalar(select(func.count()).select_from(RefusalEvent).where(*filters)) or 0
    rows = db.scalars(
        select(RefusalEvent)
        .where(*filters)
        .order_by(RefusalEvent.created_at.desc(), RefusalEvent.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return gs.RefusalListOut(items=[_refusal_out(r) for r in rows], total=total)


# ---------------------------------------------------------------------------
# Git bindings & reports
# ---------------------------------------------------------------------------


@router.put("/api/mc/projects/{project_id}/git", response_model=gs.GitBindingOut)
def put_project_git(
    project_id: str,
    payload: gs.GitBindingUpsert,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.GitBindingOut:
    project = db.get(models.Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    try:
        repo_url = validate_repo_url(payload.repo_url)
    except ValueError as exc:
        # Message text is a fixed string from validate_repo_url and never echoes the URL.
        raise HTTPException(status_code=422, detail=str(exc)) from None

    repo_name = (payload.repo_name or "").strip() or derive_repo_name(repo_url)
    repo_name = repo_name[:200]
    binding = db.scalar(select(ProjectGitBinding).where(ProjectGitBinding.project_id == project_id))
    if binding is None:
        binding = ProjectGitBinding(
            id=new_id(),
            project_id=project_id,
            created_by=admin.id,
            repo_url=repo_url,
            repo_name=repo_name,
            default_branch=payload.default_branch,
            status="configured",
        )
        db.add(binding)
    else:
        binding.repo_url = repo_url
        binding.repo_name = repo_name
        binding.default_branch = payload.default_branch
        binding.updated_at = utcnow()

    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="git.binding_saved",
        target_type="project",
        target_id=project_id,
        summary=f"Git binding saved for '{project.name}' ({repo_name} on {repo_host_only(repo_url)})",
        metadata={"repo_name": repo_name, "host": repo_host_only(repo_url), "default_branch": payload.default_branch},
    )
    db.commit()
    db.refresh(binding)
    return _git_out(binding, project_name=project.name)


@router.get("/api/mc/projects/{project_id}/git", response_model=gs.GitBindingOut)
def get_project_git(
    project_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.GitBindingOut:
    require_scope(principal, "tasks:read")
    project = services.get_project_for_principal(db, principal, project_id)
    binding = db.scalar(select(ProjectGitBinding).where(ProjectGitBinding.project_id == project_id))
    if binding is None:
        return _unconfigured_git_out(project)
    return _git_out(binding, project_name=project.name)


@router.delete("/api/mc/projects/{project_id}/git", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_git(
    project_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    project = db.get(models.Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    binding = db.scalar(select(ProjectGitBinding).where(ProjectGitBinding.project_id == project_id))
    if binding is not None:
        db.delete(binding)
        record_audit(
            db,
            actor_type="user",
            actor_id=admin.id,
            action="git.binding_removed",
            target_type="project",
            target_id=project_id,
            summary=f"Git binding removed for '{project.name}'",
        )
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/api/mc/git/report", response_model=gs.GitBindingOut)
def report_project_git(
    payload: gs.GitReportRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.GitBindingOut:
    if principal.kind == "agent":
        require_scope(principal, "tasks:read")
    project = services.get_project_for_principal(db, principal, payload.project_id)
    binding = db.scalar(select(ProjectGitBinding).where(ProjectGitBinding.project_id == project.id))
    if binding is None:
        raise HTTPException(status_code=404, detail="Git binding not configured")

    if payload.branch is not None:
        binding.last_branch = payload.branch[:200]
    if payload.commit_sha is not None:
        binding.last_commit_sha = payload.commit_sha
    if payload.commit_subject is not None:
        binding.last_commit_subject = clean_commit_subject(payload.commit_subject)
    if payload.dirty is not None:
        binding.dirty = payload.dirty
    binding.last_reported_at = utcnow()
    binding.status = "reporting"
    binding.updated_at = utcnow()
    db.commit()
    db.refresh(binding)
    return _git_out(binding, project_name=project.name)


@router.get("/api/mc/git/overview", response_model=gs.GitOverviewOut)
def git_overview(
    configured_only: bool = Query(default=False),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> gs.GitOverviewOut:
    projects = db.scalars(
        select(models.Project).order_by(models.Project.name.asc(), models.Project.created_at.asc())
    ).all()
    bindings = {b.project_id: b for b in db.scalars(select(ProjectGitBinding)).all()}
    items: list[gs.GitBindingOut] = []
    for project in projects:
        binding = bindings.get(project.id)
        item = _git_out(binding, project_name=project.name) if binding else _unconfigured_git_out(project)
        if configured_only and not item.configured:
            continue
        items.append(item)
    return gs.GitOverviewOut(items=items, total=len(items))


# ---------------------------------------------------------------------------
# Governed skills — static paths BEFORE /skills/{package_id}
# ---------------------------------------------------------------------------


@router.get("/api/mc/skills", response_model=gs.SkillPackageListOut)
def list_skills(
    query: Optional[str] = Query(default=None, max_length=120),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.SkillPackageListOut:
    require_scope(principal, "tasks:read")
    filters = []
    if query and query.strip():
        like = f"%{query.strip()}%"
        filters.append(or_(SkillPackage.name.ilike(like), SkillPackage.description.ilike(like)))
    total = db.scalar(select(func.count()).select_from(SkillPackage).where(*filters)) or 0
    packages = db.scalars(
        select(SkillPackage)
        .where(*filters)
        .order_by(SkillPackage.name.asc(), SkillPackage.id)
        .offset(offset)
        .limit(limit)
    ).all()

    items: list[gs.SkillPackageListItem] = []
    for pkg in packages:
        versions = list(
            db.scalars(
                select(SkillVersion)
                .where(SkillVersion.package_id == pkg.id)
                .order_by(SkillVersion.created_at.desc(), SkillVersion.id.desc())
            ).all()
        )
        latest = _version_summary(versions[0]) if versions else None
        published_row = next((v for v in versions if v.published), None)
        if pkg.latest_published_version_id:
            explicit = next((v for v in versions if v.id == pkg.latest_published_version_id and v.published), None)
            published_row = explicit or published_row
        items.append(
            gs.SkillPackageListItem(
                id=pkg.id,
                name=pkg.name,
                description=pkg.description,
                published_version=_version_summary(published_row) if published_row else None,
                latest_version=latest,
                version_count=len(versions),
                created_at=pkg.created_at,
            )
        )
    return gs.SkillPackageListOut(items=items, total=total)


@router.post("/api/mc/skills", response_model=gs.SkillVersionOut, status_code=status.HTTP_201_CREATED)
def create_skill(
    payload: gs.SkillCreateRequest,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    existing = db.scalar(select(SkillPackage).where(SkillPackage.name == payload.name))
    if existing is not None:
        raise HTTPException(status_code=409, detail="Skill package name already exists")

    pkg = SkillPackage(
        id=new_id(),
        name=payload.name,
        description=payload.description.strip()[:500],
        created_by=admin.id,
    )
    db.add(pkg)
    db.flush()

    v = SkillVersion(
        id=new_id(),
        package_id=pkg.id,
        version=payload.version,
        body=payload.body,
        review_state="unreviewed",
        published=False,
        privileged_override=False,
        created_by=admin.id,
    )
    db.add(v)
    db.flush()
    findings = _apply_scan(db, v)

    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="skill.created",
        target_type="skill_package",
        target_id=pkg.id,
        summary=f"Skill package '{pkg.name}' {v.version} created ({v.review_state})",
        metadata={"name": pkg.name, "version": v.version, "review_state": v.review_state},
    )
    db.commit()
    db.refresh(v)
    return _version_out(pkg, v, findings, include_body=True)


@router.get("/api/mc/skills/assignments", response_model=gs.SkillAssignmentListOut)
def list_skill_assignments(
    agent_id: Optional[str] = Query(default=None, max_length=36),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.SkillAssignmentListOut:
    require_scope(principal, "tasks:read")
    filters = []
    if principal.kind == "agent":
        if agent_id and agent_id != principal.id:
            raise HTTPException(status_code=403, detail="Agents may only read their own skill assignments")
        filters.extend(
            [
                SkillAssignment.agent_id == principal.id,
                SkillVersion.published.is_(True),
            ]
        )
    elif agent_id:
        filters.append(SkillAssignment.agent_id == agent_id)

    base = (
        select(SkillAssignment, SkillPackage, SkillVersion, models.Agent.name)
        .join(SkillVersion, SkillAssignment.version_id == SkillVersion.id)
        .join(SkillPackage, SkillVersion.package_id == SkillPackage.id)
        .join(models.Agent, SkillAssignment.agent_id == models.Agent.id)
        .where(*filters)
    )
    count_q = (
        select(func.count())
        .select_from(SkillAssignment)
        .join(SkillVersion, SkillAssignment.version_id == SkillVersion.id)
        .where(*filters)
    )
    total = db.scalar(count_q) or 0
    rows = db.execute(base.order_by(SkillAssignment.created_at.desc()).offset(offset).limit(limit)).all()
    items = [
        _assignment_out(a, pkg, v, agent_name, include_body=(principal.kind == "user" or bool(v.published)))
        for (a, pkg, v, agent_name) in rows
    ]
    return gs.SkillAssignmentListOut(items=items, total=total)


def _serve_version_detail(
    db: Session, principal: Principal, pkg: SkillPackage, v: SkillVersion
) -> gs.SkillVersionOut:
    require_scope(principal, "tasks:read")
    if principal.kind == "user":
        return _version_out(pkg, v, _version_findings(db, v.id), include_body=True)
    allowed = False
    if v.published:
        assignment = db.scalar(
            select(SkillAssignment).where(
                SkillAssignment.version_id == v.id,
                SkillAssignment.agent_id == principal.id,
            )
        )
        allowed = assignment is not None
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the assigned agent or an operator can read an unpublished or unassigned skill body",
        )
    return _version_out(pkg, v, _version_findings(db, v.id), include_body=True)


@router.get("/api/mc/skills/versions/{version_id}", response_model=gs.SkillVersionOut)
def get_skill_version_by_id(
    version_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    v = _get_version_or_404(db, version_id)
    pkg = _get_package_or_404(db, v.package_id)
    return _serve_version_detail(db, principal, pkg, v)


@router.post("/api/mc/skills/versions/{version_id}/review", response_model=gs.SkillVersionOut)
def review_skill_version(
    version_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    v = _get_version_or_404(db, version_id)
    pkg = _get_package_or_404(db, v.package_id)
    findings = _apply_scan(db, v)
    if v.review_state == "reject" and v.published:
        v.published = False
    if not v.published and pkg.latest_published_version_id == v.id:
        pkg.latest_published_version_id = None
    pkg.updated_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="skill.reviewed",
        target_type="skill_version",
        target_id=v.id,
        summary=f"Reviewed {pkg.name} {v.version}: {v.review_state}",
        metadata={"name": pkg.name, "version": v.version, "review_state": v.review_state},
    )
    db.commit()
    db.refresh(v)
    return _version_out(pkg, v, findings, include_body=True)


@router.post("/api/mc/skills/versions/{version_id}/decision", response_model=gs.SkillVersionOut)
def decide_skill_version(
    version_id: str,
    payload: gs.SkillDecisionRequest,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    v = _get_version_or_404(db, version_id)
    pkg = _get_package_or_404(db, v.package_id)
    note = sanitize_single_line(payload.note or "", 1000)

    if payload.decision == "approve":
        if v.review_state == "unreviewed":
            _apply_scan(db, v)
        if v.review_state == "reject":
            raise HTTPException(status_code=409, detail="Rejected content cannot be approved or shipped")
        if v.review_state == "warn":
            v.privileged_override = True
            v.override_note = note or "Approved with warnings by admin"
            summary = f"{v.review_summary} Privileged override approved: {v.override_note}"
        else:
            v.privileged_override = False
            v.override_note = note
            summary = f"Clean review approved by admin. {note}" if note else f"{v.review_summary} Approved by admin."
        v.review_summary = summary[:500]
        action_name = "skill.approved"

    elif payload.decision == "publish":
        if v.review_state == "unreviewed":
            raise HTTPException(status_code=409, detail="Review the version before publishing")
        if v.review_state == "reject":
            raise HTTPException(status_code=409, detail="Rejected content cannot ship")
        if v.review_state == "warn" and not v.privileged_override:
            raise HTTPException(
                status_code=409,
                detail="Warned content requires an explicit privileged decision before shipping",
            )
        v.published = True
        pkg.latest_published_version_id = v.id
        pkg.updated_at = utcnow()
        action_name = "skill.published"

    elif payload.decision == "reject":
        v.review_state = "reject"
        v.published = False
        v.privileged_override = False
        v.override_note = note
        v.review_summary = (f"Rejected by admin decision. {note}".strip())[:500]
        if pkg.latest_published_version_id == v.id:
            pkg.latest_published_version_id = None
        action_name = "skill.rejected"

    else:  # unpublish
        v.published = False
        if pkg.latest_published_version_id == v.id:
            pkg.latest_published_version_id = None
        action_name = "skill.unpublished"

    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action=action_name,
        target_type="skill_version",
        target_id=v.id,
        summary=f"{action_name} on {pkg.name} {v.version}",
        metadata={"name": pkg.name, "version": v.version, "review_state": v.review_state, "published": bool(v.published)},
    )
    db.commit()
    db.refresh(v)
    findings = _version_findings(db, v.id)
    return _version_out(pkg, v, findings, include_body=True)


@router.post("/api/mc/skills/versions/{version_id}/assign", response_model=gs.SkillAssignmentOut)
def assign_skill_version(
    version_id: str,
    payload: gs.SkillAssignRequest,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.SkillAssignmentOut:
    v = _get_version_or_404(db, version_id)
    pkg = _get_package_or_404(db, v.package_id)
    agent = db.get(models.Agent, payload.agent_id)
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    if not v.published:
        raise HTTPException(status_code=409, detail="Only published skill versions can be assigned")

    assignment = db.scalar(
        select(SkillAssignment).where(
            SkillAssignment.version_id == v.id,
            SkillAssignment.agent_id == agent.id,
        )
    )
    if assignment is None:
        assignment = SkillAssignment(
            id=new_id(),
            version_id=v.id,
            agent_id=agent.id,
            assigned_by=admin.id,
        )
        db.add(assignment)
        record_audit(
            db,
            actor_type="user",
            actor_id=admin.id,
            action="skill.assigned",
            target_type="skill_version",
            target_id=v.id,
            summary=f"Assigned {pkg.name} {v.version} to agent '{agent.name}'",
            metadata={"name": pkg.name, "version": v.version, "agent_id": agent.id},
        )
        db.commit()
        db.refresh(assignment)
    return _assignment_out(assignment, pkg, v, agent.name, include_body=True)


@router.delete("/api/mc/skills/versions/{version_id}/assign/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
def unassign_skill_version(
    version_id: str,
    agent_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    v = _get_version_or_404(db, version_id)
    db.execute(
        delete(SkillAssignment).where(
            SkillAssignment.version_id == v.id,
            SkillAssignment.agent_id == agent_id,
        )
    )
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="skill.unassigned",
        target_type="skill_version",
        target_id=v.id,
        summary=f"Unassigned skill version from agent {agent_id[:12]}",
        metadata={"version_id": v.id, "agent_id": agent_id},
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/api/mc/skills/{package_id}/versions", response_model=gs.SkillVersionOut, status_code=status.HTTP_201_CREATED)
def create_skill_version(
    package_id: str,
    payload: gs.SkillVersionCreateRequest,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    pkg = _get_package_or_404(db, package_id)
    existing = db.scalar(
        select(SkillVersion).where(
            SkillVersion.package_id == package_id,
            SkillVersion.version == payload.version,
        )
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="This version already exists for the skill package")

    v = SkillVersion(
        id=new_id(),
        package_id=pkg.id,
        version=payload.version,
        body=payload.body,
        review_state="unreviewed",
        published=False,
        privileged_override=False,
        created_by=admin.id,
    )
    db.add(v)
    pkg.updated_at = utcnow()
    db.flush()
    findings = _apply_scan(db, v)
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="skill.version_created",
        target_type="skill_package",
        target_id=pkg.id,
        summary=f"Added version {v.version} to '{pkg.name}' ({v.review_state})",
        metadata={"name": pkg.name, "version": v.version, "review_state": v.review_state},
    )
    db.commit()
    db.refresh(v)
    return _version_out(pkg, v, findings, include_body=True)


@router.get("/api/mc/skills/{package_id}", response_model=gs.SkillPackageDetailOut)
def get_skill_package(
    package_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.SkillPackageDetailOut:
    require_scope(principal, "tasks:read")
    pkg = _get_package_or_404(db, package_id)
    versions = list(
        db.scalars(
            select(SkillVersion)
            .where(SkillVersion.package_id == pkg.id)
            .order_by(SkillVersion.created_at.desc(), SkillVersion.id.desc())
        ).all()
    )
    latest = _version_summary(versions[0]) if versions else None
    published_row = next((v for v in versions if v.published), None)
    if pkg.latest_published_version_id:
        explicit = next((v for v in versions if v.id == pkg.latest_published_version_id and v.published), None)
        published_row = explicit or published_row

    a_filters = [SkillVersion.package_id == pkg.id]
    if principal.kind == "agent":
        a_filters.append(SkillAssignment.agent_id == principal.id)
    a_rows = db.execute(
        select(SkillAssignment, SkillVersion, models.Agent.name)
        .join(SkillVersion, SkillAssignment.version_id == SkillVersion.id)
        .join(models.Agent, SkillAssignment.agent_id == models.Agent.id)
        .where(*a_filters)
        .order_by(SkillAssignment.created_at.desc())
    ).all()
    assignments = [
        _assignment_out(a, pkg, v, agent_name, include_body=False)
        for (a, v, agent_name) in a_rows
    ]

    return gs.SkillPackageDetailOut(
        id=pkg.id,
        name=pkg.name,
        description=pkg.description,
        version_count=len(versions),
        latest_version=latest,
        published_version=_version_summary(published_row) if published_row else None,
        versions=[_version_summary(v) for v in versions],
        assignments=assignments,
        created_at=pkg.created_at,
    )


@router.get("/api/mc/skills/{package_id}/versions/{version_id}", response_model=gs.SkillVersionOut)
def get_skill_version_in_package(
    package_id: str,
    version_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> gs.SkillVersionOut:
    pkg = _get_package_or_404(db, package_id)
    v = _get_version_or_404(db, version_id)
    if v.package_id != pkg.id:
        raise HTTPException(status_code=404, detail="Skill version not found in this package")
    return _serve_version_detail(db, principal, pkg, v)
